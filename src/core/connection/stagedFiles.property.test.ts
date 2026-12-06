import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";
import { MESSAGE_FILES_MAX_BYTES, MESSAGE_PICTURES_MAX_BYTES } from "@shared/pictureSets";
import { describe, expect, it } from "vitest";
import { readStaged, STAGED_MAX, STAGED_MAX_BYTES, StagedTexts, stagedArgs } from "./stagedText";

/** Deterministic PRNG (Mulberry32) for reproducible property checks. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exact-length base64 string for `bytes` binary bytes without random allocation overhead. */
function syntheticBase64(bytes: number): string {
  const groups = Math.floor(bytes / 3);
  const rem = bytes % 3;
  const body = "AAAA".repeat(groups);
  if (rem === 1) return `${body}AA==`;
  if (rem === 2) return `${body}AAA=`;
  return body;
}

describe("formal verification: staged message attached files (INF-8893 part 2)", () => {
  // Rule 2 (property): any message payload within the budgets (<=25 MB attachedFiles, <=25 MB
  // pictures, <=4 text files up to 5 MB each) splits via stagedArgs into frames <=64 MiB and
  // staged totals <=128 MiB / <=64 items, and restores to the exact original arguments on the home.
  it("rule 2 (property): staged transport frames fit 64 MiB / 128 MiB limits and round-trip attachedFiles exactly", () => {
    const next = rng(20261205);
    const CASES = 100;
    for (let c = 0; c < CASES; c++) {
      // Partition up to 25 MB across 1..5 attached files (including exact 25 MB single file).
      const attachedCount = c === 0 ? 1 : 1 + Math.floor(next() * 5);
      let fileBudget =
        c === 0 ? MESSAGE_FILES_MAX_BYTES : Math.floor(next() * (MESSAGE_FILES_MAX_BYTES + 1));
      const attachedFiles: { name: string; data: string }[] = [];
      for (let i = 0; i < attachedCount && fileBudget > 0; i++) {
        const size = i === attachedCount - 1 ? fileBudget : Math.floor(next() * (fileBudget + 1));
        fileBudget -= size;
        if (size > 0) {
          attachedFiles.push({ name: `doc-${i}.pdf`, data: syntheticBase64(size) });
        }
      }

      // Partition up to 25 MB across 0..5 pictures (<=5 MB each).
      const picCount = c === 0 ? 5 : Math.floor(next() * 6);
      let picBudget =
        c === 0
          ? MESSAGE_PICTURES_MAX_BYTES
          : Math.floor(next() * (MESSAGE_PICTURES_MAX_BYTES + 1));
      const images: { mimeType: "image/png"; data: string }[] = [];
      for (let i = 0; i < picCount && picBudget > 0; i++) {
        const cap = Math.min(5 * 1024 * 1024, picBudget);
        const size = c === 0 ? cap : Math.floor(next() * (cap + 1));
        picBudget -= size;
        if (size > 0) {
          images.push({ mimeType: "image/png", data: syntheticBase64(size) });
        }
      }

      // Up to 4 text files of up to 5 MB each.
      const textCount = c === 0 ? 4 : Math.floor(next() * 5);
      const files: { name: string; text: string }[] = [];
      for (let i = 0; i < textCount; i++) {
        const size = c === 0 ? 5 * 1024 * 1024 : Math.floor(next() * (5 * 1024 * 1024 + 1));
        files.push({ name: `note-${i}.txt`, text: "x".repeat(size) });
      }

      const args = [{ text: `Case ${c}`, attachedFiles, images, files }];
      const { args: compact, staged } = stagedArgs(c + 1, args);

      // Every stage frame and the final invoke frame fit CONNECTION_MAX_FRAME_BYTES (64 MiB).
      expect(staged.length).toBeLessThanOrEqual(STAGED_MAX);
      let totalStagedBytes = 0;
      const store = new StagedTexts();
      for (const frame of staged) {
        const frameBytes = Buffer.byteLength(JSON.stringify(frame), "utf8");
        expect(frameBytes).toBeLessThanOrEqual(CONNECTION_MAX_FRAME_BYTES);
        totalStagedBytes += Buffer.byteLength(frame.text, "utf8");
        store.hold(frame);
      }
      expect(totalStagedBytes).toBeLessThanOrEqual(STAGED_MAX_BYTES);
      const invokeFrame = JSON.stringify({
        t: "invoke",
        id: c + 1,
        channel: "inf:converse",
        args: compact,
        staged: true,
      });
      expect(Buffer.byteLength(invokeFrame, "utf8")).toBeLessThanOrEqual(
        CONNECTION_MAX_FRAME_BYTES,
      );

      // Home restores the exact original arguments.
      const restored = readStaged(
        { args: compact, staged: true },
        "inf:converse",
        store.take(c + 1),
      );
      expect(restored).toEqual(args);
    }
  });
});
