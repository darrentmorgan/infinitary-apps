import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { ClaudeCloudApi } from "./claudeCloudApi";
import { ClaudeRunner, githubSlugOf } from "./claudeRunner";

/** INA-17's plan: start on the routed account's own sign-in, ask a run to stop, end the watch. */
const NOW = Date.parse("2026-12-06T01:00:00Z");

function harness(
  options: {
    fire?: () => Promise<never>;
    account?: { refusal: string };
    repository?: { slug: string; url: string };
  } = {},
) {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => NOW });
  seedTask(tasks, {
    id: "t1",
    title: "Add the setting",
    status: "running",
    repoId: "r1",
    worktreeDir: "/work/t1",
  });
  const log: string[] = [];
  const routines: { name: string; repository: string }[] = [];
  const claude = {
    routine: async (_a: string, input: { name: string; repository: string }) => {
      routines.push(input);
      return { id: "trig_01", name: "Infinitary: apps" };
    },
    fire: async (_a: string, _r: string, brief: string) => {
      log.push(`fire ${brief.split("\n").slice(-2).join(" | ")}`);
      if (options.fire) return options.fire();
      return { sessionId: "session_01A", url: "https://claude.ai/code/session_01A" };
    },
    log: async () => ["assistant: reading the repo"],
    read: async () => ({ state: "running" as const }),
  } as unknown as ClaudeCloudApi;
  const runner = new ClaudeRunner({
    tasks,
    repoOf: () => ({ name: "apps" }),
    repositoryOf: async () =>
      options.repository ?? { slug: "o/apps", url: "https://github.com/o/apps" },
    claude,
    claudeAccountOf: () => options.account ?? { accountId: "acct-1" },
    followUp: async (_account, session, message) => {
      log.push(`followUp ${session}: ${message}`);
      return "Sent.";
    },
    now: () => NOW,
  });
  return {
    runner,
    tasks,
    log,
    routines,
    saved: () => tasks.get("t1")?.delivery?.cloudRuns ?? [],
  };
}

const START = {
  vendor: "claude",
  brief: "Add the setting",
  base: "main",
  branch: "claude/t1",
} as const;

describe("ClaudeRunner", () => {
  it("starts a run, tells the cloud where to start and push, and records it for the watch", async () => {
    const { runner, saved, log } = harness();
    const answer = await runner.start({ id: "t1" }, START);
    expect(answer).toContain("session_01A");
    expect(saved()).toEqual([
      {
        runner: "claude",
        sessionId: "session_01A",
        url: "https://claude.ai/code/session_01A",
        routineId: "trig_01",
        accountId: "acct-1",
        branch: "claude/t1",
        base: "main",
        since: NOW,
        nextAt: NOW + 60_000,
        state: "queued",
        stateSince: NOW,
      },
    ]);
    expect(log).toEqual([
      "fire Repository: o/apps. Start from the branch main. | Push your work to a new branch named claude/t1. Open no pull request and push to no other branch.",
    ]);
  });

  it("makes the routine on, and briefs the run with, the repository the project pushes to", async () => {
    const { runner, routines, log } = harness({
      repository: { slug: "fork-owner/apps", url: "https://github.com/fork-owner/apps" },
    });
    await runner.start({ id: "t1" }, START);
    expect(routines).toEqual([
      { name: "Infinitary: apps", repository: "https://github.com/fork-owner/apps" },
    ]);
    expect(log[0]).toContain("Repository: fork-owner/apps.");
  });

  it("records nothing when the account has no Claude sign-in", async () => {
    const { runner, saved } = harness({
      account: { refusal: "no Claude account is signed in here." },
    });
    expect(await runner.start({ id: "t1" }, START)).toContain("no Claude account");
    expect(saved()).toEqual([]);
  });

  it("reads a run's log as data and refuses a run it does not hold, naming the ones it does", async () => {
    const { runner } = harness();
    await runner.start({ id: "t1" }, START);
    expect(await runner.read({ id: "t1" }, "session_01A")).toContain("assistant: reading the repo");
    expect(await runner.read({ id: "t1" }, "nope")).toContain("Its runs: session_01A");
  });

  it("stops a run by asking it to stop, ends the watch and says the vendor has no stop call", async () => {
    const { runner, log, saved } = harness();
    await runner.start({ id: "t1" }, START);
    expect(await runner.stop({ id: "t1" }, "session_01A")).toContain("no stop call");
    expect(saved()[0]).toMatchObject({ outcome: "cancelled", endedAt: NOW, state: "ended" });
    expect(log.at(-1)).toBe(
      "followUp session_01A: Stop now. Make no further changes and push nothing more.",
    );
  });

  it("ends every watched run of a task being cancelled, and leaves an ended one alone", async () => {
    const { runner, tasks, saved } = harness();
    await runner.start({ id: "t1" }, START);
    const [first] = saved();
    seedDelivery(tasks, "t1", {
      cloudRuns: [
        first as never,
        { ...first, sessionId: "old", endedAt: 1, outcome: "completed" } as never,
      ],
    });
    await runner.stopAll("t1");
    expect(saved().map((run) => [run.sessionId, run.outcome])).toEqual([
      ["session_01A", "cancelled"],
      ["old", "completed"],
    ]);
  });
});

describe("githubSlugOf", () => {
  it.each([
    ["https://github.com/o/apps.git", "o/apps"],
    ["git@github.com:o/apps.git", "o/apps"],
    ["https://gitlab.com/o/apps", undefined],
    [null, undefined],
  ])("reads %s as %s", (origin, slug) => {
    expect(githubSlugOf(origin)).toBe(slug);
  });
});
