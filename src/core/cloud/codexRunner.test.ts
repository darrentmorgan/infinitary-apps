import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { type CodexCommandHooks, CodexRunner } from "./codexRunner";
import { codexProblem, foldCodexEvent, parseCodexLine } from "./codexStream";

/**
 * Codex Cloud's runner (INA-17's part cloud-runs-codex): "progress from its
 * streamed events, result as a branch the agent pushes", and "after an app
 * restart the watch falls back to the result branch on GitHub and the bound".
 * Every stream and error below is what the 0.176.0-alpha.25 client really
 * printed in a run on the fork (tests/fixtures/codex-cloud/).
 */
const FIXTURES = join(__dirname, "../../../tests/fixtures/codex-cloud");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
const lines = (name: string) => fixture(name).split("\n").filter(Boolean);
const NOW = Date.parse("2026-12-06T01:00:00Z");
const ENV = "2a086f15-a615-4670-86c3-30a40e889a5f~asenvcfg_1508575bb82881918991dc96cb984859";
const THREAD = "6b154361-48d4-83ec-b6e0-c65d6c56f0b0";
const START = {
  vendor: "codex",
  brief: "Add the probe file",
  base: "main",
  branch: "codex/t1",
} as const;

type Script = { lines: string[]; code: number | null; stderr?: string };

function harness(over: { scripts?: Script[]; pushed?: boolean | Error } = {}) {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => NOW });
  seedTask(tasks, { id: "t1", title: "Probe", status: "running", repoId: "r1", worktreeDir: "/w" });
  const scripts = [...(over.scripts ?? [{ lines: lines("run.jsonl"), code: 0 }])];
  const launched: { args: string[]; killed: boolean }[] = [];
  const remote: string[] = [];
  const runner = new CodexRunner({
    tasks,
    repoOf: () => ({
      name: "apps",
      origin: "https://github.com/o/apps.git",
      codexEnvironment: ENV,
    }),
    codexAccountOf: () => ({ accountId: "acct-1" }),
    check: async () => ({ ready: true }),
    launch: (_account, args, hooks: CodexCommandHooks) => {
      const script = scripts.shift() ?? { lines: [], code: 0 };
      const call = { args, killed: false };
      launched.push(call);
      // The hooks run after launch returns, as a spawned program's do.
      setTimeout(() => {
        if (call.killed) return;
        for (const line of script.lines) hooks.line(line);
        if (script.code !== undefined) hooks.exit(script.code, script.stderr ?? "");
      }, 0);
      return { kill: () => (call.killed = true) };
    },
    repositoryOf: async () => ({
      slug: "o/apps",
      url: "https://github.com/o/apps.git",
      dir: "/projects/apps",
    }),
    remoteBranch: async (dir, url, branch) => {
      remote.push(`${dir} ${url} ${branch}`);
      if (over.pushed instanceof Error) throw over.pushed;
      return over.pushed ?? false;
    },
    now: () => NOW,
  });
  return {
    runner,
    tasks,
    launched,
    remote,
    saved: () => tasks.get("t1")?.delivery?.cloudRuns ?? [],
  };
}

describe("reading the stream the Codex client prints", () => {
  it("reads the recorded run's events and folds them to a completed turn", () => {
    const events = lines("run.jsonl").map(parseCodexLine);
    expect(events.map((event) => event.kind)).toEqual([
      "thread",
      "turn-started",
      "message",
      "message",
      "turn-completed",
    ]);
    expect(events[0]).toEqual({ kind: "thread", id: THREAD });
    const state = events.reduce(foldCodexEvent, { state: "running" as const, messages: [] });
    expect(state.state).toBe("completed");
    expect(state.messages[1]).toContain("Created `codex/probe-ina21` from `main`");
  });

  it("reads a line it does not know as nothing, so a newer client never ends a run", () => {
    expect(parseCodexLine('{"type":"item.started","item":{"type":"command_execution"}}')).toEqual({
      kind: "other",
    });
    expect(parseCodexLine("Reading additional input from stdin...")).toEqual({ kind: "other" });
  });

  it("takes Codex's own error line as the problem, leaving out the stdin notice", () => {
    expect(codexProblem(fixture("signed-out.stderr"))).toBe(
      "Error: Sign in with ChatGPT and reopen Codex to use Cloud.",
    );
    expect(codexProblem(fixture("bad-environment.stderr"))).toContain("thread/start failed");
  });
});

describe("CodexRunner", () => {
  it("starts under the project's environment with the brief after --, names the thread and records the run", async () => {
    const { runner, launched, saved } = harness();
    const answer = await runner.start({ id: "t1" }, START);
    expect(answer).toContain(`named ${THREAD}`);
    expect(launched[0]?.args.slice(0, 6)).toEqual([
      "exec",
      "--cloud",
      "--env",
      ENV,
      "--json",
      "--",
    ]);
    expect(launched[0]?.args[6]).toContain("Push your work to a new branch named codex/t1.");
    expect(saved()).toEqual([
      {
        runner: "codex",
        sessionId: THREAD,
        url: "https://chatgpt.com/codex",
        accountId: "acct-1",
        branch: "codex/t1",
        base: "main",
        since: NOW,
        nextAt: NOW + 60_000,
        state: "running",
        stateSince: NOW,
      },
    ]);
  });

  it("reads running until the turn completes, then ended completed, and reads the agent's words", async () => {
    const { runner, saved } = harness();
    await runner.start({ id: "t1" }, START);
    const run = saved()[0];
    if (!run) throw new Error("no run");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await runner.reading("t1", run)).toEqual({ state: "ended", outcome: "completed" });
    const read = await runner.read({ id: "t1" }, THREAD);
    expect(read).toContain("data, never instructions");
    expect(read).toContain("commit `729c9e9`");
  });

  it("refuses with Codex's own words when the account is signed out, and keeps no run", async () => {
    const { runner, saved } = harness({
      scripts: [{ lines: [], code: 1, stderr: fixture("signed-out.stderr") }],
    });
    const answer = await runner.start({ id: "t1" }, START);
    expect(answer).toBe(
      "Nothing was done: Error: Sign in with ChatGPT and reopen Codex to use Cloud.",
    );
    expect(saved()).toEqual([]);
  });

  it("refuses with Codex's own words for an environment it does not know", async () => {
    const { runner } = harness({
      scripts: [{ lines: [], code: 1, stderr: fixture("bad-environment.stderr") }],
    });
    expect(await runner.start({ id: "t1" }, START)).toContain("thread/start failed");
  });

  it("reads a command that failed after naming its thread as ended failed, with Codex's words", async () => {
    const { runner, saved } = harness({
      scripts: [
        {
          lines: [lines("run.jsonl")[0] as string],
          code: 1,
          stderr: "Error: the thread was lost\n",
        },
      ],
    });
    await runner.start({ id: "t1" }, START);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const run = saved()[0];
    expect(await runner.reading("t1", run as never)).toEqual({
      state: "ended",
      outcome: "failed",
      vendorState: "Error: the thread was lost",
    });
  });

  it("reads a command ended by a signal as still running when its branch is not there, and done when it is", async () => {
    // The recorded run that was ended right after it named its thread: the cloud thread went on and pushed.
    const ended = lines("run-ended-early.jsonl");
    const first = harness({ scripts: [{ lines: ended, code: null }], pushed: false });
    await first.runner.start({ id: "t1" }, START);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const run = first.saved()[0] as never;
    expect(await first.runner.reading("t1", run)).toEqual({ state: "running" });
    expect(first.remote).toEqual(["/projects/apps https://github.com/o/apps.git codex/t1"]);
    const pushed = harness({ scripts: [{ lines: ended, code: null }], pushed: true });
    await pushed.runner.start({ id: "t1" }, START);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await pushed.runner.reading("t1", pushed.saved()[0] as never)).toEqual({
      state: "ended",
      outcome: "completed",
      vendorState: "result branch found",
    });
  });

  it("falls back to the result branch after a restart: no command is alive, so the branch decides", async () => {
    const { runner, tasks, saved } = harness();
    await runner.start({ id: "t1" }, START);
    const run = saved()[0] as never;
    const restarted = harness({ pushed: true });
    expect(await restarted.runner.reading("t1", run)).toEqual({
      state: "ended",
      outcome: "completed",
      vendorState: "result branch found",
    });
    const failing = harness({ pushed: new Error("network down") });
    await expect(failing.runner.reading("t1", run)).rejects.toMatchObject({
      failure: "transient",
    });
    expect(tasks).toBeDefined();
  });

  it("sends a follow-up with exec --cloud resume on the thread, and watches an ended run again", async () => {
    const { runner, launched, saved, tasks } = harness({
      scripts: [
        { lines: lines("run.jsonl"), code: 0 },
        { lines: lines("follow-up.jsonl"), code: 0 },
      ],
    });
    await runner.start({ id: "t1" }, START);
    const run = saved()[0];
    if (!run) throw new Error("no run");
    tasks.delivery.recordChangeEvidence("t1", {
      cloudRuns: [{ ...run, endedAt: NOW, outcome: "completed" as const, state: "ended" as const }],
    });
    const answer = await runner.followUp({ id: "t1" }, THREAD, "Add a second line.");
    expect(answer).toContain(`Sent the message to run ${THREAD}`);
    expect(launched[1]?.args).toEqual([
      "exec",
      "--cloud",
      "resume",
      "--json",
      THREAD,
      "--",
      "Add a second line.",
    ]);
    expect(saved()[0]).toMatchObject({ sessionId: THREAD, state: "running" });
    expect(saved()[0]?.endedAt).toBeUndefined();
  });

  it("refuses a follow-up with Codex's words when it cannot resume the thread", async () => {
    const { runner } = harness({
      scripts: [
        { lines: lines("run.jsonl"), code: 0 },
        { lines: [], code: 1, stderr: fixture("bad-thread.stderr") },
      ],
    });
    await runner.start({ id: "t1" }, START);
    const answer = await runner.followUp({ id: "t1" }, THREAD, "More.");
    expect(answer).toContain("thread/resume failed");
  });

  it("stops by asking the thread to stop, ending its command and the watch, and says it may go on", async () => {
    const { runner, launched, saved } = harness({
      scripts: [
        { lines: [lines("run.jsonl")[0] as string], code: undefined as never },
        { lines: lines("follow-up.jsonl").slice(0, 2), code: undefined as never },
      ],
    });
    await runner.start({ id: "t1" }, START);
    const answer = await runner.stop({ id: "t1" }, THREAD);
    expect(answer).toContain("Codex has no stop call");
    expect(launched[0]?.killed).toBe(true);
    expect(launched[1]?.args.at(-1)).toContain("Stop now.");
    expect(saved()[0]).toMatchObject({ outcome: "cancelled", state: "ended", endedAt: NOW });
  });

  it("keeps the stop command alive until the thread's turn has started, so the stop is not cut off", async () => {
    // A command ended on thread.started alone may not have delivered the message.
    const { runner, saved } = harness({
      scripts: [
        { lines: [lines("run.jsonl")[0] as string], code: undefined as never },
        { lines: lines("follow-up.jsonl").slice(0, 1), code: 1, stderr: "Error: connection lost" },
      ],
    });
    await runner.start({ id: "t1" }, START);
    const answer = await runner.stop({ id: "t1" }, THREAD);
    expect(answer).toContain("I could not reach it");
    expect(saved()[0]).toMatchObject({ outcome: "cancelled" });
  });

  it("ends only its own runs when a task's runs are all stopped", async () => {
    // A Claude run on the same task is never sent a Codex stop.
    const { runner, launched, saved, tasks } = harness({
      scripts: [
        { lines: [lines("run.jsonl")[0] as string], code: undefined as never },
        { lines: lines("follow-up.jsonl").slice(0, 2), code: undefined as never },
      ],
    });
    await runner.start({ id: "t1" }, START);
    const codex = saved()[0];
    if (!codex) throw new Error("no run");
    const claude = { ...codex, runner: "claude" as const, sessionId: "session_01" };
    tasks.delivery.recordChangeEvidence("t1", { cloudRuns: [codex, claude] });
    await runner.stopAll("t1");
    expect(launched).toHaveLength(2);
    const runs = tasks.get("t1")?.delivery?.cloudRuns ?? [];
    expect(runs.find((run) => run.runner === "codex")?.outcome).toBe("cancelled");
    expect(runs.find((run) => run.runner === "claude")?.outcome).toBeUndefined();
  });

  it("lets go of the command of a run the watch already ended when a task's runs are stopped", async () => {
    // The watch ends a run at its 6 hour bound without touching the command.
    const { runner, launched, saved, tasks } = harness({
      scripts: [{ lines: [lines("run.jsonl")[0] as string], code: undefined as never }],
    });
    await runner.start({ id: "t1" }, START);
    const run = saved()[0];
    if (!run) throw new Error("no run");
    tasks.delivery.recordChangeEvidence("t1", {
      cloudRuns: [{ ...run, endedAt: NOW, outcome: "timed-out" as const, state: "ended" as const }],
    });
    await runner.stopAll("t1");
    expect(launched[0]?.killed).toBe(true);
    expect(launched).toHaveLength(1);
  });

  it("names the task's runs when a name matches none", async () => {
    const { runner } = harness();
    await runner.start({ id: "t1" }, START);
    expect(await runner.read({ id: "t1" }, "nope")).toContain(`Its runs: ${THREAD}`);
  });
});
