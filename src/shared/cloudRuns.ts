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

/**
 * A Codex Cloud environment's id as chatgpt.com shows it: one word, so it can
 * be passed to `codex exec --cloud --env` as a single argument.
 */
export const codexEnvironmentSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\s"'\\]+$/);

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

/**
 * The most a run is watched for. A cloud agent working on a real task can run
 * for hours, so the bound is twice a pull request run's (`RUN_WATCH_BOUND_MS`).
 */
export const CLOUD_RUN_BOUND_MS = 6 * 60 * 60_000;

/** The supervisor's tick, the same read interval the CI run watch uses. */
export const CLOUD_RUN_TICK_MS = 60_000;

/** What the app last read of a cloud run: it has not begun, it works, or it ended. */
export type CloudRunState = "queued" | "running" | "ended";

/** How a run ended, as the vendor's own state says it, or why the app stopped reading it. */
export type CloudRunOutcome =
  | "completed"
  | "failed"
  | "cancelled"
  | "timed-out"
  | "gone"
  | "unreadable";

/** Whether the app still reads the run: an ended run is kept only until its branches are cleaned up. */
export function cloudRunWatched(run: Pick<CloudRun, "endedAt">): boolean {
  return run.endedAt === undefined;
}

/**
 * One run a task handed to a cloud, kept on its delivery until the crewmate
 * has read its end (`TaskDelivery.cloudRuns`). Every field is a typed fact
 * the app read or chose; none is a verdict on the work.
 */
export type CloudRun = {
  runner: CloudVendor;
  /** The vendor's own id for the run, its session. */
  sessionId: string;
  /** The run's page at the vendor, for the timeline and the task card. */
  url: string;
  /** The project's routine the run was fired from, when the runner has one. */
  routineId?: string;
  /** The account whose sign-in started the run, so every later read uses it. */
  accountId: string;
  /** The branch the brief told the cloud agent to push its work to. */
  branch: string;
  /** The branch on GitHub the run started from. */
  base: string;
  /** A branch the app pushed for the run to start from; deleted once the work is home. */
  startBranch?: string;
  /** When the watch began, which bounds it and names its wake. */
  since: number;
  /** When the run is read next. */
  nextAt: number;
  /** What the newest read saw, and since when the reads have seen it. */
  state?: CloudRunState;
  stateSince?: number;
  /** When the app stopped reading the run, and how it ended; the record stays until cleanup. */
  endedAt?: number;
  outcome?: CloudRunOutcome;
};

/** The vendors' product names as the timeline and the posture say them. */
// i18n-exempt: the vendors' own product names, never translated
export const CLOUD_RUNNER_NAMES: Record<CloudVendor, string> = {
  claude: "Claude cloud",
  codex: "Codex Cloud",
};

/**
 * The first stable Codex release whose `codex exec --cloud` starts a Cloud
 * thread from a program (docs/cloud-runs.md, "Codex Cloud's runner"). The
 * 0.176.0 alphas have it; the 0.174 line has only the legacy `codex cloud`,
 * which sees none of the new environments.
 */
export const CODEX_CLOUD_FLOOR = "0.176.0";
