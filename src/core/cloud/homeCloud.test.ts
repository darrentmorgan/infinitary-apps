import { describe, expect, it, vi } from "vitest";
import type { AccountVault } from "../pi/accountVault";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { codexCloudArgs, codexCloudEnv, startHomeCloud } from "./homeCloud";

/**
 * The home's cloud runners: every Codex command keeps its sign-in in the account's own file, bills the
 * sign-in rather than a key from the person's shell, and only an account the
 * project may use pays for a run.
 */
describe("the options every Codex Cloud command carries", () => {
  it("keeps the sign-in in the Codex home's file and skips the repository check, after exec", () => {
    expect(codexCloudArgs(["exec", "--cloud", "resume", "--json", "t", "--", "More."])).toEqual([
      "exec",
      "--skip-git-repo-check",
      "-c",
      'cli_auth_credentials_store="file"',
      "--cloud",
      "resume",
      "--json",
      "t",
      "--",
      "More.",
    ]);
  });

  it("runs under the account's Codex home with no API key from the person's shell", () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-from-shell");
    vi.stubEnv("CODEX_API_KEY", "sk-from-shell");
    try {
      const env = codexCloudEnv("/accounts/codex-1");
      expect(env.CODEX_HOME).toBe("/accounts/codex-1");
      expect(env.OPENAI_API_KEY).toBeUndefined();
      expect(env.CODEX_API_KEY).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the account a cloud run is paid from", () => {
  function homeWith(options: { allowed: string[]; cutOff?: string[]; own?: string }) {
    const accounts = ["codex-a", "codex-b"].map((id) => ({
      id,
      providerId: "openai-codex",
      enabled: true,
    }));
    const vault = {
      list: () => accounts,
      get: (id: string) => accounts.find((account) => account.id === id),
      codexSignedIn: () => true,
      codexHome: (id: string) => `/accounts/${id}`,
    } as unknown as AccountVault;
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => 1 });
    seedTask(tasks, { id: "t1", title: "T", status: "running", repoId: "r1", worktreeDir: "/w" });
    const home = startHomeCloud({
      tasks,
      repos: { get: () => undefined },
      vault,
      credential: async () => undefined,
      accountOf: () => options.own,
      allows: (accountId) => options.allowed.includes(accountId),
      cutOff: (accountId) =>
        options.cutOff?.includes(accountId) ? { class: "no_headroom" } : undefined,
      now: () => 1,
    });
    return home;
  }

  it("keeps the routed account, and otherwise takes one the project may use that has no cut-off", () => {
    expect(
      homeWith({ allowed: ["codex-a"], own: "codex-a" }).payingAccount({ id: "t1" }, "codex"),
    ).toBe("codex-a");
    expect(
      homeWith({ allowed: ["codex-b"], cutOff: ["codex-a"], own: "claude-x" }).payingAccount(
        { id: "t1" },
        "codex",
      ),
    ).toBe("codex-b");
  });

  it("falls back to a cut-off account the project may use, so the refusal can say when its allowance returns", () => {
    expect(
      homeWith({ allowed: ["codex-a", "codex-b"], cutOff: ["codex-a", "codex-b"] }).payingAccount(
        { id: "t1" },
        "codex",
      ),
    ).toBe("codex-a");
  });

  it("pays from none when every account is barred from the project", () => {
    expect(homeWith({ allowed: [] }).payingAccount({ id: "t1" }, "codex")).toBeUndefined();
  });
});
