import type { CloudRunOutcome, CloudRunState } from "@shared/cloudRuns";
import type { ManagedAuth } from "../quota/auth";
import {
  isAuthFailure,
  isRateLimited,
  isSuccess,
  type QuotaHttp,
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

/** A log is read for its newest events only; this much of one answer is kept. */
const LOG_READ_BYTES = 512 * 1024;

export type ClaudeCloudTransport = {
  http: QuotaHttp;
  /** The account's own sign-in, read as the quota sensor reads it; none when it is not signed in. */
  credential: (accountId: string) => Promise<ManagedAuth | undefined>;
  baseUrl?: string;
};

/** A routine the account holds, as the list names it. */
export type ClaudeRoutine = { id: string; name: string };

/** A run the routine started: its session and the page where a person follows it. */
export type ClaudeRun = { sessionId: string; url: string; title?: string };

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

/** What a run session's state word means: an ended run, one not started, or anything else as running. */
export function claudeRunReading(session: unknown): CloudRunReading {
  const status = (asString(asRecord(session)?.status) ?? "").toLowerCase();
  const ended = ENDED_STATES[status];
  if (ended) return { state: "ended", outcome: ended, vendorState: status };
  const state: CloudRunState = QUEUED_STATES.has(status) ? "queued" : "running";
  return { state, ...(status ? { vendorState: status } : {}) };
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
    `https://claude.ai/code/${sessionId}`;
  const title = asString(session?.title);
  return { sessionId, url, ...(title ? { title } : {}) };
}

/** The run sessions of a list answer, newest first as the vendor sends them. */
export function claudeSessionsOf(body: unknown): { id: string; status?: string }[] {
  const list = Array.isArray(body) ? body : (asRecord(body)?.data ?? asRecord(body)?.sessions);
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const row = asRecord(entry);
    const id = asString(row?.id) ?? asString(row?.session_id);
    const status = asString(row?.status);
    return id ? [{ id, ...(status ? { status } : {}) }] : [];
  });
}

/**
 * The words a log answer holds, oldest first, one line per event: the kind
 * and its text where it has one. A log is the remote run's own words, so it
 * is returned as data and never read as an instruction.
 */
export function claudeLogLines(body: unknown, limit = 200): string[] {
  const root = asRecord(body);
  const events = Array.isArray(body) ? body : (root?.data ?? root?.events);
  if (!Array.isArray(events)) return [];
  const lines = events.flatMap((event) => {
    const row = asRecord(event);
    if (!row) return [];
    const kind = asString(row.type) ?? asString(row.kind) ?? "event";
    const message = asRecord(row.message);
    const text =
      asString(row.text) ??
      asString(row.summary) ??
      asString(message?.content) ??
      asString(row.content) ??
      "";
    return [text ? `${kind}: ${text}` : kind];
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
  ): Promise<unknown> {
    const auth = await this.transport.credential(accountId);
    if (!auth?.apiKey)
      throw new CloudReadError(
        "access",
        "This Claude account is not signed in here, so its cloud cannot be reached.",
      );
    const encoded = body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(body));
    const answer = await this.transport.http(
      `${this.transport.baseUrl ?? CLAUDE_CLOUD_URL}${path}`,
      {
        method,
        headers: requestHeaders(auth, {
          "anthropic-beta": BETA,
          "anthropic-version": "2023-06-01",
          Accept: "application/json",
          ...(encoded ? { "Content-Type": "application/json" } : {}),
        }),
        ...(encoded ? { body: new Uint8Array(encoded) } : {}),
        limitBytes: LOG_READ_BYTES,
      },
    );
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

  /** The project's routine by its name, made on first use. */
  async routine(
    accountId: string,
    input: { name: string; repository: string },
  ): Promise<ClaudeRoutine> {
    const listed = claudeRoutinesOf(await this.request(accountId, "GET", "/v1/code/triggers"));
    const found = listed.find((routine) => routine.name === input.name);
    if (found) return found;
    const made = asRecord(
      await this.request(accountId, "POST", "/v1/code/triggers", {
        name: input.name,
        job_config: {
          ccr: {
            session_context: { sources: [{ type: "git_repository", url: input.repository }] },
          },
        },
      }),
    );
    const id = asString(made?.id) ?? asString(made?.trigger_id);
    if (!id) throw new CloudReadError("transient", "Claude cloud made no routine id.");
    return { id, name: input.name };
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
        `/v1/code/sessions/${encodeURIComponent(sessionId)}/events`,
      ),
    );
  }
}
