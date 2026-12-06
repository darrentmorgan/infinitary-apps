import { execFile } from "node:child_process";
import { delimiter } from "node:path";
import { CODEX_CLOUD_FLOOR } from "@shared/cloudRuns";
import { settingFrom } from "@shared/envSettings";
import { CODEX_SAVED_RESET_FLOOR } from "@shared/savedResets";
import { compareVersions } from "../claude/claudeCli";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { installerDirs, isExecutable, lookupThroughLoginShell, programFiles } from "../userBin";

/**
 * The Codex CLI the person installed (docs/codex-client.md). Infinitary
 * ships none: Codex is a large program the person keeps up to date
 * themselves, as the Claude client is (docs/claude-client.md). It is looked
 * for at `INFINITARY_CODEX_CLI` when it is set, else on the host search
 * path, then in the installers' usual folders, then through the login
 * shell, and its `--version` is read each time, since the person may
 * update it between two uses.
 */

/** A `--version` that does not answer in this long is a Codex that cannot be used now. */
const VERSION_TIMEOUT_MS = 10_000;

export type CodexCliCheck =
  | { state: "ready"; executable: string; version: string }
  | { state: "missing" }
  | { state: "old"; executable: string; version: string };

/** How the check finds and reads the program; a test hands in its own. */
export type CodexCliReach = {
  env?: NodeJS.ProcessEnv;
  platform?: string;
  readVersion?: (executable: string) => Promise<string | undefined>;
  lookup?: (env: NodeJS.ProcessEnv) => Promise<string | undefined>;
};

/** The first x.y.z in Codex's `--version` line (`codex-cli 0.155.1`). */
export function parseCodexVersion(text: string): string | undefined {
  const match = text.match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? `${match[1]}.${match[2]}.${match[3]}` : undefined;
}

const readCodexVersion = (executable: string, env: NodeJS.ProcessEnv) =>
  new Promise<string | undefined>((resolve) => {
    execFile(
      executable,
      ["--version"],
      { timeout: VERSION_TIMEOUT_MS, env, windowsHide: true },
      (error, stdout) => resolve(error ? undefined : parseCodexVersion(String(stdout))),
    );
  });

/** Where `codex` is, without asking the login shell; undefined when nowhere. */
export function findCodex(env: NodeJS.ProcessEnv, platform: string): string | undefined {
  const dirs = [...(env.PATH ?? "").split(delimiter).filter(Boolean), ...installerDirs(env)];
  for (const dir of dirs)
    for (const file of programFiles(dir, "codex", env, platform))
      if (isExecutable(file)) return file;
  return undefined;
}

/**
 * Finds this computer's Codex and reads its version. An explicit
 * INFINITARY_CODEX_CLI wins outright, and a missing one is no Codex, never
 * a fallback: a test points it at a stand-in, so the person's real Codex is
 * never started by one.
 */
async function locateCodex(
  reach: CodexCliReach,
): Promise<
  { executable: string; version: string | undefined; env: NodeJS.ProcessEnv } | undefined
> {
  const env = reach.env ?? hostEnv();
  const platform = reach.platform ?? hostPlatform();
  const override = settingFrom(env, "CODEX_CLI")?.trim();
  const executable = override
    ? isExecutable(override)
      ? override
      : undefined
    : (findCodex(env, platform) ??
      (await (reach.lookup ?? ((shellEnv) => lookupThroughLoginShell("codex", shellEnv)))(env)));
  if (!executable) return undefined;
  const read = reach.readVersion ?? ((path) => readCodexVersion(path, env));
  return { executable, version: await read(executable), env };
}

/**
 * Whether this computer's Codex can use a saved reset: found and at least
 * `CODEX_SAVED_RESET_FLOOR`. A version it cannot read is treated as old,
 * so the words say to update rather than to install.
 */
export async function checkCodexCli(reach: CodexCliReach = {}): Promise<CodexCliCheck> {
  const found = await locateCodex(reach);
  if (!found) return { state: "missing" };
  const { executable, version } = found;
  if (!version || compareVersions(version, CODEX_SAVED_RESET_FLOOR) < 0)
    return { state: "old", executable, version: version ?? "unknown" };
  return { state: "ready", executable, version };
}

/**
 * Whether this computer's Codex can start a Cloud thread: found and at the
 * first stable release that has `codex exec --cloud` (`CODEX_CLOUD_FLOOR`).
 * An alpha of that release does not count, since the person never installs
 * one by accident; a development run names it in INFINITARY_CODEX_CLOUD_ALPHA.
 */
export async function checkCodexCloud(reach: CodexCliReach = {}): Promise<CodexCliCheck> {
  const found = await locateCodex({
    ...reach,
    readVersion:
      reach.readVersion ?? ((path) => readCodexVersionLine(path, reach.env ?? hostEnv())),
  });
  if (!found) return { state: "missing" };
  const { executable, version, env } = found;
  const parsed = version ? parseCodexCloudVersion(version) : undefined;
  if (!parsed) return { state: "old", executable, version: version ?? "unknown" };
  const alphaAllowed = settingFrom(env, "CODEX_CLOUD_ALPHA") === "1";
  const reaches =
    compareVersions(parsed.version, CODEX_CLOUD_FLOOR) > 0 ||
    (compareVersions(parsed.version, CODEX_CLOUD_FLOOR) === 0 &&
      (!parsed.prerelease || alphaAllowed));
  return reaches
    ? { state: "ready", executable, version: version as string }
    : { state: "old", executable, version: version as string };
}

/** The first x.y.z of a `--version` line with its prerelease suffix, and the suffix's presence. */
export function parseCodexCloudVersion(
  text: string,
): { version: string; prerelease: boolean } | undefined {
  const match = text.match(/(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?/);
  return match?.[1] ? { version: match[1], prerelease: match[2] !== undefined } : undefined;
}

/** The version as Codex prints it, prerelease suffix included (`0.176.0-alpha.25`). */
const readCodexVersionLine = (executable: string, env: NodeJS.ProcessEnv) =>
  new Promise<string | undefined>((resolve) => {
    execFile(
      executable,
      ["--version"],
      { timeout: VERSION_TIMEOUT_MS, env, windowsHide: true },
      (error, stdout) =>
        resolve(error ? undefined : String(stdout).match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/)?.[0]),
    );
  });
