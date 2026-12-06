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
  invokeFrameBytes: number;
} {
  const { args: compact, staged } = stagedArgs(id, args);
  const invokeFrame = JSON.stringify({
    t: "invoke",
    id,
    channel: "inf:converse",
    args: compact,
    staged: true,
  });
  const invokeFrameBytes = Buffer.byteLength(invokeFrame, "utf8");
  const frames = [...staged.map((frame) => JSON.stringify(frame)), invokeFrame];
  const allowed =
    stagedFitsLimits(staged) &&
    frames.every((frame) => Buffer.byteLength(frame, "utf8") <= CONNECTION_MAX_FRAME_BYTES);
  return { allowed, staged, compact, invokeFrameBytes };
}

describe("formal verification: staged message attached files (INF-8893 part 2)", () => {
  // Rule 2 (bounded): for every staged-string count from 0 to 66 (770 KB pieces, >1 MiB base64 each,
  // within both 25 MB budgets) and every unstaged piece count from 0 to 70 (720 KB pieces, <1 MiB
  // base64 each, crossing the 64 MiB frame limit), plus exact 25 MB single and full combined budgets,
  // a message either arrives whole with exact arguments on the home or is refused before any frame
  // leaves, never silently dropping staged strings.
  it("rule 2 (bounded): every count up to 66 staged strings and 70 unstaged pieces arrives whole or is refused pre-send", () => {
    const stagedPiece = syntheticBase64(770 * 1024); // ~1.027 MiB base64 (>= STAGED_TEXT_MIN_BYTES)
    const unstagedPiece = syntheticBase64(720 * 1024); // ~960 KiB base64 (< STAGED_TEXT_MIN_BYTES)

    // Bound 1: every staged-string count n in 0..66 (split evenly across attachedFiles and pictures,
    // staying within both 25 MB budgets). Independent expectation: home holds at most STAGED_MAX (64).
    for (let n = 0; n <= 66; n++) {
      const fileCount = Math.ceil(n / 2);
      const picCount = Math.floor(n / 2);
      expect(fileCount * 770 * 1024).toBeLessThanOrEqual(MESSAGE_FILES_MAX_BYTES);
      expect(picCount * 770 * 1024).toBeLessThanOrEqual(MESSAGE_PICTURES_MAX_BYTES);

      const args = [
        {
          text: `staged-count-${n}`,
          attachedFiles: Array.from({ length: fileCount }, (_, i) => ({
            name: `f-${i}.pdf`,
            data: stagedPiece,
          })),
          images: Array.from({ length: picCount }, () => ({
            mimeType: "image/png" as const,
            data: stagedPiece,
          })),
        },
      ];

      const id = 100 + n;
      const { allowed, staged, compact } = checkTransport(id, args);
      const expectedAllowed = n <= STAGED_MAX;
      expect(allowed, `staged count ${n}`).toBe(expectedAllowed);

      if (allowed) {
        const store = new StagedTexts();
        let totalStagedBytes = 0;
        for (const frame of staged) {
          totalStagedBytes += Buffer.byteLength(frame.text, "utf8");
          store.hold(frame);
        }
        expect(totalStagedBytes).toBeLessThanOrEqual(STAGED_MAX_BYTES);
        const restored = readStaged(
          { args: compact, ...(staged.length > 0 ? { staged: true as const } : {}) },
          "inf:converse",
          store.take(id),
        );
        expect(restored).toEqual(args);
      }
    }

    // Bound 2: every unstaged piece count k in 0..70 (720 KB pieces, 0 staged strings, crossing the
    // 64 MiB frame limit within both 25 MB budgets). Independent expectation: admitted iff the single
    // invoke frame fits CONNECTION_MAX_FRAME_BYTES (64 MiB).
    let sawRefusedUnstaged = false;
    for (let k = 0; k <= 70; k++) {
      const fileCount = Math.ceil(k / 2);
      const picCount = Math.floor(k / 2);
      expect(fileCount * 720 * 1024).toBeLessThanOrEqual(MESSAGE_FILES_MAX_BYTES);
      expect(picCount * 720 * 1024).toBeLessThanOrEqual(MESSAGE_PICTURES_MAX_BYTES);

      const args = [
        {
          text: `unstaged-count-${k}`,
          attachedFiles: Array.from({ length: fileCount }, (_, i) => ({
            name: `u-${i}.pdf`,
            data: unstagedPiece,
          })),
          images: Array.from({ length: picCount }, () => ({
            mimeType: "image/png" as const,
            data: unstagedPiece,
          })),
        },
      ];

      const id = 200 + k;
      const { allowed, staged, compact, invokeFrameBytes } = checkTransport(id, args);
      expect(staged).toHaveLength(0);
      const expectedAllowed = invokeFrameBytes <= CONNECTION_MAX_FRAME_BYTES;
      expect(allowed, `unstaged count ${k}`).toBe(expectedAllowed);
      if (!allowed) sawRefusedUnstaged = true;
      else expect(compact).toEqual(args);
    }
    expect(sawRefusedUnstaged).toBe(true);

    // Exact 25 MB single file and full combined budgets (25 MB file + five 5 MB pictures + four 5 MB text files).
    const fullArgs = [
      {
        text: "full-budgets-combined",
        attachedFiles: [{ name: "report.pdf", data: syntheticBase64(MESSAGE_FILES_MAX_BYTES) }],
        images: Array.from({ length: 5 }, () => ({
          mimeType: "image/png" as const,
          data: syntheticBase64(5 * 1024 * 1024),
        })),
        files: Array.from({ length: 4 }, (_, i) => ({
          name: `note-${i}.txt`,
          text: "x".repeat(5 * 1024 * 1024),
        })),
      },
    ];
    const full = checkTransport(300, fullArgs);
    expect(full.allowed).toBe(true);
    const fullStore = new StagedTexts();
    for (const frame of full.staged) fullStore.hold(frame);
    expect(
      readStaged({ args: full.compact, staged: true }, "inf:converse", fullStore.take(300)),
    ).toEqual(fullArgs);
  });
});
