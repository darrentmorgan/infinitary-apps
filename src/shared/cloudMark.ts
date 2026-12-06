import type { WorkPosture } from "./workPosture";

/** The two places a crewmate's task can work away from this computer: a vendor's cloud, or boat.dev. */
export type PlaceKind = "cloud" | "boat";

/**
 * Where a crewmate's task works (docs/cloud-runs.md, docs/crew-orbits.md): a
 * discreet outlined mark drawn beside its solid, on the desktop stage and the
 * phone's native scene alike. The captain chose a styled cloud over a star on
 * the cloud runs plan, so a fixed star's glint stays the pin's alone, and a
 * small boat for boat.dev sessions on the boat plan.
 *
 * Each outline in `paths` is in a unit box centered on the mark, +y down: "M"
 * and "C" (a cubic's two controls, then its end) and "Z" close it. Both
 * painters scale it by `size` glyph sizes and place it `dx` and `dy` glyph
 * sizes from the solid's center (right, and a touch above, clear of its name
 * above it and its wait ring), so the two never drift apart. The kinds share
 * every number but the outline.
 */
export const PLACE_MARK = {
  size: 0.75,
  dx: 1.2,
  dy: -0.08,
  line: 1.15,
  alpha: 0.7,
  /** The inside's wash, a share of `alpha`, so the mark reads as a shape and not a hole. */
  fill: 0.14,
  /** How far the mark lifts and settles on its own beat, in glyph sizes; none on a settled frame. */
  bob: 0.03,
  bobRate: 0.9,
  paths: {
    cloud: [
      ["M", -0.32, 0.22],
      ["C", -0.5, 0.22, -0.52, -0.05, -0.33, -0.07],
      ["C", -0.35, -0.3, -0.03, -0.35, 0.06, -0.14],
      ["C", 0.2, -0.27, 0.41, -0.12, 0.32, 0.05],
      ["C", 0.5, 0.06, 0.5, 0.22, 0.34, 0.22],
      ["Z"],
    ],
    // A hull and one sail.
    boat: [
      ["M", -0.515, 0.077],
      ["C", -0.171, 0.077, 0.171, 0.077, 0.515, 0.077],
      ["C", 0.448, 0.2, 0.403, 0.278, 0.314, 0.278],
      ["C", 0.104, 0.278, -0.104, 0.278, -0.314, 0.278],
      ["C", -0.403, 0.278, -0.459, 0.2, -0.515, 0.077],
      ["Z"],
      ["M", 0.045, -0.438],
      ["C", 0.045, -0.296, 0.045, -0.155, 0.045, -0.013],
      ["C", -0.09, -0.013, -0.224, -0.013, -0.358, -0.013],
      ["C", -0.246, -0.147, -0.09, -0.326, 0.045, -0.438],
      ["Z"],
    ],
  },
} as const;

/**
 * The place a task is drawn in: its cloud while its posture names the cloud
 * its run works in, else the boat while a boat program runs under it. A task
 * that holds both draws the cloud.
 */
export function placeOf(
  posture: Pick<WorkPosture, "cloud" | "boat"> | undefined,
): PlaceKind | undefined {
  if (posture?.cloud !== undefined) return "cloud";
  return posture?.boat ? "boat" : undefined;
}
