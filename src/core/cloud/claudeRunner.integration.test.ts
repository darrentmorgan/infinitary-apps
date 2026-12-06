import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pushedGithubRepository } from "./claudeRunner";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * A fork's `origin` can fetch from the upstream and push to the fork; a cloud
 * run must clone the fork, where the app pushed the run's starting branch.
 */
describe("pushedGithubRepository", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function repoWith(origin: string, pushUrl?: string): string {
    const home = scratchDir("infinitary-cloud-push-home-");
    vi.stubEnv("HOME", home);
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(home, ".gitconfig"));
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    const path = scratchDir("infinitary-cloud-push-repo-");
    execFileSync("git", ["-C", path, "init", "-q", "-b", "main"]);
    execFileSync("git", ["-C", path, "remote", "add", "origin", origin]);
    if (pushUrl)
      execFileSync("git", ["-C", path, "remote", "set-url", "--push", "origin", pushUrl]);
    return path;
  }

  it("names the fork a project pushes to, not the upstream its origin fetches from", async () => {
    const path = repoWith(
      "https://github.com/infinitary-labs/infinitary-apps.git",
      "https://github.com/fork-owner/infinitary-apps.git",
    );
    expect(
      await pushedGithubRepository({
        path,
        origin: "https://github.com/infinitary-labs/infinitary-apps.git",
      }),
    ).toEqual({
      slug: "fork-owner/infinitary-apps",
      url: "https://github.com/fork-owner/infinitary-apps",
    });
  });

  it("names the origin when it has no push address of its own", async () => {
    const path = repoWith("git@github.com:o/apps.git");
    expect(await pushedGithubRepository({ path, origin: "git@github.com:o/apps.git" })).toEqual({
      slug: "o/apps",
      url: "https://github.com/o/apps",
    });
  });
});
