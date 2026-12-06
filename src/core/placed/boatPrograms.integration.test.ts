import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { deriveWorkPosture } from "../orchestrator/workPosture";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { BoatWatch, boatPidsFromPs, isBoatProgram, readBoatPids } from "./boatPrograms";
import { ComputerLoads } from "./computerLoads";
import { workLoadLine } from "./loadLine";
import { type ProcessReading, readProcesses } from "./processResources";
import { processRoots } from "./processRoots";
import { ResourceSampler } from "./resourceSampler";

// INA-110 part boat-fact: a program named boat under a task shows as a fact; no name leaves the reader.
// Each stand-in is a fresh copy of node whose first launch the host scans: 3.2 s measured, five times rounded to 5 s.
vi.setConfig({ testTimeout: 20_000 });
const children: ChildProcess[] = [];
afterEach(async () => {
  const ended = children.splice(0).map(
    (child) =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGKILL");
      }),
  );
  await Promise.all(ended);
});

/**
 * A long-lived program under the given file name: no Boat sign-in or spend.
 * A copied /bin/sleep is killed on launch by macOS (its platform signature does
 * not survive the copy), so the stand-in is a copy of node that says when it runs.
 */
async function runAs(name: string): Promise<number> {
  const program = join(scratchDir("boat-stand-in-"), name);
  copyFileSync(process.execPath, program);
  const child = spawn(program, ["-e", "console.log('up'); setTimeout(() => {}, 60000)"], {
    env: hostEnv(),
    stdio: ["ignore", "pipe", "ignore"],
  });
  children.push(child);
  if (!child.pid) throw new Error("stand-in did not start");
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.stdout?.once("data", () => resolve());
  });
  return child.pid;
}

const row = (pid: number, exited = false): ProcessReading => ({
  pid,
  parent: 1,
  group: pid,
  started: "Tue Oct 27 11:03:29 2026",
  cpuMs: 0,
  residentBytes: 1,
  ...(exited ? { exited: true } : {}),
});
const memory = () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 });

describe.skipIf(process.platform === "win32")("the boat program reader", () => {
  it("finds a running program named boat and no other, by its file name", async () => {
    const boat = await runAs("boat");
    const other = await runAs("boats");
    expect([...(await readBoatPids([boat, other, process.pid]))]).toEqual([boat]);
  });

  it("answers nothing for no programs", async () => {
    expect([...(await readBoatPids([]))]).toEqual([]);
  });
});

describe("boat file names", () => {
  it("reads macOS ps rows, whose names may hold spaces, and ignores near names", () => {
    const rows = ["  612 boat", " 7013 Google Chrome Helper", "  77 boat-ui", "88 BOAT.exe"].join(
      "\n",
    );
    expect(boatPidsFromPs(rows)).toEqual([612, 88]);
    expect(isBoatProgram("boat\n")).toBe(true);
    expect(isBoatProgram("boating")).toBe(false);
  });
});

describe("the boat fact across readings", () => {
  it("keeps a task for two readings after its last boat program, then lets it go", async () => {
    let running = new Set([10]);
    const watch = new BoatWatch(async () => running);
    const owners = new Map([
      [10, "INA-1"],
      [11, "INA-2"],
    ]);
    expect(await watch.tasks(owners)).toEqual(["INA-1"]);
    running = new Set();
    expect(await watch.tasks(owners)).toEqual(["INA-1"]);
    expect(await watch.tasks(owners)).toEqual(["INA-1"]);
    expect(await watch.tasks(owners)).toEqual([]);
  });

  it("restarts the count when a boat program comes back between commands", async () => {
    let running = new Set([10]);
    const watch = new BoatWatch(async () => running);
    const owners = new Map([[10, "INA-1"]]);
    await watch.tasks(owners);
    running = new Set();
    await watch.tasks(owners);
    running = new Set([10]);
    await watch.tasks(owners);
    running = new Set();
    await watch.tasks(owners);
    expect(await watch.tasks(owners)).toEqual(["INA-1"]);
    expect(await watch.tasks(owners)).toEqual([]);
  });

  it("counts a reading that finds nothing as one with no boat", async () => {
    let result = new Set([10]);
    const watch = new BoatWatch(async () => result);
    const owners = new Map([[10, "INA-1"]]);
    await watch.tasks(owners);
    result = new Set();
    await watch.tasks(owners);
    await watch.tasks(owners);
    expect(await watch.tasks(owners)).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("the sampler's boat reading", () => {
  it("hands the home a task's boat id while its program runs, and only that task's", async () => {
    const boat = await runAs("boat");
    const quiet = await runAs("sleeper");
    const forget = [processRoots.add(boat, "INA-1"), processRoots.add(quiet, "INA-2")];
    try {
      const heard: (string[] | undefined)[] = [];
      const sampler = new ResourceSampler({
        memory,
        processes: readProcesses,
        boat: new BoatWatch(),
        observed: (_observation, _processes, _started, _window, _cpu, tasks) => {
          heard.push(tasks);
        },
      });
      await sampler.read();
      expect(heard).toEqual([["INA-1"]]);
    } finally {
      for (const stop of forget) stop();
    }
  });

  it("ignores an exited program that is not yet reaped", async () => {
    const forget = [processRoots.add(910001, "INA-1"), processRoots.add(910002, "INA-2")];
    try {
      const heard: (string[] | undefined)[] = [];
      const sampler = new ResourceSampler({
        memory,
        processes: async () => [row(910001, true), row(910002)],
        boat: new BoatWatch(async (pids) => new Set(pids)),
        observed: (_observation, _processes, _started, _window, _cpu, tasks) => {
          heard.push(tasks);
        },
      });
      await sampler.read();
      expect(heard).toEqual([["INA-2"]]);
    } finally {
      for (const stop of forget) stop();
    }
  });

  it("holds the boat through an unreadable process table, then lets it go", async () => {
    const forget = processRoots.add(910003, "INA-1");
    try {
      let table: ProcessReading[] | null = [row(910003)];
      const heard: (string[] | undefined)[] = [];
      const sampler = new ResourceSampler({
        memory,
        processes: async () => table,
        boat: new BoatWatch(async (pids) => new Set(pids)),
        observed: (_observation, _processes, _started, _window, _cpu, tasks) => {
          heard.push(tasks);
        },
      });
      await sampler.read();
      table = null;
      for (let reading = 0; reading < 3; reading += 1) await sampler.read();
      expect(heard).toEqual([["INA-1"], ["INA-1"], ["INA-1"], []]);
    } finally {
      forget();
    }
  });

  // INA-110 scenarios carry-across-load and posture-boat, chained over the real parts.
  it("carries a running boat program from the sampler through a computer's load answer to the home", async () => {
    const boat = await runAs("boat");
    const forget = processRoots.add(boat, "INA-1");
    const { line, answer } = workLoadLine({
      stateFile: join(scratchDir("boat-line-"), "holds.json"),
    });
    try {
      const sampler = new ResourceSampler({
        memory,
        processes: readProcesses,
        boat: new BoatWatch(),
        observed: (observation, processes, started, window, cpuWindow, tasks) =>
          line.observe(observation, processes, started, window, cpuWindow, tasks),
      });
      await sampler.read();
      const home = new ComputerLoads({
        local: { snapshot: () => ({ runs: [] }), taskIds: () => [], reconsider: () => {} },
        overrides: () => [],
        moving: () => [],
        work: {
          ask: async (_device, _channel, args) => answer(args),
          inReach: () => true,
          takesCurrentWork: () => true,
          onWorkDevice: () => () => {},
        },
      });
      await home.refresh("mini");
      expect(home.boat("INA-1", "mini")).toBe(true);
      expect(home.boat("INA-2", "mini")).toBe(false);
      const db = openInMemoryDatabase();
      try {
        const tasks = new TaskService({ db });
        seedTask(tasks, { id: "INA-1", title: "Work", status: "idle", worktreeDir: "/scratch" });
        const record = tasks.get("INA-1");
        if (!record) throw new Error("missing fixture task");
        const facts = {
          threadAwaitingAuthor: false,
          decisionCardOpen: false,
          captainGateOwed: false,
          deliverable: false,
          jobsRunning: false,
          pendingSettle: false,
          timedWait: false,
          checksWatched: false,
          accountHeld: false,
          waitsOnUnstarted: false,
          liveJobs: false,
          clientJobs: undefined,
          observable: true,
          blocked: false,
        };
        const posture = (turnRunning: boolean) =>
          deriveWorkPosture(record, () => ({
            ...facts,
            turnRunning,
            boat: home.boat("INA-1", "mini"),
          }));
        expect(posture(true)).toEqual({ state: "active", reason: "turn", boat: true });
        expect(posture(false)).toEqual({ state: "idle", reason: "inactive" });
      } finally {
        db.close();
      }
      home.dispose();
    } finally {
      forget();
      line.dispose();
    }
  });
});
