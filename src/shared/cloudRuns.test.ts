import { describe, expect, it } from "vitest";
import { CLOUD_RUNS, CLOUD_RUNS_WORDS, cloudRunsAllow, cloudRunsOf } from "./cloudRuns";

// The approved plan's spec for the setting: Off by default; Claude cloud, Codex Cloud, both.
describe("the Cloud runs setting", () => {
  it("offers Off, Claude cloud, Codex Cloud and both, in that order", () => {
    expect(CLOUD_RUNS.map((value) => CLOUD_RUNS_WORDS.label(value))).toEqual([
      "Off",
      "Claude cloud",
      "Codex Cloud",
      "Both",
    ]);
  });

  it("reads a missing or unknown saved value as off", () => {
    expect(cloudRunsOf(undefined)).toBe("off");
    expect(cloudRunsOf(null)).toBe("off");
    expect(cloudRunsOf("everything")).toBe("off");
    expect(cloudRunsOf("codex")).toBe("codex");
  });

  it("allows only the services the value names", () => {
    expect([
      cloudRunsAllow("off", "claude"),
      cloudRunsAllow("claude", "claude"),
      cloudRunsAllow("claude", "codex"),
      cloudRunsAllow("codex", "claude"),
      cloudRunsAllow("both", "claude"),
      cloudRunsAllow("both", "codex"),
      cloudRunsAllow(undefined, "claude"),
    ]).toEqual([false, true, false, false, true, true, false]);
  });
});
