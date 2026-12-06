import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";
import { MESSAGE_FILES_MAX_BYTES, MESSAGE_PICTURES_MAX_BYTES } from "@shared/pictureSets";
import { describe, expect, it } from "vitest";
import {
  readStaged,
  STAGED_MAX,
  STAGED_MAX_BYTES,
  StagedTexts,
  stagedArgs,
  stagedFitsLimits,
} from "./stagedText";

/** Exact-length base64 string for `bytes` binary bytes without random allocation overhead. */
function syntheticBase64(bytes: number): string {
  const groups = Math.floor(bytes / 3);
  const rem = bytes % 3;
  const body = "AAAA".repeat(groups);
  if (rem === 1) return `${body}AA==`;
  if (rem === 2) return `${body}AAA=`;
  return body;
}

/**
 * Evaluates the exact client-side admission check HomeLink.send runs before writing any frame:
 * either every frame fits CONNECTION_MAX_FRAME_BYTES and staged items fit STAGED_MAX / STAGED_MAX_BYTES,
 * or the request is refused before any frame leaves.
 */
function checkTransport(
  id: number,
  args: unknown,
): {
  allowed: boolean;
  staged: ReturnType<typeof stagedArgs>["staged"];
  compact: unknown;
} {
  const { args: compact, staged } = stagedArgs(id, args);
  const invokeFrame = JSON.stringify({
    t: "invoke",
    id,
    channel: "inf:converse",
    args: compact,
    staged: true,
  });
  const frames = [...staged.map((frame) => JSON.stringify(frame)), invokeFrame];
  const allowed =
    stagedFitsLimits(staged) &&
    frames.every((frame) => Buffer.byteLength(frame, "utf8") <= CONNECTION_MAX_FRAME_BYTES);
  return { allowed, staged, compact };
}

describe("formal verification: staged message attached files (INF-8893 part 2)", () => {
  // Rule 2 (bounded): every message within the 25 MB attached-file, 25 MB picture, and four 5 MB
  // text budgets either arrives whole with exact arguments on the home (all frames <=64 MiB and
  // staged totals <=64 items / <=128 MiB) or is refused before any frame leaves, never silently
  // dropping staged strings.
  it("rule 2 (bounded): every budgeted message arrives whole or is refused before any frame leaves", () => {
    const scenarios: {
      name: string;
      attached: number[];
      pictures: number[];
      texts: number[];
      expectAllowed: boolean;
    }[] = [
      // Single exact 25 MB file.
      {
        name: "single-25mb-file",
        attached: [MESSAGE_FILES_MAX_BYTES],
        pictures: [],
        texts: [],
        expectAllowed: true,
      },
      // Maximum single-item combination: 25 MB file + five 5 MB pictures + four 5 MB text files.
      {
        name: "full-budgets-combined",
        attached: [MESSAGE_FILES_MAX_BYTES],
        pictures: Array(5).fill(5 * 1024 * 1024),
        texts: Array(4).fill(5 * 1024 * 1024),
        expectAllowed: true,
      },
      // Exact 64 staged strings (32 attached files + 32 pictures of ~790 KB each -> >1 MiB base64 each).
      {
        name: "exact-64-staged-strings",
        attached: Array(32).fill(790 * 1024),
        pictures: Array(32).fill(790 * 1024),
        texts: [],
        expectAllowed: true,
      },
      // Counterexample 1: 33 attached files + 33 pictures of ~770 KB each -> 66 staged strings (> STAGED_MAX 64).
      // Fits both 25 MB budgets, yet must be refused before any frame leaves rather than silently dropped.
      {
        name: "overflow-66-staged-strings",
        attached: Array(33).fill(770 * 1024),
        pictures: Array(33).fill(770 * 1024),
        texts: [],
        expectAllowed: false,
      },
      // Counterexample 2: 35 attached files + 35 pictures of 720 KB each (< 1 MiB base64 each -> 0 staged).
      // Fits both 25 MB budgets, yet the single invoke frame is ~67 MB (> 64 MiB) and must be refused pre-send.
      {
        name: "unstaged-pieces-over-64mib-frame",
        attached: Array(35).fill(720 * 1024),
        pictures: Array(35).fill(720 * 1024),
        texts: [],
        expectAllowed: false,
      },
      // Mixed small + large pieces across both budgets (20 files + 10 pictures + 4 texts).
      {
        name: "mixed-pieces-within-limits",
        attached: [5 * 1024 * 1024, ...Array(19).fill(1024 * 1024)],
        pictures: Array(10).fill(2 * 1024 * 1024),
        texts: Array(4).fill(2 * 1024 * 1024),
        expectAllowed: true,
      },
    ];

    let id = 1;
    for (const sc of scenarios) {
      const attachedSum = sc.attached.reduce((a, b) => a + b, 0);
      const picSum = sc.pictures.reduce((a, b) => a + b, 0);
      expect(attachedSum).toBeLessThanOrEqual(MESSAGE_FILES_MAX_BYTES);
      expect(picSum).toBeLessThanOrEqual(MESSAGE_PICTURES_MAX_BYTES);

      const args = [
        {
          text: sc.name,
          attachedFiles: sc.attached.map((bytes, i) => ({
            name: `doc-${i}.pdf`,
            data: syntheticBase64(bytes),
          })),
          images: sc.pictures.map((bytes) => ({
            mimeType: "image/png" as const,
            data: syntheticBase64(bytes),
          })),
          files: sc.texts.map((bytes, i) => ({
            name: `note-${i}.txt`,
            text: "x".repeat(bytes),
          })),
        },
      ];

      const { allowed, staged, compact } = checkTransport(id, args);
      expect(allowed, sc.name).toBe(sc.expectAllowed);

      if (allowed) {
        expect(staged.length).toBeLessThanOrEqual(STAGED_MAX);
        const store = new StagedTexts();
        let totalStagedBytes = 0;
        for (const frame of staged) {
          totalStagedBytes += Buffer.byteLength(frame.text, "utf8");
          store.hold(frame);
        }
        expect(totalStagedBytes).toBeLessThanOrEqual(STAGED_MAX_BYTES);
        const restored = readStaged(
          { args: compact, staged: true },
          "inf:converse",
          store.take(id),
        );
        expect(restored).toEqual(args);
      }
      id++;
    }
  });
});
