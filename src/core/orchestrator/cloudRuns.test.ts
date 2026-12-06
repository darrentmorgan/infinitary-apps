/**
 * A crewmate's cloud_run and the facts the host refuses a start on
 * (INA-17's approved plan, part cloud-runs-claude, slice 2: "the host
 * refuses with what passes (project disallows it, allowance spent, base not
 * on GitHub)"). The first group drives the host class with the facts it
 * reads; the second drives the real crew supervisor, so the tool's hook reads
 * the project's saved setting and origin.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CLOUD_RUN_TOOL } from "../pi/crewmateTaskTools";
import { bindTools } from "../session/tools";
import { seedProject } from "../workspace/seedProject";
import { type CloudRunFacts, type CloudRunner, CloudRuns, NO_RUNNER } from "./cloudRuns";

fakeCrewTimersEachTest();

const NOW = 1_800_000_000_000;
const GITHUB = { kind: "github", name: null } as const;
const START = {
  action: "start",
  runner: "claude",
  brief: "Cap the meter at 99 presses.",
  base: "inf/meter-start",
  branch: "claude/meter-cap",
} as const;

function runnerOf(over: Partial<CloudRunner> = {}): CloudRunner & { starts: unknown[] } {
  const starts: unknown[] = [];
  return {
    vendors: ["claude"],
    payingAccount: () => "acct_claude",
    start: (_task, run) => {
      starts.push(run);
      return "Started run r1.";
    },
    read: (_task, run) => `Run ${run} is working.`,
    followUp: (_task, run, message) => `Sent to ${run}: ${message}`,
    stop: (_task, run) => `Stopped ${run}.`,
    ...over,
    starts,
  };
}

function hostOf(
  repo: ReturnType<CloudRunFacts["repoOf"]>,
  over: Partial<CloudRunFacts> = {},
): CloudRuns {
  return new CloudRuns({ repoOf: () => repo, now: () => NOW, runner: runnerOf(), ...over });
}

const project = (over: Record<string, unknown> = {}) =>
  ({
    kind: "project",
    name: "meter",
    cloudRuns: "claude",
    origin: "https://github.com/octo/meter.git",
    host: GITHUB,
    ...over,
  }) as NonNullable<ReturnType<CloudRunFacts["repoOf"]>>;

describe("the host's refusals of a cloud run start", () => {
  it("refuses a project whose Cloud runs setting is Off, saying which settings pass and who sets it", async () => {
    const runner = runnerOf();
    const answer = await hostOf(project({ cloudRuns: "off" }), { runner }).call({ id: "t" }, START);
    expect(answer).toContain("does not allow Claude cloud");
    expect(answer).toContain("passes when it reads Claude cloud or Both");
    expect(answer).toContain("reads Off now");
    expect(answer).toContain("only the captain changes it");
    expect(runner.starts).toEqual([]);
  });

  it("treats a project saved without the setting as Off, and a Claude-only project as refusing Codex Cloud", async () => {
    const noSetting = await hostOf(project({ cloudRuns: undefined })).call({ id: "t" }, START);
    expect(noSetting).toContain("reads Off now");
    const codex = await hostOf(project({ cloudRuns: "claude" })).call(
      { id: "t" },
      { ...START, runner: "codex" },
    );
    expect(codex).toContain("does not allow Codex Cloud");
    expect(codex).toContain("passes when it reads Codex Cloud or Both");
  });

  it("refuses a task in no project and the personal workspace", async () => {
    expect(await hostOf(undefined).call({ id: "t" }, START)).toContain("does not allow");
    const personal = await hostOf(project({ kind: "personal", cloudRuns: "both" })).call(
      { id: "t" },
      START,
    );
    expect(personal).toContain("does not allow");
  });

  it("refuses a project kept on this Mac only, and one on another host, naming what passes", async () => {
    const onMac = await hostOf(project({ origin: null, host: null })).call({ id: "t" }, START);
    expect(onMac).toContain("is kept on this Mac only");
    expect(onMac).toContain("passes for a project whose origin is on GitHub");
    const gitlab = await hostOf(project({ host: { kind: "gitlab", name: "gitlab.com" } })).call(
      { id: "t" },
      START,
    );
    expect(gitlab).toContain("lives on gitlab.com");
  });

  it("refuses while the allowance behind the run is spent, with the time it resets", async () => {
    const asked: string[] = [];
    const answer = await hostOf(project(), {
      cutOff: (account) => {
        asked.push(account);
        return { class: "no_headroom", resetsAt: NOW + 95 * 60_000 };
      },
    }).call({ id: "t", accountId: "acct_other" }, START);
    expect(answer).toContain("allowance behind Claude cloud is spent until it resets in 1h 35m");
    expect(answer).toContain("do the coding here");
    // The account that pays is the runner's, not the task's own model account.
    expect(asked).toEqual(["acct_claude"]);
  });

  it("does not call a sign-out or a refusal a spent allowance", async () => {
    const runner = runnerOf();
    const answer = await hostOf(project(), {
      runner,
      cutOff: () => ({ class: "signed_out" }),
    }).call({ id: "t" }, START);
    expect(answer).toBe("Started run r1.");
    expect(runner.starts).toHaveLength(1);
  });

  it("refuses a runner this build cannot run, naming the ones it can", async () => {
    const answer = await hostOf(project({ cloudRuns: "both" })).call(
      { id: "t" },
      { ...START, runner: "codex" },
    );
    expect(answer).toContain("cannot run Codex Cloud yet");
    expect(answer).toContain("It can run Claude cloud");
  });

  it("asks for what a start is missing before it reads any fact", async () => {
    const answer = await hostOf(project()).call({ id: "t" }, { ...START, branch: "  " });
    expect(answer).toContain("needs brief, base");
    const noRunner = await hostOf(project()).call({ id: "t" }, { action: "start" });
    expect(noRunner).toContain("needs runner");
  });
});

describe("a start the host passes", () => {
  it("reaches the runner with the trimmed brief, base and result branch", async () => {
    const runner = runnerOf();
    const answer = await hostOf(project(), { runner }).call(
      { id: "t" },
      { ...START, brief: "  Cap it.  " },
    );
    expect(answer).toBe("Started run r1.");
    expect(runner.starts).toEqual([
      { vendor: "claude", brief: "Cap it.", base: "inf/meter-start", branch: "claude/meter-cap" },
    ]);
  });

  it("says the build has no runner when every refusal passes and none is wired", async () => {
    const host = new CloudRuns({ repoOf: () => project(), now: () => NOW });
    expect(await host.call({ id: "t" }, START)).toBe(NO_RUNNER);
  });

  it("reads and stops a run whatever the setting says now, so a run can always come home or end", async () => {
    const host = hostOf(project({ cloudRuns: "off", origin: null, host: null }));
    expect(await host.call({ id: "t" }, { action: "read", run: "r1" })).toBe("Run r1 is working.");
    expect(await host.call({ id: "t" }, { action: "stop", run: "r1" })).toBe("Stopped r1.");
    expect(await host.call({ id: "t" }, { action: "read" })).toContain("needs run");
  });

  it("refuses a follow-up under the same setting and allowance, and one without words", async () => {
    const off = hostOf(project({ cloudRuns: "off" }));
    expect(
      await off.call(
        { id: "t" },
        { action: "follow_up", runner: "claude", run: "r1", message: "Go on." },
      ),
    ).toContain("does not allow Claude cloud");
    const ok = hostOf(project());
    expect(
      await ok.call(
        { id: "t" },
        { action: "follow_up", runner: "claude", run: "r1", message: "Go on." },
      ),
    ).toBe("Sent to r1: Go on.");
    expect(
      await ok.call({ id: "t" }, { action: "follow_up", runner: "claude", run: "r1" }),
    ).toContain("needs message");
  });

  it("checks a follow-up's allowance on the run's own account, not the routed one", async () => {
    const host = hostOf(project({ cloudRuns: "both" }), {
      runOf: () => ({ runner: "claude", accountId: "acct_run" }),
      cutOff: (account) => (account === "acct_run" ? { class: "no_headroom" } : undefined),
    });
    expect(
      await host.call(
        { id: "t" },
        { action: "follow_up", runner: "claude", run: "r1", message: "Go on." },
      ),
    ).toContain("allowance behind Claude cloud is spent");
  });

  it("judges a follow-up by the service that holds the named run, whatever runner it names", async () => {
    // A follow-up to a Codex run that names claude meets Codex Cloud's setting.
    const host = hostOf(project({ cloudRuns: "claude" }), {
      runOf: (_task, run) =>
        run === "thread-1" ? { runner: "codex", accountId: "acct_codex" } : undefined,
    });
    expect(
      await host.call(
        { id: "t" },
        { action: "follow_up", runner: "claude", run: "thread-1", message: "Go on." },
      ),
    ).toContain("does not allow Codex Cloud");
  });
});

describe("the cloud_run tool", () => {
  it("is served only where the host answers it, and passes the call's fields on", async () => {
    expect(bindTools([CLOUD_RUN_TOOL], {})).toEqual([]);
    const onCloudRun = vi.fn(async () => "ok");
    const [tool] = bindTools([CLOUD_RUN_TOOL], { onCloudRun });
    expect(tool?.name).toBe("cloud_run");
    const answer = await tool?.run({ action: "read", run: "r1" });
    expect(answer).toEqual({ text: "ok" });
    expect(onCloudRun).toHaveBeenCalledWith({ action: "read", run: "r1" });
  });
});

describe("a crewmate's cloud_run through the crew supervisor", () => {
  async function builder(project: { origin: string | null; cloudRuns?: "claude" }) {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    seedProject(h.db, {
      id: "meter",
      name: "meter",
      path: scratchDir("infinitary-meter-"),
      origin: project.origin,
      delivery: "local-only",
    });
    if (project.cloudRuns) h.repos.configure("meter", { cloudRuns: project.cloudRuns });
    await h.supervisor.intake.commission({
      title: "Cap the meter",
      intent: intentOf("cap the meter at 99 presses"),
      repoId: "meter",
    });
    await tick();
    const onCloudRun = h.specs.at(-1)?.onCloudRun;
    if (!onCloudRun) throw new Error("the crewmate's cloud_run is not bound");
    return onCloudRun;
  }

  it("refuses a project that never turned Cloud runs on", async () => {
    const run = await builder({ origin: "https://github.com/octo/meter.git" });
    expect(await run(START)).toContain("reads Off now");
  });

  it("refuses a project that allows it but lives only on this Mac", async () => {
    const run = await builder({ origin: null, cloudRuns: "claude" });
    expect(await run(START)).toContain("is kept on this Mac only");
  });

  it("passes a GitHub project that allows Claude cloud as far as the runner this build lacks", async () => {
    const run = await builder({ origin: "https://github.com/octo/meter.git", cloudRuns: "claude" });
    expect(await run(START)).toBe(NO_RUNNER);
  });
});

// INA-17's part cloud-runs-codex: "Refuse with what passes when the project has no Codex environment",
// and "offered only when the installed Codex reaches the first stable release that has exec --cloud".
describe("the host's refusals of a Codex Cloud start", () => {
  const ENV = "2a086f15-a615-4670-86c3-30a40e889a5f~asenvcfg_1508575bb82881918991dc96cb984859";
  const CODEX_START = { ...START, runner: "codex", branch: "codex/meter-cap" } as const;
  const codexRunner = (over: Partial<CloudRunner> = {}) =>
    runnerOf({ vendors: ["claude", "codex"], ...over });

  it("refuses a project with no Codex environment, saying who makes one and who saves it", async () => {
    const runner = codexRunner();
    const answer = await hostOf(project({ cloudRuns: "codex" }), { runner }).call(
      { id: "t" },
      CODEX_START,
    );
    expect(answer).toContain("no Codex Cloud environment saved");
    expect(answer).toContain("the captain makes the project's environment on chatgpt.com");
    expect(answer).toContain("codexEnvironment");
    expect(answer).toContain("do the coding here");
    expect(runner.starts).toEqual([]);
  });

  it("refuses with the installed Codex's own reason when the build reports Codex too old", async () => {
    const runner = codexRunner({
      unavailable: async (vendor) =>
        vendor === "codex" ? "Nothing was started: this Mac has Codex 0.174.0." : undefined,
    });
    const answer = await hostOf(project({ cloudRuns: "codex", codexEnvironment: ENV }), {
      runner,
    }).call({ id: "t" }, CODEX_START);
    expect(answer).toBe("Nothing was started: this Mac has Codex 0.174.0.");
    expect(runner.starts).toEqual([]);
  });

  it("starts when the setting allows it, an environment is saved and the Codex reaches the floor", async () => {
    const runner = codexRunner({ unavailable: async () => undefined });
    const answer = await hostOf(project({ cloudRuns: "both", codexEnvironment: ENV }), {
      runner,
    }).call({ id: "t" }, CODEX_START);
    expect(answer).toBe("Started run r1.");
    expect(runner.starts).toEqual([
      {
        vendor: "codex",
        brief: "Cap the meter at 99 presses.",
        base: "inf/meter-start",
        branch: "codex/meter-cap",
      },
    ]);
  });

  it("asks nothing of Claude cloud's start: no environment and no Codex check", async () => {
    const unavailable = vi.fn(async () => "Nothing was started: Codex is old.");
    const runner = codexRunner({
      unavailable: async (v) => (v === "codex" ? unavailable() : undefined),
    });
    const answer = await hostOf(project({ cloudRuns: "both" }), { runner }).call(
      { id: "t" },
      START,
    );
    expect(answer).toBe("Started run r1.");
    expect(unavailable).not.toHaveBeenCalled();
  });
});
