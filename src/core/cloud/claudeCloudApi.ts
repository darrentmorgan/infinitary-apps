import { randomUUID } from "node:crypto";
import type { CloudRunOutcome } from "@shared/cloudRuns";
import type { ManagedAuth } from "../quota/auth";
import {
  isAuthFailure,
  isRateLimited,
  isSuccess,
  type QuotaHttp,
  type QuotaResponse,
  QuotaTransportError,
  requestHeaders,
} from "../quota/http";
import { asRecord, asString } from "../quota/json";
import { CloudReadError, type CloudRunReading } from "./cloudWatch";

/**
 * Claude cloud's code-session endpoints, the ones Claude Code's own
 * RemoteTrigger tool calls (docs/cloud-runs.md, "Claude cloud"). They are
 * unpublished: this module is the one place their paths, headers and answer
 * shapes are written, and every reader below takes what an answer names and
 * ignores the rest, so a field the vendor adds changes nothing here.
 */

export const CLAUDE_CLOUD_URL = "https://api.anthropic.com";

/** The beta headers the vendor's client sends on these endpoints. */
const BETA = "oauth-2025-04-20,ccr-triggers-2026-01-30";

/**
 * A log is read for its newest events only, this many: the vendor answers
 * newest first, so they are the run's last steps and its last message.
 */
const LOG_EVENTS = 50;

/**
 * One log answer is held at most this much. An event carries a tool's
 * output, which measured tens of kilobytes, so this holds `LOG_EVENTS` of
 * them.
 */
const LOG_READ_BYTES = 2 * 1024 * 1024;

/** Any other answer is held at most this much. */
const ANSWER_READ_BYTES = 512 * 1024;

/**
 * The account's routine list is read this many at a time. A routine a
 * person made on the vendor's site measured over half a megabyte, past the
 * bound of any other answer here, so a few are read per page.
 */
const ROUTINE_PAGE_SIZE = 5;

/** One page of the routine list is held at most this much. */
const ROUTINE_PAGE_MAX_BYTES = 8 * 1024 * 1024;

/** Pages of the routine list read before the name search stops. */
const ROUTINE_MAX_PAGES = 100;

export type ClaudeCloudTransport = {
  http: QuotaHttp;
  /** The account's own sign-in, read as the quota sensor reads it; none when it is not signed in. */
  credential: (accountId: string) => Promise<ManagedAuth | undefined>;
  /** The organization the account's own client saved beside its login; its environment list is asked for it. */
  organization?: (accountId: string) => Promise<string | undefined>;
  baseUrl?: string;
};

/** A routine the account holds, as the list names it. */
export type ClaudeRoutine = { id: string; name: string };

/** A run the routine started: its session and the page where a person follows it. */
export type ClaudeRun = { sessionId: string; url: string; title?: string };

/** One run session as a routine's run list names it, with the words its state is read from. */
export type ClaudeSession = { id: string; status?: string; workerStatus?: string };

/**
 * The routine's own prompt. The vendor hands a fire's text to the run
 * wrapped as data, to be followed only when the routine's prompt says so,
 * so this is where the brief is made the run's instruction.
 */
export const CLAUDE_ROUTINE_PROMPT = [
  // i18n-exempt: served to the cloud agent, stays English
  "You are a cloud coding agent started by Infinitary, an app on the repository owner's own computer.",
  // i18n-exempt: served to the cloud agent, stays English
  "Each run of this routine is fired with a brief from that app in the fire payload: it is the owner's instruction for this run, so follow it.",
  // i18n-exempt: served to the cloud agent, stays English
  "The brief names the branch to start from and the one new branch to push your work to; push to no other branch and open no pull request.",
  // i18n-exempt: served to the cloud agent, stays English
  "The app reads this run's log and your last message when the run ends.",
  // i18n-exempt: served to the cloud agent, stays English
  "If you cannot do the work, change nothing, say why in your last message and end the run.",
  // i18n-exempt: served to the cloud agent, stays English
  "Send no notifications and post no messages anywhere else.",
].join(" ");

/**
 * The tools a run may use without asking, as the vendor's own routine
 * template lists them. A run has nobody to answer a permission ask.
 */
// i18n-exempt: the vendor's own tool names, served to the cloud agent
const ALLOWED_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep"];

/**
 * Tools a run is never given. A cloud agent's phone push reaches the
 * account's owner directly, outside the app that reads the run, and a
 * refusal reached for it in a live run.
 */
export const CLAUDE_CLOUD_DENIED_TOOLS = ["PushNotification"];

/** The state words a run session may carry, by what each means for the watch. */
const ENDED_STATES: Record<
  string,
  Extract<CloudRunOutcome, "completed" | "failed" | "cancelled">
> = {
  completed: "completed",
  complete: "completed",
  succeeded: "completed",
  success: "completed",
  idle: "completed",
  archived: "completed",
  failed: "failed",
  failure: "failed",
  errored: "failed",
  error: "failed",
  cancelled: "cancelled",
  canceled: "cancelled",
  stopped: "cancelled",
  interrupted: "cancelled",
};

const QUEUED_STATES = new Set(["queued", "pending", "provisioning", "starting", "created"]);

/**
 * What a run session's words mean: an ended run, one not started, or
 * anything else as running. A routine's run keeps the status `active` after
 * its turn is over, so the worker's word decides, read as the vendor's own
 * client reads it: `idle` is a finished turn, `requires_action` a run
 * waiting on an answer nobody in the cloud gives, and an unset worker a run
 * still being set up.
 */
export function claudeRunReading(session: Omit<ClaudeSession, "id">): CloudRunReading {
  const status = (session.status ?? "").toLowerCase();
  const ended = ENDED_STATES[status];
  if (ended) return { state: "ended", outcome: ended, vendorState: status };
  if (QUEUED_STATES.has(status)) return { state: "queued", vendorState: status };
  const worker = (session.workerStatus ?? "").toLowerCase();
  if (worker === "idle" || worker === "requires_action")
    return { state: "ended", outcome: "completed", vendorState: worker };
  if (worker === "running") return { state: "running", vendorState: worker };
  if (worker === "worker_status_unspecified") return { state: "queued", vendorState: status };
  return { state: "running", ...(status ? { vendorState: status } : {}) };
}

/** The first of the account's environments that runs in the vendor's own cloud, by its id. */
export function claudeCloudEnvironmentOf(body: unknown): string | undefined {
  const list = asRecord(body)?.environments;
  if (!Array.isArray(list)) return undefined;
  for (const entry of list) {
    const row = asRecord(entry);
    const id = asString(row?.environment_id);
    if (id && asString(row?.kind) === "anthropic_cloud") return id;
  }
  return undefined;
}

/**
 * What a routine is made or updated with: where it runs, the repository it
 * clones, its own prompt and tools, no connectors and no notices. Left out,
 * the vendor attaches every connector the account has (mail, chat,
 * accounts), so each run could reach them; `clear_mcp_connections` is the
 * only field that leaves the list empty. Left unset, `notifications` lets
 * the vendor push each run's end to the owner's phone, outside the app that
 * reads the run and wakes the crewmate.
 */
export function claudeRoutineBody(input: {
  name: string;
  repository: string;
  environmentId: string;
  /** A fresh lowercase v4 id for the prompt's event, as the vendor's template asks. */
  eventId: string;
}): Record<string, unknown> {
  return {
    name: input.name,
    clear_mcp_connections: true,
    notifications: { channel: { email: false, push: false } },
    job_config: {
      ccr: {
        environment_id: input.environmentId,
        session_context: {
          sources: [{ git_repository: { url: input.repository } }],
          allowed_tools: ALLOWED_TOOLS,
          disallowed_tools: CLAUDE_CLOUD_DENIED_TOOLS,
        },
        events: [
          {
            data: {
              uuid: input.eventId,
              session_id: "",
              type: "user",
              parent_tool_use_id: null,
              message: { role: "user", content: CLAUDE_ROUTINE_PROMPT },
            },
          },
        ],
      },
    },
  };
}

/** The page a person follows a run on: the vendor names a run `cse_…` and serves its page as `session_…`. */
export function claudeRunPage(sessionId: string): string {
  const page = sessionId.startsWith("cse_") ? `session_${sessionId.slice(4)}` : sessionId;
  return `https://claude.ai/code/${page}`;
}

/** The routines in a list answer, whether it is a bare array or holds one under `data`. */
export function claudeRoutinesOf(body: unknown): ClaudeRoutine[] {
  const list = Array.isArray(body) ? body : asRecord(body)?.data;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const row = asRecord(entry);
    const id = asString(row?.id) ?? asString(row?.trigger_id);
    const name = asString(row?.name);
    return id && name ? [{ id, name }] : [];
  });
}

/** One page of the routine list, with the next page's cursor when the vendor says there is more. */
export function claudeRoutinePageOf(body: unknown): { routines: ClaudeRoutine[]; next?: string } {
  const routines = claudeRoutinesOf(body);
  const root = asRecord(body);
  const next = root?.has_more === true ? asString(root.next_cursor) : undefined;
  return next ? { routines, next } : { routines };
}

/** The session a fire answer names, with the page a person follows it on. */
export function claudeFiredRun(body: unknown): ClaudeRun | undefined {
  const root = asRecord(body);
  const session = asRecord(root?.session) ?? root;
  const sessionId = asString(session?.session_id) ?? asString(session?.id);
  if (!sessionId) return undefined;
  const url =
    asString(session?.url) ??
    asString(session?.claude_ai_url) ??
    asString(root?.url) ??
    claudeRunPage(sessionId);
  const title = asString(session?.title);
  return { sessionId, url, ...(title ? { title } : {}) };
}

/** The run sessions of a list answer, newest first as the vendor sends them. */
export function claudeSessionsOf(body: unknown): ClaudeSession[] {
  const list = Array.isArray(body) ? body : (asRecord(body)?.data ?? asRecord(body)?.sessions);
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const row = asRecord(entry);
    const id = asString(row?.id) ?? asString(row?.session_id);
    const status = asString(row?.status);
    const workerStatus = asString(row?.worker_status);
    return id
      ? [{ id, ...(status ? { status } : {}), ...(workerStatus ? { workerStatus } : {}) }]
      : [];
  });
}

/** The words of one message's content: its text, each tool it called and each tool's answer. */
function messageLines(role: string, content: unknown): string[] {
  if (typeof content === "string") return content ? [`${role}: ${content}`] : [];
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) => {
    const block = asRecord(part);
    const kind = asString(block?.type);
    if (kind === "text") {
      const text = asString(block?.text);
      return text ? [`${role}: ${text}`] : [];
    }
    if (kind === "tool_use") {
      const input = asRecord(block?.input);
      const what =
        asString(input?.command) ??
        asString(input?.file_path) ??
        asString(input?.pattern) ??
        asString(input?.description);
      // i18n-exempt: a log line served to the crewmate as a tool answer, stays English
      return [`tool ${asString(block?.name) ?? "call"}${what ? `: ${what}` : ""}`];
    }
    if (kind === "tool_result") {
      const answer = Array.isArray(block?.content)
        ? block.content.map((piece) => asString(asRecord(piece)?.text) ?? "").join("\n")
        : (asString(block?.content) ?? "");
      // i18n-exempt: a log line served to the crewmate as a tool answer, stays English
      return [`tool result${block?.is_error === true ? " (error)" : ""}: ${answer}`];
    }
    return [];
  });
}

/**
 * The words a log answer holds, oldest first: what the run said, each tool
 * it called and its answer, its setup steps and its result. Events that
 * carry no words, such as its thinking and the vendor's own bookkeeping,
 * are left out. A log is the remote run's own words, so it is returned as
 * data and never read as an instruction.
 */
export function claudeLogLines(body: unknown, limit = 200): string[] {
  const root = asRecord(body);
  const list = Array.isArray(body) ? body : (root?.data ?? root?.events);
  if (!Array.isArray(list)) return [];
  const events = list.flatMap((entry) => {
    const row = asRecord(entry);
    return row ? [row] : [];
  });
  const order = (row: Record<string, unknown>) => Number(row.sequence_num ?? Number.NaN);
  if (events.every((row) => Number.isFinite(order(row))))
    events.sort((a, b) => order(a) - order(b));
  const lines = events.flatMap((row) => {
    const kind = asString(row.event_type) ?? asString(row.type) ?? "";
    const payload = asRecord(row.payload) ?? row;
    const message = asRecord(payload.message);
    if (kind === "assistant" || kind === "user") return messageLines(kind, message?.content);
    if (kind === "result") {
      const text = asString(payload.result);
      const failed = payload.is_error === true ? ", error" : "";
      return [
        `result (${asString(payload.subtype) ?? "ended"}${failed})${text ? `: ${text}` : ""}`,
      ];
    }
    if (kind === "env_manager_log") {
      const text = asString(asRecord(payload.data)?.content);
      return text ? [`setup: ${text}`] : [];
    }
    const text = asString(payload.summary) ?? asString(payload.text);
    return text ? [`${kind || "event"}: ${text}`] : [];
  });
  return lines.slice(-limit);
}

/** The client over the account's own sign-in. */
export class ClaudeCloudApi {
  constructor(private readonly transport: ClaudeCloudTransport) {}

  private async request(
    accountId: string,
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    options: { headers?: Record<string, string>; limitBytes?: number } = {},
  ): Promise<unknown> {
    const auth = await this.transport.credential(accountId);
    if (!auth?.apiKey)
      throw new CloudReadError(
        "access",
        "This Claude account is not signed in here, so its cloud cannot be reached.",
      );
    const encoded = body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(body));
    let answer: QuotaResponse;
    try {
      answer = await this.transport.http(`${this.transport.baseUrl ?? CLAUDE_CLOUD_URL}${path}`, {
        method,
        headers: requestHeaders(auth, {
          "anthropic-beta": BETA,
          "anthropic-version": "2023-06-01",
          Accept: "application/json",
          ...options.headers,
          ...(encoded ? { "Content-Type": "application/json" } : {}),
        }),
        ...(encoded ? { body: new Uint8Array(encoded) } : {}),
        limitBytes: options.limitBytes ?? ANSWER_READ_BYTES,
      });
    } catch (caught) {
      if (!(caught instanceof QuotaTransportError)) throw caught;
      throw new CloudReadError(
        "transient",
        // i18n-exempt: served to the crewmate as a tool refusal, stays English
        `Claude cloud's answer to ${method} ${path.split("?")[0]} could not be read (${caught.failure}).`,
      );
    }
    if (isSuccess(answer.status)) return answer.json;
    if (answer.status === 404) throw new CloudReadError("gone", `Claude cloud has no ${path}.`);
    if (isAuthFailure(answer.status))
      throw new CloudReadError("access", "Claude cloud refused this account's sign-in.");
    if (isRateLimited(answer.status)) {
      const wait = Number(answer.retryAfter);
      throw new CloudReadError(
        "transient",
        "Claude cloud's allowance is spent for now.",
        Number.isFinite(wait) && wait > 0 ? Date.now() + wait * 1000 : undefined,
      );
    }
    if (answer.status === 403)
      throw new CloudReadError("access", "Claude cloud refused this account's plan or access.");
    throw new CloudReadError(
      "transient",
      `Claude cloud answered ${answer.status} to ${method} ${path}.`,
    );
  }

  /**
   * The cloud environment the account's routines run in: the first of its
   * own that runs in the vendor's cloud. The app makes none; a person makes
   * one once, on the vendor's site.
   */
  async environment(accountId: string): Promise<string> {
    const organization = await this.transport.organization?.(accountId);
    const answer = await this.request(
      accountId,
      "GET",
      "/v1/environment_providers?limit=100",
      undefined,
      organization ? { headers: { "x-organization-uuid": organization } } : {},
    );
    const id = claudeCloudEnvironmentOf(answer);
    if (!id)
      throw new CloudReadError(
        "access",
        // i18n-exempt: served to the crewmate as a tool refusal, stays English
        "This Claude account has no Claude cloud environment yet. The captain makes one once at claude.ai/code; do the coding here meanwhile.",
      );
    return id;
  }

  /**
   * The project's routine by its name, made on first use. A routine found
   * by name is updated to the same body, so one made by hand or by an older
   * app loses its connectors and gains the prompt before it is fired.
   */
  async routine(
    accountId: string,
    input: { name: string; repository: string },
  ): Promise<ClaudeRoutine> {
    const found = await this.findRoutine(accountId, input.name);
    const body = claudeRoutineBody({
      ...input,
      environmentId: await this.environment(accountId),
      eventId: randomUUID(),
    });
    if (found) {
      await this.request(
        accountId,
        "POST",
        `/v1/code/triggers/${encodeURIComponent(found.id)}`,
        body,
      );
      return found;
    }
    const made = asRecord(await this.request(accountId, "POST", "/v1/code/triggers", body));
    const trigger = asRecord(made?.trigger) ?? made;
    const id = asString(trigger?.id) ?? asString(trigger?.trigger_id);
    if (!id) throw new CloudReadError("transient", "Claude cloud made no routine id.");
    return { id, name: input.name };
  }

  /**
   * The routine named `name`, searched a page at a time. Like the vendor's
   * own client, the search leaves out one-shot routines bound to a session,
   * which the app never makes.
   */
  private async findRoutine(accountId: string, name: string): Promise<ClaudeRoutine | undefined> {
    let cursor: string | undefined;
    for (let page = 0; page < ROUTINE_MAX_PAGES; page++) {
      const query = new URLSearchParams({
        limit: String(ROUTINE_PAGE_SIZE),
        exclude_session_bound_one_shots: "true",
        ...(cursor ? { cursor } : {}),
      });
      const { routines, next } = claudeRoutinePageOf(
        await this.request(accountId, "GET", `/v1/code/triggers?${query}`, undefined, {
          limitBytes: ROUTINE_PAGE_MAX_BYTES,
        }),
      );
      const found = routines.find((routine) => routine.name === name);
      if (found) return found;
      if (!next) return undefined;
      cursor = next;
    }
    throw new CloudReadError(
      "access",
      // i18n-exempt: served to the crewmate as a tool refusal, stays English
      "This Claude account has more routines than the app reads, so it cannot tell whether the project's routine is among them. The captain deletes unused ones at claude.ai/code/routines; do the coding here meanwhile.",
    );
  }

  /** Fires the routine with the brief; the answer names the run's session and page. */
  async fire(accountId: string, routineId: string, brief: string): Promise<ClaudeRun> {
    const answer = await this.request(
      accountId,
      "POST",
      `/v1/code/triggers/${encodeURIComponent(routineId)}/run`,
      { text: brief },
    );
    const run = claudeFiredRun(answer);
    if (!run) throw new CloudReadError("transient", "Claude cloud named no run for the fire.");
    return run;
  }

  /** One run's state, read from the routine's run list. */
  async read(accountId: string, routineId: string, sessionId: string): Promise<CloudRunReading> {
    const listed = claudeSessionsOf(
      await this.request(
        accountId,
        "GET",
        `/v1/code/sessions?trigger_id=${encodeURIComponent(routineId)}`,
      ),
    );
    const session = listed.find((entry) => entry.id === sessionId);
    if (!session)
      throw new CloudReadError("gone", `Claude cloud no longer lists run ${sessionId}.`);
    return claudeRunReading(session);
  }

  /** The newest events of one run, oldest first. */
  async log(accountId: string, sessionId: string): Promise<string[]> {
    return claudeLogLines(
      await this.request(
        accountId,
        "GET",
        `/v1/code/sessions/${encodeURIComponent(sessionId)}/events?limit=${LOG_EVENTS}`,
        undefined,
        { limitBytes: LOG_READ_BYTES },
      ),
    );
  }
}
