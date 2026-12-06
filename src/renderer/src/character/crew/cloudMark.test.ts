import { CLOUD_MARK, inCloud } from "@shared/cloudMark";
import { describe, expect, it } from "vitest";
import type { CrewColors } from "./crewmate";
import { drawCrewmate } from "./crewmate";
import { CrewOrbit } from "./orbit";

// The captain's cloud runs plan (INF-17, written-in choice): a task working in
// Claude cloud or Codex Cloud wears a discreet cloud beside its crewmate
// instead of a star.
const colors: CrewColors = { accent: [127, 220, 255], hot: [255, 162, 87], boost: 1 };

/** A context that records the curves and points a cloud outline is drawn with. */
function curveContext() {
  /** Where the outline began: the last moveTo before its first curve. */
  let begin: [number, number] | undefined;
  let last: [number, number] | undefined;
  const curves: number[][] = [];
  const state: Record<string, unknown> = {};
  const calls = new Map<string, unknown[][]>();
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === "createRadialGradient") return () => ({ addColorStop: () => {} });
      return (...args: unknown[]) => {
        calls.set(key, [...(calls.get(key) ?? []), args]);
        if (key === "moveTo") last = [args[0] as number, args[1] as number];
        if (key === "bezierCurveTo") {
          begin ??= last;
          curves.push(args as number[]);
        }
      };
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, curves, calls, begin: () => begin };
}

const frame = {
  id: "a",
  status: "idle" as const,
  phase: "orbiting" as const,
  leaveMode: null,
  x: 120,
  y: 0,
  depth: 1,
  size: 30,
  alpha: 1,
  unfold: 1,
  spark: 0,
  trail: [],
  work: 0,
  spin: 0.7,
  nudge: 0,
  flash: 0,
  flicker: 0,
  seed: 0.3,
};

describe("the cloud mark", () => {
  it("reads a posture naming a cloud, and no other", () => {
    expect(inCloud({ cloud: "Claude cloud" })).toBe(true);
    expect(inCloud({})).toBe(false);
    expect(inCloud(undefined)).toBe(false);
  });

  it("is drawn beside the solid, to its right, outlined and washed, when the task is in a cloud", () => {
    const rec = curveContext();
    drawCrewmate(rec.ctx, { ...frame, cloud: 1 }, 0, 0, colors, 5_000);
    expect(rec.curves).toHaveLength(4);
    const moved = rec.begin();
    // The outline starts at its first point scaled by the mark's size, from the mark's own center.
    const start = CLOUD_MARK.path[0];
    const u = frame.size * CLOUD_MARK.size;
    expect(moved?.[0]).toBeCloseTo(120 + frame.size * CLOUD_MARK.dx + (start[1] as number) * u, 6);
    expect(moved?.[1]).toBeCloseTo(frame.size * CLOUD_MARK.dy + (start[2] as number) * u, 6);
    expect(rec.calls.get("closePath")).toHaveLength(1);
  });

  it("is not drawn when the task is not in a cloud, or while the crewmate has not unfolded", () => {
    const none = curveContext();
    drawCrewmate(none.ctx, frame, 0, 0, colors, 5_000);
    expect(none.curves).toHaveLength(0);
    const folded = curveContext();
    drawCrewmate(folded.ctx, { ...frame, cloud: 1, unfold: 0 }, 0, 0, colors, 5_000);
    expect(folded.curves).toHaveLength(0);
  });

  it("eases in on its crewmate's frame, lifts only while moving and rests level on a settled frame", () => {
    const model = new CrewOrbit(0);
    model.spawn("a", "working", 0, true, "high");
    expect(model.update(0).crew[0]?.cloud).toBeUndefined();
    model.setCloudRuns(["a"]);
    const first = model.update(16).crew[0];
    expect(first?.cloud).toBeGreaterThan(0);
    expect(first?.cloud).toBeLessThan(1);
    expect(first?.cloudBob).toBeDefined();
    for (let t = 116; t < 5_000; t += 100) model.update(t);
    expect(model.update(5_000).crew[0]?.cloud).toBeGreaterThan(0.99);
    expect(model.update(5_016, true).crew[0]?.cloudBob).toBeUndefined();
    model.setCloudRuns([]);
    for (let t = 5_100; t < 12_000; t += 100) model.update(t);
    expect(model.update(12_000).crew[0]?.cloud).toBeUndefined();
  });
});
