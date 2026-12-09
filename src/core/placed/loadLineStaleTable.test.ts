import { readFileSync } from "node:fs";
import type { CpuInfo } from "node:os";
import { join } from "node:path";
import type { ResourceMemory, ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type LoadJournalEntry, LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";
import { ResourceSampler } from "./resourceSampler";

// A declared run lost its place in the line moments after it started while its program ran on:
// on a Mac, 3 of 60 one-processor runs lost theirs within 60 ms of starting, and a whole test
// suite ran 28 minutes holding none, so the line started other runs on a computer it counted as
// idle. The sampler reads its process table, then waits for its memory reading before it hands
// the table to the line; a run that started and claimed its place in that wait is missing from
// the table, and the line read that absence as the run's end (docs/heavy-runs.md, "A whole
// group's lifetime").
// Fixture: recorded Mac ps rows: a crewmate's shell (4210), a run already in line (group 4400)
// and a new run's group leader (4512), both started by that shell; the 14-processor reading
// with 9.5 idle of loadPeak.test.ts, and the same computer fully busy.

const gib = 1024 ** 3;
const SHELL = 4210;
const FIRST = 4400;
const GROUP = 4512;
const demand = { cpu: 1, memoryBytes: 64 * 1024 ** 2 };
const shell = (): ProcessReading[] =>
  processesFromPs(`  ${SHELL}  4180  ${SHELL} 0:00.41  5120 Wed Dec  9 18:46:58 2026\n`) ?? [];
const first = (): ProcessReading[] =>
  processesFromPs(`  ${FIRST}  ${SHELL}  ${FIRST} 3:12.07  812000 Wed Dec  9 18:47:02 2026\n`) ??
  [];
const group = (): ProcessReading[] =>
  processesFromPs(`  ${GROUP}  ${SHELL}  ${GROUP} 0:00.02  2800 Wed Dec  9 18:47:16 2026\n`) ?? [];
const memory: ResourceMemory = {
  totalBytes: 24 * gib,
  freeBytes: 16 * gib,
  availableBytes: 16 * gib,
  memoryPressure: "normal",
};
const room: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory,
};
const busy: ResourceObservation = { ...room, cpu: { logicalCpus: 14, idleFraction: 0 } };

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

function journal(dir: string): LoadJournalEntry[] {
  return readFileSync(join(dir, "journal.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((text) => JSON.parse(text) as LoadJournalEntry);
}

describe("a run that claims its place while the sampler finishes a reading", () => {
  it("keeps its place when the reading's table was read before its group started", async () => {
    // The line's own watch of live groups is not this test's subject.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const dir = scratchDir("load-stale-table-");
    let clock = 0;
    let rows = shell();
    let cpuReads = 0;
    let waiting: ReturnType<typeof deferred<ResourceMemory>> | undefined;
    const asked = deferred<void>();
    const line = new LoadLine({
      stateFile: join(dir, "holds.json"),
      now: () => clock,
      wallClock: () => 0,
      processes: async () => rows.map((row) => ({ ...row })),
    });
    lines.push(line);
    const sampler = new ResourceSampler({
      memory: () => {
        if (!waiting) return memory;
        asked.resolve();
        return waiting.promise;
      },
      cpus: (): CpuInfo[] => {
        const n = ++cpuReads;
        return Array.from({ length: 14 }, () => ({
          model: "Recorded CPU",
          speed: 0,
          times: { user: n * 30, nice: 0, sys: n * 20, idle: n * 150, irq: 0 },
        }));
      },
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
      // A Mac's ps pass takes tens of milliseconds.
      processes: async () => {
        const began = clock;
        clock += 60;
        return { rows: rows.map((row) => ({ ...row })), began, ended: clock, beganWall: 0 };
      },
      observed: (observation, processes, started, window, cpuWindow) =>
        line.observe(observation, processes, started, window, cpuWindow),
    });
    await sampler.read();
    clock += 2000;
    waiting = deferred<ResourceMemory>();
    const reading = sampler.read();
    await asked.promise;
    // The sampler has read its table and waits for memory; the run's wrapper starts and claims.
    clock += 30;
    rows = [...shell(), ...group()];
    const run = await line.forTask("new").claim({ pid: GROUP, demand });
    expect(run.state).toBe("running");
    waiting.resolve(memory);
    await reading;
    expect(line.forTask("new").groups()).toEqual([{ id: run.id, state: "running", pid: GROUP }]);
    expect(
      journal(dir).filter((entry) => entry.event === "release" || entry.event === "exited"),
    ).toEqual([]);
    // Its group ends, and the next reading's table, read after the line held it, shows that.
    rows = shell();
    waiting = undefined;
    clock += 2000;
    await sampler.read();
    expect(line.forTask("new").groups()).toEqual([]);
    expect(journal(dir).filter((entry) => entry.event === "release")).toMatchObject([
      { hold: run.id, why: "its process group ended" },
    ]);
  });
});

describe("a process table read before the line held a run", () => {
  // Rules: (1) a reading's process table shows the end of a run's group only when the line held
  // the run before that reading began: a run that claimed its place after the reading began keeps
  // it, running or waiting, and is never counted as a program that ended; (2) a run held before
  // the reading began whose group is missing from its table leaves the line at that reading;
  // (3) a later reading shows the end of every group that ended, and a run already in line keeps
  // its place throughout.
  // Bounded check: every order of the sampler's three steps (the reading begins, its table is
  // read, the reading reaches the line) with a new run's group starting, its claim and its
  // group ending or not, those three in that order since a run's own live wrapper claims:
  // 30 orders, each on a fresh line, with room for the new run (it runs at its claim) and with
  // the computer busy behind the run already in line (it waits). A last reading after every
  // event reads the world as it is.
  type Event = "begin" | "read" | "deliver" | "start" | "claim" | "end";
  const orders: Event[][] = [];
  const permute = (rest: Event[], order: Event[]) => {
    if (!rest.length) {
      const at = (event: Event) => order.indexOf(event);
      if (
        at("begin") < at("read") &&
        at("read") < at("deliver") &&
        at("start") < at("claim") &&
        (!order.includes("end") || at("claim") < at("end"))
      )
        orders.push(order);
      return;
    }
    for (const event of rest)
      permute(
        rest.filter((other) => other !== event),
        [...order, event],
      );
  };
  permute(["begin", "read", "deliver", "start", "claim", "end"], []);
  permute(["begin", "read", "deliver", "start", "claim"], []);

  it("covers 30 orders", () => {
    expect(orders).toHaveLength(30);
  });

  async function setup(reading: ResourceObservation) {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const dir = scratchDir("load-stale-order-");
    let clock = 0;
    let rows = [...shell(), ...first()];
    const line = new LoadLine({
      stateFile: join(dir, "holds.json"),
      now: () => clock,
      wallClock: () => 0,
      processes: async () => rows.map((row) => ({ ...row })),
    });
    lines.push(line);
    line.observe(reading, rows, clock);
    const earlier = await line
      .forTask("first")
      .claim({ pid: FIRST, demand: { cpu: 4, memoryBytes: 2 * gib } });
    if (earlier.state !== "running") throw new Error("the run already in line runs");
    let began = 0;
    let table: ProcessReading[] = [];
    return {
      dir,
      tick: () => {
        clock += 1000;
      },
      begin: () => {
        began = clock;
      },
      read: () => {
        table = rows.map((row) => ({ ...row }));
      },
      deliver: () => line.observe(reading, table, began),
      start: () => {
        rows = [...rows, ...group()];
      },
      end: () => {
        rows = rows.filter((row) => row.group !== GROUP);
      },
      claim: async () => (await line.forTask("new").claim({ pid: GROUP, demand })).state,
      last: () => line.observe(reading, rows, clock),
      held: () =>
        line
          .forTask("new")
          .groups()
          .map((run) => run.state),
      first: () =>
        line
          .forTask("first")
          .groups()
          .map((run) => run.state),
    };
  }

  for (const [name, reading, state] of [
    ["room", room, "running"],
    ["busy", busy, "waiting"],
  ] as const)
    for (const order of orders)
      it(`${name}: ${order.join(" ")}`, async () => {
        const f = await setup(reading);
        // What the rules say, worked out from the order alone.
        let alive = false;
        let held = false;
        let heldAtBegin = false;
        let tableLists = false;
        for (const event of order) {
          f.tick();
          if (event === "begin") {
            heldAtBegin = held;
            f.begin();
          } else if (event === "read") {
            tableLists = alive;
            f.read();
          } else if (event === "deliver") {
            if (heldAtBegin && !tableLists) held = false;
            f.deliver();
          } else if (event === "start") {
            alive = true;
            f.start();
          } else if (event === "end") {
            alive = false;
            f.end();
          } else {
            held = true;
            expect(await f.claim()).toBe(state);
          }
          expect(f.held()).toEqual(held ? [state] : []);
          expect(f.first()).toEqual(["running"]);
        }
        f.tick();
        f.last();
        expect(f.held()).toEqual(held && alive ? [state] : []);
        expect(f.first()).toEqual(["running"]);
        expect(journal(f.dir).filter((entry) => entry.event === "exited")).toEqual([]);
      });
});
