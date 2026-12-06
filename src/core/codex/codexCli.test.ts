import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CODEX_CLOUD_FLOOR } from "@shared/cloudRuns";
import { CODEX_SAVED_RESET_FLOOR } from "@shared/savedResets";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  checkCodexCli,
  checkCodexCloud,
  parseCodexCloudVersion,
  parseCodexVersion,
} from "./codexCli";

/**
 * The Codex CLI the person installed (INF-5478's plan, piece 1:
 * docs/codex-client.md): found on the search path first, and refused below
 * the oldest version that names each saved reset, as an update rather than
 * an install.
 */

function onPath() {
  const dir = scratchDir("infinitary-codex-cli-");
  const file = join(dir, "codex");
  writeFileSync(file, "#!/bin/sh\necho codex-cli 0.155.1\n");
  chmodSync(file, 0o755);
  return { file, env: { PATH: dir, HOME: dir } };
}

describe("the Codex CLI check", () => {
  it("reads the version Codex prints", () => {
    expect(parseCodexVersion("codex-cli 0.155.1\n")).toBe("0.155.1");
    expect(parseCodexVersion("codex-cli")).toBeUndefined();
  });

  it("finds the Codex on the search path, ready from the floor up and old below it or unreadable", async () => {
    const { file, env } = onPath();
    const check = (version: string | undefined) =>
      checkCodexCli({
        env,
        platform: "darwin",
        readVersion: async () => version,
        lookup: async () => undefined,
      });
    await expect(check(CODEX_SAVED_RESET_FLOOR)).resolves.toEqual({
      state: "ready",
      executable: file,
      version: CODEX_SAVED_RESET_FLOOR,
    });
    await expect(check("0.142.0")).resolves.toEqual({
      state: "old",
      executable: file,
      version: "0.142.0",
    });
    await expect(check(undefined)).resolves.toEqual({
      state: "old",
      executable: file,
      version: "unknown",
    });
  });

  it("takes INFINITARY_CODEX_CLI outright, and a missing one is no Codex rather than the one on the path", async () => {
    const { file, env } = onPath();
    const reach = {
      platform: "darwin",
      readVersion: async () => "0.155.1",
      lookup: async () => file,
    };
    await expect(
      checkCodexCli({ ...reach, env: { ...env, INFINITARY_CODEX_CLI: join(env.HOME, "nothing") } }),
    ).resolves.toEqual({ state: "missing" });
    await expect(
      checkCodexCli({ ...reach, env: { PATH: "", INFINITARY_CODEX_CLI: file } }),
    ).resolves.toMatchObject({ state: "ready", executable: file });
  });
});

/**
 * Codex Cloud's runner is offered only from the first stable release that has
 * `codex exec --cloud` (the task's own words: "offered only when the installed
 * Codex reaches the first stable release that has exec --cloud"). The lines
 * are what the real clients print: 0.174.0 is this Mac's installed Codex,
 * the alpha the scratch install.
 */
describe("the Codex Cloud floor", () => {
  const standIn = (line: string) => {
    const dir = scratchDir("infinitary-codex-cloud-");
    const file = join(dir, "codex");
    writeFileSync(file, `#!/bin/sh\necho '${line}'\n`);
    chmodSync(file, 0o755);
    return { file, env: { PATH: dir, HOME: dir } as NodeJS.ProcessEnv };
  };
  const check = (line: string, extra: NodeJS.ProcessEnv = {}) => {
    const { file, env } = standIn(line);
    return checkCodexCloud({
      env: { ...env, ...extra },
      platform: "darwin",
      lookup: async () => undefined,
    }).then((got) => ({ got, file }));
  };

  it("refuses the 0.174 line, which has only the legacy cloud command", async () => {
    const { got, file } = await check("codex-cli 0.174.0");
    expect(got).toEqual({ state: "old", executable: file, version: "0.174.0" });
  });

  it("offers the first stable release and later ones", async () => {
    expect((await check(`codex-cli ${CODEX_CLOUD_FLOOR}`)).got.state).toBe("ready");
    expect((await check("codex-cli 0.177.2")).got.state).toBe("ready");
    expect((await check("codex-cli 0.200.0")).got.state).toBe("ready");
  });

  it("does not offer an alpha of the release unless a development run names it", async () => {
    const line = "codex-cli 0.176.0-alpha.25";
    expect((await check(line)).got.state).toBe("old");
    const { got, file } = await check(line, { INFINITARY_CODEX_CLOUD_ALPHA: "1" });
    expect(got).toEqual({ state: "ready", executable: file, version: "0.176.0-alpha.25" });
  });

  it("reads a version it cannot parse as old", async () => {
    expect((await check("codex-cli")).got.state).toBe("old");
  });

  it("keeps a prerelease suffix when it reads a version line", () => {
    expect(parseCodexCloudVersion("codex-cli 0.176.0-alpha.25\n")).toEqual({
      version: "0.176.0",
      prerelease: true,
    });
    expect(parseCodexCloudVersion("codex-cli 0.176.0")).toEqual({
      version: "0.176.0",
      prerelease: false,
    });
  });
});
