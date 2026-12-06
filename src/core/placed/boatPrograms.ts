import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { RESOURCE_READ_TIMEOUT_MS } from "@shared/resources";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { programName, readWindowsPlaces } from "./windowsProcesses";

const exec = promisify(execFile);

/** The program file name boat.dev's command line installs; nothing else about a program is kept. */
export const BOAT_PROGRAM = "boat";

/** How many readings a task keeps the fact after its last boat program ends. */
export const BOAT_KEPT_READINGS = 2;

/** Names are compared here and never leave: callers learn only which numbers match. */
export function isBoatProgram(name: string): boolean {
  return (
    name
      .trim()
      .replace(/\.exe$/i, "")
      .toLowerCase() === BOAT_PROGRAM
  );
}

/** `ps -o pid=,ucomm=` rows; a program name may hold spaces. */
export function boatPidsFromPs(text: string): number[] {
  const pids: number[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (match && isBoatProgram(match[2] ?? "")) pids.push(Number(match[1]));
  }
  return pids;
}

const PS_CHUNK = 400;

/**
 * Which of these programs run a program named `boat`, by file name alone
 * (the one exception to the process reading's "metadata only" rule,
 * docs/heavy-runs.md, "A boat program"): no name, path or argument is returned. A program
 * whose name cannot be read is not counted.
 */
export async function readBoatPids(pids: readonly number[]): Promise<Set<number>> {
  const found = new Set<number>();
  if (pids.length === 0) return found;
  const platform = hostPlatform();
  try {
    if (platform === "darwin") {
      for (let at = 0; at < pids.length; at += PS_CHUNK) {
        const chunk = pids.slice(at, at + PS_CHUNK);
        const stdout = await exec("/bin/ps", ["-o", "pid=,ucomm=", "-p", chunk.join(",")], {
          env: hostEnv({ LC_ALL: "C" }),
          encoding: "utf8",
          timeout: RESOURCE_READ_TIMEOUT_MS,
        })
          .then((done) => done.stdout)
          // ps exits 1 when any listed program has already ended, yet still lists the rest.
          // A killed ps may have cut a longer name short, so its partial output is dropped.
          .catch((error: { stdout?: unknown; killed?: boolean; signal?: unknown }) =>
            typeof error.stdout === "string" && !error.killed && !error.signal ? error.stdout : "",
          );
        for (const pid of boatPidsFromPs(stdout)) found.add(pid);
      }
    } else if (platform === "linux") {
      for (const pid of pids) {
        const comm = await readFile(`/proc/${pid}/comm`, "utf8").catch(() => "");
        if (isBoatProgram(comm)) found.add(pid);
      }
    } else if (platform === "win32") {
      // No folder: reading it opens the program's memory, which a name never needs.
      const places = readWindowsPlaces(pids, { image: true, folder: false });
      for (const [pid, place] of places ?? [])
        if (place.image && isBoatProgram(programName(place.image))) found.add(pid);
    }
  } catch {
    // A listing that cannot be read counts as no boat for this reading.
  }
  return found;
}

/**
 * The tasks with a boat program running, kept for `BOAT_KEPT_READINGS`
 * readings after the last one ends so back-to-back commands do not blink.
 * A reading that finds no boat, readable or not, counts as one missed.
 */
export class BoatWatch {
  private readonly missed = new Map<string, number>();

  constructor(
    private readonly read: (pids: readonly number[]) => Promise<Set<number>> = readBoatPids,
  ) {}

  /** `owners` maps each program of a task's own to that task; others are never read. */
  async tasks(owners: ReadonlyMap<number, string>): Promise<string[]> {
    const boats = await this.read([...owners.keys()]);
    const seen = new Set<string>();
    for (const pid of boats) {
      const task = owners.get(pid);
      if (task) seen.add(task);
    }
    for (const task of seen) this.missed.set(task, 0);
    for (const [task, missed] of this.missed) {
      if (seen.has(task)) continue;
      if (missed >= BOAT_KEPT_READINGS) this.missed.delete(task);
      else this.missed.set(task, missed + 1);
    }
    return [...this.missed.keys()].sort();
  }
}
