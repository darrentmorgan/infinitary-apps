import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BoatWatch, boatPidsFromPs, isBoatProgram, readBoatPids } from "./boatPrograms";

// INA-110 part boat-fact: a program named boat under a task shows as a fact; no name leaves the reader.
const children: ChildProcess[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/**
 * A long-lived program under the given file name: no Boat sign-in or spend.
 * A copied /bin/sleep is killed on launch by macOS (its platform signature does
 * not survive the copy), so the stand-in is a copy of node that waits.
 */
function runAs(name: string): number {
  const folder = mkdtempSync(join(tmpdir(), "boat-stand-in-"));
  folders.push(folder);
  const program = join(folder, name);
  copyFileSync(process.execPath, program);
  const child = spawn(program, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  children.push(child);
  if (!child.pid) throw new Error("stand-in did not start");
  return child.pid;
}

describe.skipIf(process.platform === "win32")("the boat program reader", () => {
  it("finds a running program named boat and no other, by its file name", async () => {
    const boat = runAs("boat");
    const other = runAs("boats");
    // Give the new programs time to exec, so ps lists their copied file name.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect([...((await readBoatPids([boat, other, process.pid])) ?? [])]).toEqual([boat]);
  });

  it("answers nothing for no programs", async () => {
    expect([...((await readBoatPids([])) ?? [])]).toEqual([]);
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

  it("counts an unreadable reading as one with no boat", async () => {
    let result: Set<number> | null = new Set([10]);
    const watch = new BoatWatch(async () => result);
    const owners = new Map([[10, "INA-1"]]);
    await watch.tasks(owners);
    result = null;
    await watch.tasks(owners);
    await watch.tasks(owners);
    expect(await watch.tasks(owners)).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("the sampler's boat reading", () => {
  it("hands the home a task's boat id while its program runs, and only that task's", async () => {
    const { ResourceSampler } = await import("./resourceSampler");
    const { readProcesses } = await import("./processResources");
    const { processRoots } = await import("./processRoots");
    const boat = runAs("boat");
    const quiet = runAs("sleeper");
    const forget = [processRoots.add(boat, "INA-1"), processRoots.add(quiet, "INA-2")];
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const heard: (string[] | undefined)[] = [];
      const sampler = new ResourceSampler({
        memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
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
});
