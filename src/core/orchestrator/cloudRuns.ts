import { type CloudVendor, cloudRunsAllow, cloudRunsOf } from "@shared/cloudRuns";
import { formatDurationShort } from "@shared/quotaSignals";
import type { RepoView } from "@shared/repos";
import type { CloudRunInput } from "../session/tools";

/** The services' names as a refusal says them. */
// i18n-exempt: served only to the crewmate's model, in English
const VENDOR_NAMES: Record<CloudVendor, string> = { claude: "Claude cloud", codex: "Codex Cloud" };

/** What the Cloud runs setting must read for each service to be allowed. */
const SETTING_THAT_ALLOWS: Record<CloudVendor, string> = {
  // i18n-exempt: served only to the crewmate's model, in English
  claude: "Claude cloud or Both",
  // i18n-exempt: served only to the crewmate's model, in English
  codex: "Codex Cloud or Both",
};

/**
 * A cloud service's runner, behind the host's refusals (docs/cloud-runs.md,
 * "The crewmate's tool"). The host checks the facts it holds before any run
 * starts; a runner only starts, reads, follows up and stops runs, and each
 * answers in the words the crewmate reads.
 */
export type CloudRunner = {
  /** The services this build can run: a start naming another is refused with this list. */
  vendors: readonly CloudVendor[];
  /**
   * Why this computer cannot start a run on `vendor` right now, in the words
   * the crewmate reads with what passes, or undefined when it can: the
   * installed client's version, read each time since the person may update it.
   */
  unavailable?(vendor: CloudVendor): Promise<string | undefined>;
  /** The account whose allowance a run on `vendor` spends for this task, when one is routed. */
  payingAccount(task: { id: string; accountId?: string }, vendor: CloudVendor): string | undefined;
  start(
    task: { id: string },
    run: { vendor: CloudVendor; brief: string; base: string; branch: string },
  ): Promise<string> | string;
  read(task: { id: string }, run: string): Promise<string> | string;
  followUp(task: { id: string }, run: string, message: string): Promise<string> | string;
  stop(task: { id: string }, run: string): Promise<string> | string;
};

/** The facts the host reads for a start, each from where its owner keeps it. */
export type CloudRunFacts = {
  /** The task's project, absent for a task in no project. */
  repoOf(
    taskId: string,
  ):
    | Pick<RepoView, "kind" | "name" | "cloudRuns" | "host" | "origin" | "codexEnvironment">
    | undefined;
  /** The service and account that hold the run a task's `run` names, when the task has it. */
  runOf?(taskId: string, run: string): { runner: CloudVendor; accountId: string } | undefined;
  /** The cut-off standing on an account (`AccountServeability.cutOff`). */
  cutOff?(accountId: string): { class: string; resetsAt?: number } | undefined;
  now(): number;
  runner?: CloudRunner;
};

/**
 * The crewmate's cloud_run: the host answers a start with the first fact
 * that refuses it, in the words the crewmate reads, each carrying what
 * passes (docs/principles.md, "A refusal carries what passes"). A read and a
 * stop of a run already started pass whatever the setting now says, so a
 * crewmate can always bring a run home or end it.
 */
export class CloudRuns {
  constructor(private readonly facts: CloudRunFacts) {}

  async call(task: { id: string; accountId?: string }, input: CloudRunInput): Promise<string> {
    const runner = this.facts.runner;
    if (input.action === "start" || input.action === "follow_up") {
      const refusal = await this.startRefusal(task, input, runner);
      if (refusal) return refusal;
    }
    if (!runner) return NO_RUNNER;
    if (input.action === "start") {
      return runner.start(task, {
        vendor: input.runner as CloudVendor,
        brief: input.brief?.trim() ?? "",
        base: input.base?.trim() ?? "",
        branch: input.branch?.trim() ?? "",
      });
    }
    const run = input.run?.trim();
    // i18n-exempt: served only to the crewmate's model, in English
    if (!run) return `Nothing was done. ${input.action} needs run, the run's name from its start.`;
    if (input.action === "read") return runner.read(task, run);
    if (input.action === "stop") return runner.stop(task, run);
    // i18n-exempt: served only to the crewmate's model, in English
    return runner.followUp(task, run, input.message?.trim() ?? "");
  }

  private async startRefusal(
    task: { id: string; accountId?: string },
    input: CloudRunInput,
    runner: CloudRunner | undefined,
  ): Promise<string | undefined> {
    // i18n-exempt: served only to the crewmate's model, in English
    if (input.action === "follow_up" && !input.message?.trim())
      // i18n-exempt: served only to the crewmate's model, in English
      return "Nothing was sent. follow_up needs message, the words for the run.";
    // A follow-up goes to the service that holds the named run, whatever runner it names.
    const named = input.action === "follow_up" ? input.run?.trim() : undefined;
    const held = named ? this.facts.runOf?.(task.id, named) : undefined;
    const vendor = held?.runner ?? input.runner;
    // i18n-exempt: served only to the crewmate's model, in English
    if (vendor !== "claude" && vendor !== "codex")
      // i18n-exempt: served only to the crewmate's model, in English
      return `Nothing was started. ${input.action} needs runner: claude or codex.`;
    const name = VENDOR_NAMES[vendor];
    const repo = this.facts.repoOf(task.id);
    const setting = cloudRunsOf(repo?.cloudRuns);
    if (!repo || repo.kind === "personal" || !cloudRunsAllow(setting, vendor))
      // i18n-exempt: served only to the crewmate's model, in English
      return `Nothing was started: this project does not allow ${name}. Its Cloud runs setting passes when it reads ${SETTING_THAT_ALLOWS[vendor]}; it reads ${SETTING_LABEL[setting]} now, and only the captain changes it, in Settings, Projects, or by telling the first mate. Do the coding here.`;
    if (runner && !runner.vendors.includes(vendor))
      // i18n-exempt: served only to the crewmate's model, in English
      return `Nothing was started: this app cannot run ${name} yet. It can run ${runner.vendors.map((v) => VENDOR_NAMES[v]).join(" and ")}. Use one of those or do the coding here.`;
    if (input.action === "start") {
      if (!input.brief?.trim() || !input.base?.trim() || !input.branch?.trim())
        // i18n-exempt: served only to the crewmate's model, in English
        return "Nothing was started. A start needs brief, base (a branch already pushed to GitHub) and branch (the result branch the run pushes).";
      if (repo.host?.kind !== "github")
        // i18n-exempt: served only to the crewmate's model, in English
        return `Nothing was started: ${name} reads its starting point from GitHub, and this project ${
          repo.host ? `lives on ${repo.host.name ?? repo.host.kind}` : "is kept on this Mac only"
        }. It passes for a project whose origin is on GitHub; here, do the coding on this Mac.`;
    }
    if (vendor === "codex" && input.action === "start" && !repo.codexEnvironment)
      // i18n-exempt: served only to the crewmate's model, in English
      return "Nothing was started: this project has no Codex Cloud environment saved, and Codex Cloud runs inside one. It passes once the captain makes the project's environment on chatgpt.com (Codex, Environments) and tells the first mate its id, which the first mate saves in the project's settings as codexEnvironment. Until then, do the coding here.";
    const unavailable = await runner?.unavailable?.(vendor);
    if (unavailable) return unavailable;
    const account = held?.accountId ?? runner?.payingAccount(task, vendor);
    const cutOff = account === undefined ? undefined : this.facts.cutOff?.(account);
    if (cutOff?.class === "no_headroom") {
      // i18n-exempt: served only to the crewmate's model, in English
      const when =
        cutOff.resetsAt !== undefined && cutOff.resetsAt > this.facts.now()
          ? `until it resets in ${formatDurationShort(cutOff.resetsAt - this.facts.now())}`
          : "until it resets";
      // i18n-exempt: served only to the crewmate's model, in English
      return `Nothing was started: the allowance behind ${name} is spent ${when}. It passes once the allowance is back; until then do the coding here.`;
    }
    return undefined;
  }
}

// i18n-exempt: served only to the crewmate's model, in English
const SETTING_LABEL = { off: "Off", claude: "Claude cloud", codex: "Codex Cloud", both: "Both" };

/** A start that passed every refusal in a build with no runner behind the tool. */
// i18n-exempt: served only to the crewmate's model, in English
export const NO_RUNNER =
  "Nothing was started: this build has no cloud runner yet, so the coding stays on this Mac.";
