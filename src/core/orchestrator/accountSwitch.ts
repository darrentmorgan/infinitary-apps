import { type Said, said, saidLine } from "@shared/i18n/said";
import { offeringKey, type Slot } from "@shared/modelSlots";
import { parseAccountKey } from "../placed/placedAccounts";
import type { ServedPool } from "../routing/computerPool";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { briefCarriesPictures } from "./crewBrief";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { TaskMovesHost } from "./taskMoves";

export type AccountSwitchDeps = {
  options: Pick<CrewSupervisorOptions, "tasks" | "router" | "accounts" | "inbox" | "machines">;
  host: Pick<
    TaskMovesHost,
    | "machineOf"
    | "queuedShape"
    | "runtime"
    | "releaseSession"
    | "forgetRuntime"
    | "clearSignInCard"
    | "resumeTask"
    | "deliverPendingToTask"
    | "broadcastCrewCounts"
  >;
  /** Tasks moving now (`TaskMoves.isMoving`), shared with every other move. */
  moving: Set<string>;
  effortFor(
    record: TaskRecord,
    model: { provider: string; id: string },
    level: Slot,
  ): NonNullable<CrewmateSpec["thinkingLevel"]>;
  providerName(provider: string): string;
  servedThere(machine: string, taskId: string): Promise<ServedPool | undefined> | undefined;
};

/**
 * The task, the account it moves to, and optional context: `fromLabel` names
 * the spent account when the host moves it by itself (`ClaudeRunoutMoves`);
 * `queueIfBusy` queues the switch for after the current turn if mid-turn.
 */
export type SwitchMove = [
  taskId: string,
  accountId: string,
  ranOut?: { fromLabel?: string; queueIfBusy?: boolean },
];

/**
 * Move an idle task to another account of the provider it runs on, on the
 * same model (docs/claude-client.md, "Moving work between Claude
 * accounts"). A task on a computer that runs work moves only to another of
 * that computer's own accounts, named by its key (`accountKey`), and its
 * record keeps no account of this Mac's. Nothing routes again; one timeline
 * row says so, and the same conversation reopens on the new account. A
 * crewmate mid-turn is never cut short, so a busy task is refused, and an
 * account whose Use on leaves out the task's project is refused.
 * `ranOut` names the spent account when the host moves the task by itself
 * because that account ran out (`ClaudeRunoutMoves`); otherwise the move is
 * the captain's click on the switch card.
 */
export async function switchTaskAccount(
  deps: AccountSwitchDeps,
  ...[taskId, accountId, ranOut]: SwitchMove
): Promise<{ ok: boolean; said: Said }> {
  const { options, host, moving } = deps;
  const record = options.tasks.get(taskId);
  if (!record || record.status !== "active")
    return { ok: false, said: said("crewmateSwitchNotRunning") };
  const task = `${record.key || record.id} "${record.title}"`;
  const machine = host.machineOf(taskId);
  const there = parseAccountKey(accountId);
  if (machine !== (there?.deviceId ?? LOCAL_MACHINE_ID))
    return { ok: false, said: said("crewmateSwitchElsewhere", { task }) };
  const current = there ? options.machines?.accountOf(machine, taskId) : record.accountId;
  if (current === accountId)
    return { ok: false, said: said("crewmateSwitchAlreadyThere", { task }) };
  // Use on holds for every move, the captain's click included.
  if (options.accounts?.allowsTask?.(accountId, taskId) === false)
    return { ok: false, said: said("crewmateSwitchNotForProject", { task }) };
  const routed = options.router?.servedChoice(taskId);
  if (!routed) return { ok: false, said: said("crewmateSwitchNoModel", { task }) };
  if (moving.has(taskId)) return { ok: false, said: said("crewmateSwitchMoving", { task }) };
  const runtime = host.runtime(taskId);
  if (runtime?.turn.busy) {
    if (ranOut?.queueIfBusy) {
      runtime.turn.queueAccountSwitch(accountId);
      return { ok: true, said: said("crewmateSwitchAfterTurn", { task }) };
    }
    return { ok: false, said: said("crewmateSwitchBusy", { task }) };
  }
  moving.add(taskId);
  try {
    const thereSignIns = there
      ? await options.machines?.signInsOf(machine).catch(() => null)
      : null;
    const label = there
      ? (thereSignIns?.accounts.find((row) => row.id === there.accountId)?.label ?? there.accountId)
      : (options.accounts?.labelOf?.(accountId) ?? accountId);
    // If the new account lists models and lacks the task's current model,
    // route again at its level instead of failing on the old model.
    let targetModel = routed.model;
    let targetSlot = routed.slot;
    const lacksModel = (() => {
      if (there) {
        const listed = thereSignIns?.served?.find(
          (entry) => entry.accountId === there.accountId,
        )?.models;
        if (!listed || listed.length === 0) return false;
        return !listed.some(
          (entry) => entry.provider === routed.model.provider && entry.id === routed.model.id,
        );
      }
      return options.accounts?.serves?.(accountId, routed.model, taskId) === false;
    })();
    if (lacksModel && options.router) {
      const pool = there ? await deps.servedThere(machine, taskId) : undefined;
      const images = briefCarriesPictures(options.tasks, taskId, record.shape ?? undefined);
      const { override_model_id: _named, ...shape } = host.queuedShape(record);
      const prepared = await options.router.prepare({ ...(pool ? { pool } : {}), images });
      const preview = options.router.preview(record.prompt, shape, { ...prepared, taskId });
      const choice = preview.result.choice;
      if (choice) {
        options.router.commit(taskId, preview);
        targetModel = { provider: choice.provider, id: choice.id };
        targetSlot = preview.result.servedBucket ?? preview.result.bucket;
      }
    }
    if (runtime) {
      host.releaseSession(runtime);
      host.forgetRuntime(taskId);
    }
    const line = saidLine(
      ranOut?.fromLabel
        ? said("crewmateClaudeRanOutMoved", { from: ranOut.fromLabel, account: label })
        : said("crewmateClaudeSwitched", { account: label }),
    );
    options.tasks.placement.recordMove(taskId, {
      model: targetModel,
      accountId: there ? null : accountId,
      actor: ranOut?.fromLabel ? "host" : "captain",
      text: line.text,
      data: {
        moved: { from: record.model, to: offeringKey(targetModel), accountId },
        said: line.said,
      },
    });
    host.clearSignInCard(taskId);
    // What waits was held to the account it left: its spent allowance's
    // reset, and the attempts it spent there. The new account takes it now.
    options.inbox.movedProvider(taskId);
    const resumed = await host.resumeTask(taskId, {
      model: targetModel,
      accountId: there?.accountId ?? accountId,
      thinkingLevel: deps.effortFor(record, targetModel, targetSlot),
      providerName: deps.providerName(targetModel.provider),
    });
    host.deliverPendingToTask(resumed);
    return { ok: true, said: said("crewmateSwitchDone", { task, account: label }) };
  } finally {
    moving.delete(taskId);
    host.broadcastCrewCounts();
  }
}
