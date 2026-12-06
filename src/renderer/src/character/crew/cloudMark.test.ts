import { PLACE_MARK, placeOf } from "@shared/cloudMark";
import { describe, expect, it } from "vitest";
import type { CrewColors } from "./crewmate";
import { drawCrewmate } from "./crewmate";
import { CrewOrbit } from "./orbit";

// The captain's cloud runs plan (INF-17, written-in choice): a task working in
// Claude cloud or Codex Cloud wears a discreet cloud beside its crewmate
// instead of a star. His boat plan (INA-110, "we should add a boat icon next to
// boat.dev sessions also") gives a task with a boat program a boat beside it, in
// the same place and size.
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

describe("the place mark", () => {
  it("reads a posture naming a cloud as the cloud, a boat as the boat, both as the cloud, and neither as none", () => {
    expect(placeOf({ cloud: "Claude cloud" })).toBe("cloud");
    expect(placeOf({ boat: true })).toBe("boat");
    expect(placeOf({ cloud: "Claude cloud", boat: true })).toBe("cloud");
    expect(placeOf({ boat: false })).toBeUndefined();
    expect(placeOf({})).toBeUndefined();
    expect(placeOf(undefined)).toBeUndefined();
  });

  it("gives both outlines the same box, the cloud as it was and the boat a hull and a sail", () => {
    const [cloud, boat] = [PLACE_MARK.paths.cloud, PLACE_MARK.paths.boat];
    expect(cloud.filter(([op]) => op === "C")).toHaveLength(4);
    expect(boat.filter(([op]) => op === "M")).toHaveLength(2);
    expect(boat.filter(([op]) => op === "C")).toHaveLength(7);
    for (const path of [cloud, boat])
      for (const seg of path)
        for (const n of seg.slice(1) as number[]) expect(Math.abs(n)).toBeLessThanOrEqual(0.52);
  });

  it.each([
    ["cloud", 4, 1],
    ["boat", 7, 2],
  ] as const)(
    "draws the %s beside the solid, to its right, outlined and washed",
    (kind, curveCount, closes) => {
      const rec = curveContext();
      drawCrewmate(rec.ctx, { ...frame, place: 1, placeKind: kind }, 0, 0, colors, 5_000);
      expect(rec.curves).toHaveLength(curveCount);
      const moved = rec.begin();
      // The outline starts at its first point scaled by the mark's size, from the mark's own center.
      const start = PLACE_MARK.paths[kind][0];
      const u = frame.size * PLACE_MARK.size;
      expect(moved?.[0]).toBeCloseTo(
        120 + frame.size * PLACE_MARK.dx + (start[1] as number) * u,
        6,
      );
      expect(moved?.[1]).toBeCloseTo(frame.size * PLACE_MARK.dy + (start[2] as number) * u, 6);
      expect(rec.calls.get("closePath")).toHaveLength(closes);
    },
  );

  it("is not drawn when the task is in no place, or while the crewmate has not unfolded", () => {
    const none = curveContext();
    drawCrewmate(none.ctx, frame, 0, 0, colors, 5_000);
    expect(none.curves).toHaveLength(0);
    const folded = curveContext();
    drawCrewmate(
      folded.ctx,
      { ...frame, place: 1, placeKind: "boat", unfold: 0 },
      0,
      0,
      colors,
      5_000,
    );
    expect(folded.curves).toHaveLength(0);
  });

  it("eases in on its crewmate's frame, lifts only while moving, rests level when settled and keeps its outline while it fades", () => {
    const model = new CrewOrbit(0);
    model.spawn("a", "working", 0, true, "high");
    expect(model.update(0).crew[0]?.place).toBeUndefined();
    model.setPlaceRuns(new Map([["a", "boat"]]));
    const first = model.update(16).crew[0];
    expect(first?.place).toBeGreaterThan(0);
    expect(first?.place).toBeLessThan(1);
    expect(first?.placeKind).toBe("boat");
    expect(first?.placeBob).toBeDefined();
    for (let t = 116; t < 5_000; t += 100) model.update(t);
    expect(model.update(5_000).crew[0]?.place).toBeGreaterThan(0.99);
    expect(model.update(5_016, true).crew[0]?.placeBob).toBeUndefined();
    model.setPlaceRuns(new Map());
    expect(model.update(5_100).crew[0]?.placeKind).toBe("boat");
    for (let t = 5_200; t < 12_000; t += 100) model.update(t);
    expect(model.update(12_000).crew[0]?.place).toBeUndefined();
  });
});
