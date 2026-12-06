import { runClaude } from "../claude/claudeCli";
import { claudeLoginOrganization } from "../claude/claudeQuota";
import { hostEnv } from "../hostEnv";
import type { AccountVault } from "../pi/accountVault";
import type { ManagedAuth } from "../quota/auth";
import { claudeStoreDirOf } from "../quota/homeQuota";
import { createQuotaHttp, type QuotaHttp } from "../quota/http";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { ClaudeCloudApi } from "./claudeCloudApi";
import { ClaudeRunner, pushedGithubRepository } from "./claudeRunner";

/** A follow-up is one short exchange with the client; a silent one ends here. */
const FOLLOW_UP_TIMEOUT_MS = 120_000;

/**
 * The home's Claude cloud runner (docs/cloud-runs.md): the `cloud_run` tool's
 * runner and the cloud watch's reader, over the account's own Claude sign-in.
 * Home only: the home reads the run and holds the branches.
 */
export function startHomeCloud(options: {
  tasks: TaskService;
  repos: Pick<RepoRegistry, "get">;
  vault: AccountVault;
  /** The account's own sign-in, as the quota sensor reads it. */
  credential: (accountId: string) => Promise<ManagedAuth | undefined>;
  /** The account a started task's turns run on. */
  accountOf: (taskId: string) => string | undefined;
  now: () => number;
  http?: QuotaHttp;
}): ClaudeRunner {
  const { vault } = options;
  const claude = new ClaudeCloudApi({
    http: options.http ?? createQuotaHttp(),
    credential: options.credential,
    organization: async (accountId) => {
      const configDir = claudeStoreDirOf(vault, accountId);
      return configDir ? claudeLoginOrganization(configDir, hostEnv()) : undefined;
    },
  });
  return new ClaudeRunner({
    tasks: options.tasks,
    repoOf: (repoId) => options.repos.get(repoId),
    repositoryOf: async (taskId) => {
      const repoId = options.tasks.get(taskId)?.repoId;
      const repo = repoId ? options.repos.get(repoId) : undefined;
      return repo ? pushedGithubRepository(repo) : undefined;
    },
    claude,
    claudeAccountOf: (taskId) => {
      const own = options.accountOf(taskId);
      if (own && claudeStoreDirOf(vault, own)) return { accountId: own };
      const other = vault
        .list()
        .find((account) => account.enabled && claudeStoreDirOf(vault, account.id));
      return other
        ? { accountId: other.id }
        : // i18n-exempt: served to the crewmate as a tool refusal, stays English
          {
            refusal:
              "no Claude account is signed in here. The captain signs in under Settings, Subscriptions; do the coding here meanwhile.",
          };
    },
    followUp: async (accountId, sessionId, message) => {
      const configDir = claudeStoreDirOf(vault, accountId);
      if (!configDir) throw new Error("This account has no Claude sign-in here.");
      const result = await runClaude(["-p", "--cloud", sessionId, message], configDir, {
        timeoutMs: FOLLOW_UP_TIMEOUT_MS,
      });
      if (result.code !== 0)
        throw new Error(
          result.stderr.trim().slice(0, 500) || "The Claude client could not send it.",
        );
      return result.stdout.trim().slice(0, 2000);
    },
    now: options.now,
  });
}
