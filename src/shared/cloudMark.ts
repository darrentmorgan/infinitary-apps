import type { WorkPosture } from "./workPosture";

/**
 * The cloud a crewmate's task is working in (docs/cloud-runs.md): a discreet
 * outlined cloud drawn beside its solid, on the desktop stage and the phone's
 * native scene alike. The captain chose a styled cloud over a star on the
 * cloud runs plan, so a fixed star's glint stays the pin's alone.
 *
 * `path` is the outline in a unit box centered on the mark, +y down: "M" and
 * "C" (a cubic's two controls, then its end) and "Z" close it. Both painters
 * scale it by `size` glyph sizes and place it `dx` and `dy` glyph sizes from
 * the solid's center (right, and a touch above, clear of its name above it and its wait ring), so the two never drift apart.
 */
export const CLOUD_MARK = {
  size: 0.75,
  dx: 1.2,
  dy: -0.08,
  line: 1.15,
  alpha: 0.7,
  /** The inside's wash, a share of `alpha`, so the cloud reads as a shape and not a hole. */
  fill: 0.14,
  /** How far the cloud lifts and settles on its own beat, in glyph sizes; none on a settled frame. */
  bob: 0.03,
  bobRate: 0.9,
  path: [
    ["M", -0.32, 0.22],
    ["C", -0.5, 0.22, -0.52, -0.05, -0.33, -0.07],
    ["C", -0.35, -0.3, -0.03, -0.35, 0.06, -0.14],
    ["C", 0.2, -0.27, 0.41, -0.12, 0.32, 0.05],
    ["C", 0.5, 0.06, 0.5, 0.22, 0.34, 0.22],
    ["Z"],
  ],
} as const;

/** A task is drawn in a cloud while its posture names the cloud its run works in. */
export function inCloud(posture: Pick<WorkPosture, "cloud"> | undefined): boolean {
  return posture?.cloud !== undefined;
}
