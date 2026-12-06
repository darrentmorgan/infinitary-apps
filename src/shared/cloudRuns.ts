import { z } from "zod";
import * as m from "./i18n/messages.generated.ts";

/**
 * Which cloud services a project lets a crewmate hand a task's coding to
 * (docs/cloud-runs.md): `off`, the default, keeps every task's coding on the
 * person's own computers; `claude` allows Claude cloud, `codex` Codex Cloud,
 * and `both` either.
 */
export const CLOUD_RUNS = ["off", "claude", "codex", "both"] as const;
export const cloudRunsSchema = z.enum(CLOUD_RUNS);
export type CloudRuns = z.infer<typeof cloudRunsSchema>;

export type CloudVendor = "claude" | "codex";

/**
 * A saved value as a setting: an unknown or missing one reads `off`, so a
 * newer home's value never starts a cloud run for an older reader
 * (docs/saved-data-compatibility.md).
 */
export function cloudRunsOf(value: unknown): CloudRuns {
  const parsed = cloudRunsSchema.safeParse(value);
  return parsed.success ? parsed.data : "off";
}

/** Whether the setting lets a crewmate use this service. */
export function cloudRunsAllow(setting: CloudRuns | undefined, vendor: CloudVendor): boolean {
  const value = cloudRunsOf(setting);
  return value === "both" || value === vendor;
}

/** The words a person reads for the setting, in the process's language. */
export const CLOUD_RUNS_WORDS = {
  get title() {
    return m.settingsProjectsCloudRuns();
  },
  label(value: CloudRuns): string {
    if (value === "claude") return m.settingsProjectsCloudRunsClaude();
    if (value === "codex") return m.settingsProjectsCloudRunsCodex();
    if (value === "both") return m.settingsProjectsCloudRunsBoth();
    return m.settingsProjectsCloudRunsOff();
  },
  /** What the row says under its name, by its value. */
  description(value: CloudRuns): string {
    if (value === "claude") return m.settingsProjectsCloudRunsClaudeDescription();
    if (value === "codex") return m.settingsProjectsCloudRunsCodexDescription();
    if (value === "both") return m.settingsProjectsCloudRunsBothDescription();
    return m.settingsProjectsCloudRunsOffDescription();
  },
};
