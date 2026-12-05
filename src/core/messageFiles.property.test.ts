import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileSizeWords, safeDisplayName } from "@shared/attachments";
import {
  MESSAGE_FILES_MAX_BYTES,
  messageFilesBytes,
  messageFilesFit,
  takeFilesWithinBudget,
} from "@shared/pictureSets";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { initAttachmentsDir, keepFiles } from "./attachments";
import { handOverFiles } from "./orchestrator/pictureHandover";
import { withKeptFiles } from "./overflow";

/** Deterministic PRNG (Mulberry32) so property checks are reproducible. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A base64 string whose decoded byte length is exact without allocating megabytes per case. */
function syntheticBase64(bytes: number): string {
  const groups = Math.floor(bytes / 3);
  const rem = bytes % 3;
  const body = "AAAA".repeat(groups);
  if (rem === 1) return `${body}AA==`;
  if (rem === 2) return `${body}AAA=`;
  return body;
}

describe("formal verification: message attached files", () => {
  const SEED = 20261205;

  it("rule 1 (budget): takeFilesWithinBudget never exceeds MESSAGE_FILES_MAX_BYTES and agrees with messageFilesFit", () => {
    const next = rng(SEED);
    const CASES = 500;
    const edgeSizes = [
      0,
      1,
      2,
      3,
      1024,
      5 * 1024 * 1024,
      MESSAGE_FILES_MAX_BYTES - 1,
      MESSAGE_FILES_MAX_BYTES,
      MESSAGE_FILES_MAX_BYTES + 1,
    ];
    for (let c = 0; c < CASES; c++) {
      const heldCount = Math.floor(next() * 4);
      const addCount = Math.floor(next() * 6);
      const pickSize = () =>
        next() < 0.35
          ? (edgeSizes[Math.floor(next() * edgeSizes.length)] ?? 0)
          : Math.floor(next() * (MESSAGE_FILES_MAX_BYTES + 2 * 1024 * 1024));
      // Build held set that starts within budget.
      let heldSum = 0;
      const held: { data: string; bytes: number }[] = [];
      for (let i = 0; i < heldCount; i++) {
        const bytes = Math.floor(next() * Math.max(1, MESSAGE_FILES_MAX_BYTES - heldSum + 1));
        if (heldSum + bytes <= MESSAGE_FILES_MAX_BYTES) {
          held.push({ data: syntheticBase64(bytes), bytes });
          heldSum += bytes;
        }
      }
      const items = Array.from({ length: addCount }, () => {
        const bytes = pickSize();
        return { data: syntheticBase64(bytes), bytes };
      });

      const { taken, refused } = takeFilesWithinBudget(held, items);
      const combined = [...held, ...taken];
      const exactTotal = combined.reduce((sum, item) => sum + item.bytes, 0);

      expect(messageFilesBytes(combined)).toBe(exactTotal);
      expect(exactTotal).toBeLessThanOrEqual(MESSAGE_FILES_MAX_BYTES);
      expect(messageFilesFit(combined)).toBe(true);
      expect(refused).toBe(taken.length < items.length);

      // Independent reference check: greedy in order must accept every item that fits remaining room.
      let room = MESSAGE_FILES_MAX_BYTES - heldSum;
      let expectedCount = 0;
      for (const item of items) {
        if (item.bytes <= room) {
          room -= item.bytes;
          expectedCount++;
        }
      }
      expect(taken.length).toBe(expectedCount);
    }
  });

  it("rule 2 (kept-copy integrity): keepFiles round-trips exact bytes and handOverFiles detects tampering or absence", async () => {
    const dir = scratchDir("infinitary-fv-files-");
    initAttachmentsDir(join(dir, "attachments"));
    const next = rng(SEED + 1);
    const CASES = 40;
    for (let c = 0; c < CASES; c++) {
      const count = 1 + Math.floor(next() * 3);
      const originals = Array.from({ length: count }, (_, idx) => {
        const len = Math.floor(next() * 4096);
        const bytes = Buffer.alloc(len);
        for (let b = 0; b < len; b++) bytes[b] = Math.floor(next() * 256);
        return { name: `doc-${c}-${idx}.pdf`, bytes };
      });
      const kept = keepFiles(
        randomUUID(),
        originals.map((o) => ({ name: o.name, data: o.bytes.toString("base64") })),
      );
      expect(kept).toHaveLength(originals.length);
      for (let i = 0; i < kept.length; i++) {
        const ref = kept[i];
        const orig = originals[i];
        if (!ref || !orig) throw new Error("missing ref");
        expect(ref.kind).toBe("file");
        expect(ref.bytes).toBe(orig.bytes.length);
        expect(readFileSync(ref.path).equals(orig.bytes)).toBe(true);
      }

      // Intact delivery succeeds for all files.
      const intactResult = await handOverFiles(
        { receives: true, deliver: async (path) => `/handover/${path.split("/").pop()}` },
        kept,
      );
      expect(intactResult.handed).toHaveLength(kept.length);
      expect(intactResult.missing).toEqual([]);

      // Tamper or remove the first file: handOverFiles must report it missing and never deliver it.
      const first = kept[0];
      if (!first) throw new Error("no first");
      if (c % 2 === 0) {
        writeFileSync(first.path, Buffer.from("tampered-bytes"));
      } else {
        rmSync(first.path);
      }
      const deliveredPaths: string[] = [];
      const afterTamper = await handOverFiles(
        {
          receives: true,
          deliver: async (path) => {
            deliveredPaths.push(path);
            return `/handover/${path.split("/").pop()}`;
          },
        },
        kept,
      );
      expect(deliveredPaths).not.toContain(first.path);
      expect(afterTamper.missing.map((m) => m.name)).toContain(first.name);
      expect(afterTamper.handed).toHaveLength(kept.length - 1);
    }
  });

  it("rule 3 (path privacy): withKeptFiles emits [attached file: name, size] and never leaks the local path", () => {
    const next = rng(SEED + 2);
    const dirs = [
      "/Users/alice/Private/Taxes",
      "/home/bob/secret-folder",
      "C:\\Users\\carol\\Documents",
      "/var/folders/5x/secret-temp",
    ];
    const names = [
      "report.pdf",
      "Q4 budget été.xlsx",
      "archive (1).zip",
      "data\u0000bad.bin",
      "notes.txt",
    ];
    for (let c = 0; c < 100; c++) {
      const folder = dirs[Math.floor(next() * dirs.length)] ?? "/tmp/secret";
      const rawName = names[Math.floor(next() * names.length)] ?? "file.pdf";
      const safeName = safeDisplayName(rawName);
      const localPath = `${folder}/${safeName}`;
      const bytes = Math.floor(next() * MESSAGE_FILES_MAX_BYTES);
      const out = withKeptFiles(
        "Please check this",
        [{ kind: "file", name: safeName, path: localPath, bytes, sha256: "a".repeat(64) }],
        c % 2 === 0 ? "firstmate" : "crewmate",
      );
      expect(out).toContain(`[attached file: ${safeName}, ${fileSizeWords(bytes)}]`);
      expect(out).not.toContain(folder);
      expect(out).not.toContain(localPath);
    }
  });
});
