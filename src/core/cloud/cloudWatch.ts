import {
  CLOUD_RUN_BOUND_MS,
  CLOUD_RUN_TICK_MS,
  CLOUD_RUNNER_NAMES,
  type CloudRun,
  type CloudRunOutcome,
  type CloudRunState,
  cloudRunWatched,
} from "@shared/cloudRuns";
import type { TypedWake } from "../orchestrator/wakes";
import type { InboxStore } from "../storage/inboxStore";
import { TaskService } from "../tasks/taskService";

/** What one read of a cloud run saw: where it is, and for an ended run how it ended. */
export type CloudRunReading = {
  state: CloudRunState;
  /** Present once `state` is "ended". */
  outcome?: Extract<CloudRunOutcome, "completed" | "failed" | "cancelled">;
  /** The vendor's own state word, kept for the wake and the timeline line. */
  vendorState?: string;
};

/**
 * Why a read of a cloud run failed, as a typed fact: `transient` is tried again
 * on the next tick, `gone` means the vendor no longer has the run, and `access`
 * means the sign-in or the plan refused it, which only the captain can mend.
 * `resetAt` is a spent allowance's reset, a wait rather than a verdict.
 */
export class CloudReadError extends Error {
  constructor(
    readonly failure: "transient" | "gone" | "access",
    message: string,
    readonly resetAt?: number,
  ) {
    super(message);
    this.name = "CloudReadError";
  }
}

export function cloudWatchOnce(run: Pick<CloudRun, "sessionId" | "since">): string {
  return `cloud-run:${run.sessionId}:${run.since}:end`;
}

/**
 * The cloud watch (docs/cloud-runs.md): the run watch's tick, once-wake and
 * bound for a run in a vendor's cloud. It reads each live task's unfinished
 * runs on the supervisor's tick with no model turn, and wakes the crewmate
 * once, when a run ends or the bound passes.
 */
export class CloudWatcher {
  private readonly reading = new Set<string>();

  constructor(
    private readonly host: {
      tasks: TaskService;
      inbox: Pick<InboxStore, "woken">;
      read(taskId: string, run: CloudRun): Promise<CloudRunReading>;
      steer(taskId: string, wake: TypedWake): Promise<unknown>;
    },
  ) {}

  async poll(now: number): Promise<void> {
    await Promise.all(
      this.host.tasks.listLive().flatMap((task) =>
        (task.delivery?.cloudRuns ?? [])
          .filter((run) => cloudRunWatched(run) && run.nextAt <= now)
          .map((run) =>
            this.pollRun(task.id, run, now).catch((caught: unknown) => {
              console.warn("[crew] cloud watch could not read a task:", caught);
            }),
          ),
      ),
    );
  }

  private async pollRun(taskId: string, run: CloudRun, now: number): Promise<void> {
    const key = `${taskId}:${run.sessionId}`;
    if (this.reading.has(key)) return;
    this.reading.add(key);
    try {
      if (!this.current(taskId, run)) return;
      // A wake already went (a restart between the wake and its record): only the record is left.
      if (this.host.inbox.woken(taskId, cloudWatchOnce(run))) {
        this.mark(taskId, run, { endedAt: now, outcome: run.outcome ?? "completed" });
        return;
      }
      let read: CloudRunReading;
      try {
        read = await this.host.read(taskId, run);
      } catch (caught) {
        if (!this.current(taskId, run)) return;
        const failure = caught instanceof CloudReadError ? caught : undefined;
        const resetAt = failure?.resetAt;
        const transient = !failure || failure.failure === "transient" || resetAt !== undefined;
        if (transient && now - run.since < CLOUD_RUN_BOUND_MS) {
          this.update(taskId, run, {
            ...run,
            nextAt: Math.max(now + CLOUD_RUN_TICK_MS, resetAt ?? 0),
          });
          return;
        }
        await this.end(taskId, run, now, {
          outcome: failure?.failure === "gone" ? "gone" : "unreadable",
          // i18n-exempt: served to the crewmate as its steer or a host timeline line, stays English
          problem: failure?.message ?? "The vendor did not answer.",
        });
        return;
      }
      if (!this.current(taskId, run)) return;
      if (read.state === "ended") {
        await this.end(taskId, run, now, {
          outcome: read.outcome ?? "completed",
          ...(read.vendorState ? { state: read.vendorState } : {}),
        });
        return;
      }
      if (now - run.since >= CLOUD_RUN_BOUND_MS) {
        await this.end(taskId, run, now, { outcome: "timed-out" });
        return;
      }
      const seen = run.state === read.state ? run.stateSince : undefined;
      this.update(taskId, run, {
        ...run,
        state: read.state,
        stateSince: seen ?? now,
        nextAt: now + CLOUD_RUN_TICK_MS,
      });
    } finally {
      this.reading.delete(key);
    }
  }

  /** The run is still the one the task keeps, unended, at the read this pass began from. */
  private current(taskId: string, run: CloudRun): boolean {
    const task = this.host.tasks.get(taskId);
    return (
      !!task &&
      !TaskService.isClosed(task) &&
      task.delivery?.cloudRuns?.some(
        (kept) =>
          kept.sessionId === run.sessionId &&
          kept.since === run.since &&
          kept.nextAt === run.nextAt &&
          cloudRunWatched(kept),
      ) === true
    );
  }

  private update(taskId: string, run: CloudRun, next: CloudRun): void {
    if (!this.current(taskId, run)) return;
    this.replace(taskId, run, next);
  }

  private mark(
    taskId: string,
    run: CloudRun,
    ended: Required<Pick<CloudRun, "endedAt" | "outcome">>,
  ): void {
    if (!this.current(taskId, run)) return;
    this.replace(taskId, run, { ...run, ...ended, state: "ended" });
  }

  private replace(taskId: string, run: CloudRun, next: CloudRun): void {
    const runs = this.host.tasks.get(taskId)?.delivery?.cloudRuns ?? [];
    this.host.tasks.delivery.recordChangeEvidence(taskId, {
      cloudRuns: runs.map((kept) => (kept.sessionId === run.sessionId ? next : kept)),
    });
  }

  /**
   * Wakes the crewmate once, then saves the run as ended. The wake goes
   * first: a restart between the two finds its once-name already woken and
   * saves only the record (`pollRun`), so the wake is queued at most once.
   */
  private async end(
    taskId: string,
    run: CloudRun,
    now: number,
    ended: {
      outcome: CloudRunOutcome;
      state?: string;
      problem?: string;
    },
  ): Promise<void> {
    const once = cloudWatchOnce(run);
    if (!this.host.inbox.woken(taskId, once)) {
      this.host.tasks.note(
        taskId,
        // i18n-exempt: served to the crewmate as its steer or a host timeline line, stays English
        `${CLOUD_RUNNER_NAMES[run.runner]} run ended (${ended.outcome}): ${run.url}`,
        { news: false },
      );
      this.host.tasks.turns.endIdle(taskId);
      await this.host.steer(taskId, {
        once,
        facts: {
          kind: "cloud-run",
          outcome: ended.outcome,
          cloud: CLOUD_RUNNER_NAMES[run.runner],
          sessionId: run.sessionId,
          url: run.url,
          branch: run.branch,
          base: run.base,
          ...(run.startBranch ? { startBranch: run.startBranch } : {}),
          ...(ended.state ? { state: ended.state } : {}),
          ...(ended.problem ? { problem: ended.problem } : {}),
        },
      });
    }
    this.mark(taskId, run, { endedAt: now, outcome: ended.outcome });
  }
}
