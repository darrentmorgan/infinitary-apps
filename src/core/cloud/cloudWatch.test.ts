import { CLOUD_RUN_BOUND_MS, CLOUD_RUN_TICK_MS, type CloudRun } from "@shared/cloudRuns";
import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TypedWake } from "../orchestrator/wakes";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { CloudReadError, type CloudRunReading, CloudWatcher, cloudWatchOnce } from "./cloudWatch";

/**
 * The captain's plan for Claude cloud runs (INA-17): one read a minute with no
 * model turn, one wake when a run ends, and a 6 hour bound.
 */
const START = Date.parse("2026-12-06T01:00:00Z");

const RUN: CloudRun = {
  runner: "claude",
  sessionId: "session_01Cj9",
  url: "https://claude.ai/code/session_01Cj9",
  routineId: "trig_01Hk",
  accountId: "acct-1",
  branch: "claude/ina-25-m1",
  base: "main",
  since: START,
  nextAt: START,
  state: "queued",
  stateSince: START,
};

function harness(read: (run: CloudRun) => Promise<CloudRunReading>, woken: string[] = []) {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => START });
  seedTask(tasks, { id: "t1", title: "Add the setting", status: "running" });
  seedDelivery(tasks, "t1", { cloudRuns: [RUN] });
  const steers: TypedWake[] = [];
  const watcher = new CloudWatcher({
    tasks,
    inbox: { woken: (_task, name) => woken.includes(name) },
    read: async (_task, run) => read(run),
    steer: async (_task, wake) => {
      steers.push(wake);
    },
  });
  const run = () => tasks.get("t1")?.delivery?.cloudRuns?.[0];
  return { watcher, steers, run, tasks };
}

describe("CloudWatcher", () => {
  it("reads a working run every minute and wakes no one", async () => {
    const { watcher, steers, run } = harness(async () => ({
      state: "running",
      vendorState: "running",
    }));
    await watcher.poll(START);
    expect(run()).toMatchObject({
      state: "running",
      stateSince: START,
      nextAt: START + CLOUD_RUN_TICK_MS,
    });
    await watcher.poll(START + 30_000);
    expect(run()?.nextAt).toBe(START + CLOUD_RUN_TICK_MS);
    expect(steers).toEqual([]);
  });

  it("wakes the crewmate once when the run ends, then stops reading it", async () => {
    let reads = 0;
    const { watcher, steers, run } = harness(async () => {
      reads += 1;
      return { state: "ended", outcome: "completed", vendorState: "completed" };
    });
    await watcher.poll(START);
    await watcher.poll(START + CLOUD_RUN_TICK_MS);
    expect(reads).toBe(1);
    expect(steers).toEqual([
      {
        once: cloudWatchOnce(RUN),
        facts: {
          kind: "cloud-run",
          outcome: "completed",
          cloud: "Claude cloud",
          sessionId: "session_01Cj9",
          url: "https://claude.ai/code/session_01Cj9",
          branch: "claude/ina-25-m1",
          base: "main",
          state: "completed",
        },
      },
    ]);
    expect(run()).toMatchObject({ endedAt: START, outcome: "completed", state: "ended" });
  });

  it("queues no second wake when the app restarted between the wake and the record", async () => {
    const { watcher, steers, run } = harness(
      async () => ({ state: "ended", outcome: "completed" }),
      [cloudWatchOnce(RUN)],
    );
    await watcher.poll(START);
    expect(steers).toEqual([]);
    expect(run()).toMatchObject({ endedAt: START, outcome: "completed" });
  });

  it("ends a run still going after 6 hours as timed out, once", async () => {
    const { watcher, steers, run } = harness(async () => ({ state: "running" }));
    await watcher.poll(START + CLOUD_RUN_BOUND_MS);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ facts: { kind: "cloud-run", outcome: "timed-out" } });
    expect(run()).toMatchObject({ outcome: "timed-out" });
  });

  it("waits out a transient answer and the vendor's reset time", async () => {
    const resetAt = START + 10 * 60_000;
    const { watcher, steers, run } = harness(async () => {
      throw new CloudReadError("transient", "Claude cloud's allowance is spent for now.", resetAt);
    });
    await watcher.poll(START);
    expect(steers).toEqual([]);
    expect(run()?.nextAt).toBe(resetAt);
  });

  it("ends a run the vendor no longer lists as gone", async () => {
    const { watcher, steers } = harness(async () => {
      throw new CloudReadError("gone", "Claude cloud no longer lists run session_01Cj9.");
    });
    await watcher.poll(START);
    expect(steers[0]).toMatchObject({ facts: { kind: "cloud-run", outcome: "gone" } });
  });

  it("ends a refused sign-in as unreadable with the reason", async () => {
    const { watcher, steers } = harness(async () => {
      throw new CloudReadError("access", "Claude cloud refused this account's sign-in.");
    });
    await watcher.poll(START);
    expect(steers[0]).toMatchObject({
      facts: {
        kind: "cloud-run",
        outcome: "unreadable",
        problem: "Claude cloud refused this account's sign-in.",
      },
    });
  });

  it("writes one timeline line with the run's link at the end", async () => {
    const { watcher, tasks } = harness(async () => ({ state: "ended", outcome: "failed" }));
    const notes: string[] = [];
    const note = tasks.note.bind(tasks);
    tasks.note = (id, text, options) => {
      notes.push(text);
      return note(id, text, options);
    };
    await watcher.poll(START);
    expect(notes).toEqual([
      "Claude cloud run ended (failed): https://claude.ai/code/session_01Cj9",
    ]);
  });
});
