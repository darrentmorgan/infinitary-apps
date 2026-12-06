import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { type CloudRun, type CloudVendor, CODEX_CLOUD_FLOOR } from "@shared/cloudRuns";
import { runClaude } from "../claude/claudeCli";
import { claudeLoginOrganization } from "../claude/claudeQuota";
import { checkCodexCloud } from "../codex/codexCli";
import { hostEnv } from "../hostEnv";
import type { CloudRunner } from "../orchestrator/cloudRuns";
import type { AccountVault } from "../pi/accountVault";
import type { ManagedAuth } from "../quota/auth";
import { claudeStoreDirOf } from "../quota/homeQuota";
import { createQuotaHttp, type QuotaHttp } from "../quota/http";
import type { TaskService } from "../tasks/taskService";
import { git } from "../workspace/git";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { ClaudeCloudApi } from "./claudeCloudApi";
import { ClaudeRunner, githubSlugOf, pushedGithubRepository } from "./claudeRunner";
import type { CloudRunReading } from "./cloudWatch";
import { CodexRunner } from "./codexRunner";

/** A follow-up is one short exchange with the client; a silent one ends here. */
const FOLLOW_UP_TIMEOUT_MS = 120_000;

/**
 * `codex exec` after the options every cloud command carries: the account's
 * sign-in stays in the file in its own Codex home, as the app-server's does,
 * and a command run from a scratch folder needs no git repository around it.
 */
export function codexCloudArgs(args: readonly string[]): string[] {
  const [exec, ...rest] = args;
  return [
    ...(exec ? [exec] : []),
    "--skip-git-repo-check",
    "-c",
    'cli_auth_credentials_store="file"',
    ...rest,
  ];
}

/** The account's own Codex home, and no API key from the person's shell: the run bills the sign-in. */
export function codexCloudEnv(codexHome: string): NodeJS.ProcessEnv {
  const env = hostEnv({ CODEX_HOME: codexHome });
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  return env;
}

/**
 * The home's cloud runners (docs/cloud-runs.md): the `cloud_run` tool's
 * runner and the cloud watch's reader, each over the routed account's own Claude
 * or Codex sign-in.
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
  /** Whether the project of `taskId` may use `accountId` (the account's Use limits). */
  allows: (accountId: string, taskId: string) => boolean;
  /** The cut-off standing on an account, as the crew's delivery reads it. */
  cutOff: (accountId: string) => unknown;
  now: () => number;
  http?: QuotaHttp;
}): HomeCloud {
  const { vault } = options;
  /**
   * The account a run is paid from: the routed one when it can run the
   * service, else a signed-in account the project may use, preferring one with
   * no cut-off so a run starts where it can, and falling back to a cut-off one
   * so the host's refusal says when its allowance returns.
   */
  const accountFor = (
    taskId: string,
    signedIn: (accountId: string) => boolean,
    noAccount: string,
  ): { accountId: string } | { refusal: string } => {
    const own = options.accountOf(taskId);
    if (own && signedIn(own)) return { accountId: own };
    const candidates = vault.list().filter((account) => account.enabled && signedIn(account.id));
    const allowed = candidates.filter((account) => options.allows(account.id, taskId));
    const chosen = allowed.find((account) => !options.cutOff(account.id)) ?? allowed[0];
    if (chosen) return { accountId: chosen.id };
    return {
      refusal:
        candidates.length > 0
          ? // i18n-exempt: served to the crewmate as a tool refusal, stays English
            "this project may not use any account signed in here. The captain changes an account's Use limits under Settings, Intelligence, or signs in another; do the coding here meanwhile."
          : noAccount,
    };
  };
  const claude = new ClaudeCloudApi({
    http: options.http ?? createQuotaHttp(),
    credential: options.credential,
    organization: async (accountId) => {
      const configDir = claudeStoreDirOf(vault, accountId);
      return configDir ? claudeLoginOrganization(configDir, hostEnv()) : undefined;
    },
  });
  const claudeRunner = new ClaudeRunner({
    tasks: options.tasks,
    repoOf: (repoId) => options.repos.get(repoId),
    repositoryOf: async (taskId) => {
      const repoId = options.tasks.get(taskId)?.repoId;
      const repo = repoId ? options.repos.get(repoId) : undefined;
      return repo ? pushedGithubRepository(repo) : undefined;
    },
    claude,
    claudeAccountOf: (taskId) =>
      accountFor(
        taskId,
        (accountId) => claudeStoreDirOf(vault, accountId) !== undefined,
        // i18n-exempt: served to the crewmate as a tool refusal, stays English
        "no Claude account is signed in here. The captain signs in under Settings, Intelligence; do the coding here meanwhile.",
      ),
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
  const codexRunner = new CodexRunner({
    tasks: options.tasks,
    repoOf: (repoId) => options.repos.get(repoId),
    codexAccountOf: (taskId) =>
      accountFor(
        taskId,
        (accountId) => {
          const account = vault.get(accountId);
          return account?.providerId === "openai-codex" && account.enabled
            ? vault.codexSignedIn(accountId)
            : false;
        },
        // i18n-exempt: served to the crewmate as a tool refusal, stays English
        "no Codex account here is signed in. The captain adds one under Settings, Intelligence, on a Codex account's row (Use saved resets on their own signs Codex in); do the coding here meanwhile.",
      ),
    check: async () => {
      const check = await checkCodexCloud();
      if (check.state === "ready") return { ready: true };
      return {
        ready: false,
        refusal:
          check.state === "missing"
            ? // i18n-exempt: served to the crewmate as a tool refusal, stays English
              `Nothing was started: Codex Cloud runs through the Codex program, and this Mac has none. It passes once Codex ${CODEX_CLOUD_FLOOR} or later is installed; until then do the coding here.`
            : // i18n-exempt: served to the crewmate as a tool refusal, stays English
              `Nothing was started: Codex Cloud needs Codex ${CODEX_CLOUD_FLOOR} or later, the first stable release with codex exec --cloud, and this Mac has ${check.version}. It passes once Codex is updated; until then do the coding here.`,
      };
    },
    launch: (accountId, args, hooks) => {
      let child: ReturnType<typeof spawn> | undefined;
      let killed = false;
      void (async () => {
        const check = await checkCodexCloud();
        if (killed) return;
        if (check.state !== "ready") {
          // i18n-exempt: a developer-facing failure reason
          hooks.exit(1, "Error: the Codex program is not ready.");
          return;
        }
        let stderr = "";
        child = spawn(check.executable, codexCloudArgs(args), {
          cwd: tmpdir(),
          env: codexCloudEnv(vault.codexHome(accountId)),
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", hooks.line);
        child.stderr?.on("data", (chunk: Buffer) => {
          stderr = (stderr + String(chunk)).slice(-8000);
        });
        // i18n-exempt: a developer-facing failure reason
        child.on("error", (error) => hooks.exit(1, `Error: ${error.message}`));
        child.on("close", (code) => hooks.exit(code, stderr));
      })();
      return {
        kill: () => {
          killed = true;
          child?.kill("SIGTERM");
        },
      };
    },
    repositoryOf: async (taskId) => {
      const repoId = options.tasks.get(taskId)?.repoId;
      const repo = repoId ? options.repos.get(repoId) : undefined;
      if (!repo) return undefined;
      // A fork pushes to its own address, which is the repository the environment reads.
      const pushed = await git(repo.path, ["remote", "get-url", "--push", "origin"]).catch(
        () => undefined,
      );
      const url = pushed?.trim() || repo.origin;
      const slug = githubSlugOf(url);
      return slug && url ? { slug, url, dir: repo.path } : undefined;
    },
    remoteBranch: async (dir, url, branch) =>
      (
        await git(dir, ["ls-remote", "--heads", "--", url, `refs/heads/${branch}`], {
          timeoutMs: 30_000,
        })
      ).trim() !== "",
    now: options.now,
  });
  return new HomeCloud(options.tasks, { claude: claudeRunner, codex: codexRunner });
}

/**
 * The home's cloud runners behind one `cloud_run` tool and one watch: a start
 * goes to the runner its vendor names, and a read, follow-up or stop goes to
 * the runner that holds the named run.
 */
export class HomeCloud implements CloudRunner {
  readonly vendors: readonly CloudVendor[] = ["claude", "codex"];

  constructor(
    private readonly tasks: Pick<TaskService, "get">,
    private readonly runners: { claude: ClaudeRunner; codex: CodexRunner },
  ) {}

  unavailable(vendor: CloudVendor): Promise<string | undefined> {
    return vendor === "codex" ? this.runners.codex.unavailable() : Promise.resolve(undefined);
  }

  payingAccount(task: { id: string; accountId?: string }, vendor: CloudVendor): string | undefined {
    return this.runners[vendor].payingAccount(task);
  }

  start(
    task: { id: string },
    run: { vendor: CloudVendor; brief: string; base: string; branch: string },
  ): Promise<string> {
    return this.runners[run.vendor].start(task, run);
  }

  read(task: { id: string }, run: string): Promise<string> {
    return this.holder(task.id, run).read(task, run);
  }

  followUp(task: { id: string }, run: string, message: string): Promise<string> {
    return this.holder(task.id, run).followUp(task, run, message);
  }

  stop(task: { id: string }, run: string): Promise<string> {
    return this.holder(task.id, run).stop(task, run);
  }

  /** What the cloud watch reads: one run's state, by the runner that started it. */
  reading(taskId: string, run: CloudRun): Promise<CloudRunReading> {
    return run.runner === "codex"
      ? this.runners.codex.reading(taskId, run)
      : this.runners.claude.reading(run);
  }

  async stopAll(taskId: string): Promise<void> {
    await Promise.all([this.runners.claude.stopAll(taskId), this.runners.codex.stopAll(taskId)]);
  }

  /** The runner holding the run a name picks; an unknown name goes to Claude's, which says what it holds. */
  private holder(taskId: string, name: string): ClaudeRunner | CodexRunner {
    const run = this.tasks
      .get(taskId)
      ?.delivery?.cloudRuns?.find((kept) => kept.sessionId === name);
    return run?.runner === "codex" ? this.runners.codex : this.runners.claude;
  }
}
