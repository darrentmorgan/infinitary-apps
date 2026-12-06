import { describe, expect, it } from "vitest";
import { createQuotaHttp, type QuotaRequest, type QuotaResponse } from "../quota/http";
import {
  CLAUDE_ROUTINE_PROMPT,
  ClaudeCloudApi,
  claudeFiredRun,
  claudeLogLines,
  claudeRoutinesOf,
  claudeRunReading,
  claudeSessionsOf,
} from "./claudeCloudApi";
import { CloudReadError } from "./cloudWatch";

/**
 * Answers recorded from a live Claude cloud run on a fork, trimmed to the
 * fields these readers take and with their ids changed. The readers and the
 * routine's body were wrong in six ways that run found; each test below that
 * names one of them fails on the code that had it.
 */
const FIRE_ANSWER = {
  conversation_id: "",
  session_id: "cse_01Fx7k2PqRsTuVwXyZaBcDeF",
  trigger: { id: "trig_01Fx3nQpLmKjHgFdSaPoIuYt", name: "Infinitary: apps", enabled: true },
};
const CREATE_ANSWER = {
  outcome: "CREATE_TRIGGER_OUTCOME_CREATED",
  trigger: { id: "trig_01Fx3nQpLmKjHgFdSaPoIuYt", name: "Infinitary: apps", mcp_connections: [] },
};
const ENVIRONMENTS = {
  environments: [
    { environment_id: "env_01FxRemoteControl000001", name: "MacBook Pro", kind: "bridge" },
    { environment_id: "env_01FxCloudDefault0000001", name: "Default", kind: "anthropic_cloud" },
  ],
  has_more: false,
  last_id: "env_01FxCloudDefault0000001",
};
/** One routine run as the run list names it while it is set up, at work, and once its turn ended. */
function runList(workerStatus: string) {
  return {
    trigger_id: "trig_01Fx3nQpLmKjHgFdSaPoIuYt",
    data: [
      {
        id: "cse_01Fx7k2PqRsTuVwXyZaBcDeF",
        title: "Infinitary: apps",
        status: "active",
        worker_status: workerStatus,
        created_at: "2026-12-06T11:27:45.035495Z",
        url: "https://claude.ai/code/session_01Fx7k2PqRsTuVwXyZaBcDeF",
      },
    ],
    next_cursor: null,
  };
}
describe("Claude cloud readers", () => {
  it("reads a routine list given bare or under data, and skips a nameless row", () => {
    expect(
      claudeRoutinesOf([{ id: "trig_01", name: "Infinitary: apps" }, { id: "trig_02" }]),
    ).toEqual([{ id: "trig_01", name: "Infinitary: apps" }]);
    expect(claudeRoutinesOf({ data: [{ trigger_id: "trig_03", name: "Other" }] })).toEqual([
      { id: "trig_03", name: "Other" },
    ]);
  });

  it("links a fired run's page as session_ when the fire answer names the run cse_ and gives no page", () => {
    expect(claudeFiredRun(FIRE_ANSWER)).toEqual({
      sessionId: "cse_01Fx7k2PqRsTuVwXyZaBcDeF",
      url: "https://claude.ai/code/session_01Fx7k2PqRsTuVwXyZaBcDeF",
    });
  });

  it.each([
    ["WORKER_STATUS_UNSPECIFIED", { state: "queued", vendorState: "active" }],
    ["running", { state: "running", vendorState: "running" }],
    ["idle", { state: "ended", outcome: "completed", vendorState: "idle" }],
    ["requires_action", { state: "ended", outcome: "completed", vendorState: "requires_action" }],
  ])("reads a routine run that stays active by its worker word %s", (workerStatus, reading) => {
    const [session] = claudeSessionsOf(runList(workerStatus));
    expect(session && claudeRunReading(session)).toEqual(reading);
  });

  it("names a fired run's session and page, with a page of its own when the answer gives none", () => {
    expect(
      claudeFiredRun({ session: { id: "session_01A", url: "https://claude.ai/code/session_01A" } }),
    ).toEqual({
      sessionId: "session_01A",
      url: "https://claude.ai/code/session_01A",
    });
    expect(claudeFiredRun({ session_id: "session_01B" })?.url).toBe(
      "https://claude.ai/code/session_01B",
    );
    expect(claudeFiredRun({ ok: true })).toBeUndefined();
  });

  it.each([
    ["queued", { state: "queued", vendorState: "queued" }],
    ["running", { state: "running", vendorState: "running" }],
    ["completed", { state: "ended", outcome: "completed", vendorState: "completed" }],
    ["failed", { state: "ended", outcome: "failed", vendorState: "failed" }],
    ["canceled", { state: "ended", outcome: "cancelled", vendorState: "canceled" }],
    ["a state word nobody mapped", { state: "running", vendorState: "a state word nobody mapped" }],
  ])("reads the state word %s", (status, reading) => {
    expect(claudeRunReading({ status })).toEqual(reading);
  });

  it("keeps the newest log lines, oldest first, one per event", () => {
    const events = Array.from({ length: 5 }, (_, index) => ({
      type: "assistant",
      text: `step ${index}`,
    }));
    expect(claudeLogLines({ data: events }, 2)).toEqual(["assistant: step 3", "assistant: step 4"]);
    expect(claudeLogLines({ data: [{ type: "system" }] })).toEqual(["system"]);
  });

  it("lists sessions under data or sessions", () => {
    expect(claudeSessionsOf({ sessions: [{ session_id: "s1", status: "running" }] })).toEqual([
      { id: "s1", status: "running" },
    ]);
  });
});

describe("ClaudeCloudApi over the account's own sign-in", () => {
  const auth = { apiKey: "sk-ant-oat01-not-a-real-token" };

  function api(answer: (url: string, request: QuotaRequest) => QuotaResponse) {
    const seen: { url: string; request: QuotaRequest }[] = [];
    const client = new ClaudeCloudApi({
      credential: async () => auth as never,
      organization: async () => "org-1",
      http: async (url, request) => {
        seen.push({ url, request: request ?? {} });
        return answer(url, request ?? {});
      },
    });
    return { client, seen };
  }

  /** Answers a routine list holding `listed`, the account's environments, and a create or update. */
  function account(listed: unknown[], environments: unknown = ENVIRONMENTS) {
    return api((url, request) => {
      if (url.includes("/v1/environment_providers")) return { status: 200, json: environments };
      if (request.method === "POST") return { status: 200, json: CREATE_ANSWER };
      return { status: 200, json: { data: listed } };
    });
  }

  /** The routine body a create or update sent, in the fields these tests read. */
  type SentRoutine = {
    name: string;
    clear_mcp_connections?: boolean;
    mcp_connections?: unknown;
    job_config: {
      ccr: {
        environment_id: string;
        session_context: { sources: unknown; disallowed_tools: string[] };
        events: { data: { message: { content: string } } }[];
      };
    };
  };

  function sent(call: { request: QuotaRequest } | undefined): SentRoutine {
    return JSON.parse(new TextDecoder().decode(call?.request.body));
  }

  it("makes the routine on first use, in the account's cloud environment, with no connectors and its own prompt", async () => {
    const { client, seen } = account([]);
    const routine = await client.routine("a", {
      name: "Infinitary: apps",
      repository: "https://github.com/o/r",
    });
    expect(routine).toEqual({ id: "trig_01Fx3nQpLmKjHgFdSaPoIuYt", name: "Infinitary: apps" });
    expect(seen.map((call) => `${call.request.method} ${call.url}`)).toEqual([
      "GET https://api.anthropic.com/v1/code/triggers?limit=5&exclude_session_bound_one_shots=true",
      "GET https://api.anthropic.com/v1/environment_providers?limit=100",
      "POST https://api.anthropic.com/v1/code/triggers",
    ]);
    expect(seen[1]?.request.headers?.["x-organization-uuid"]).toBe("org-1");
    const body = sent(seen[2]);
    expect(body.name).toBe("Infinitary: apps");
    expect(body.clear_mcp_connections).toBe(true);
    expect(body.mcp_connections).toBeUndefined();
    expect(body.job_config.ccr.environment_id).toBe("env_01FxCloudDefault0000001");
    expect(body.job_config.ccr.session_context.sources).toEqual([
      { git_repository: { url: "https://github.com/o/r" } },
    ]);
    expect(body.job_config.ccr.session_context.disallowed_tools).toContain("PushNotification");
    expect(body.job_config.ccr.events).toEqual([
      {
        data: {
          uuid: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
          ),
          session_id: "",
          type: "user",
          parent_tool_use_id: null,
          message: { role: "user", content: CLAUDE_ROUTINE_PROMPT },
        },
      },
    ]);
  });

  it("updates a routine it finds by name to the same body instead of making another", async () => {
    const { client, seen } = account([{ id: "trig_01Old", name: "Infinitary: apps" }]);
    expect(
      await client.routine("a", { name: "Infinitary: apps", repository: "https://github.com/o/r" }),
    ).toEqual({ id: "trig_01Old", name: "Infinitary: apps" });
    expect(seen.map((call) => `${call.request.method} ${call.url}`)).toEqual([
      "GET https://api.anthropic.com/v1/code/triggers?limit=5&exclude_session_bound_one_shots=true",
      "GET https://api.anthropic.com/v1/environment_providers?limit=100",
      "POST https://api.anthropic.com/v1/code/triggers/trig_01Old",
    ]);
    expect(seen[0]?.request.headers?.["anthropic-beta"]).toContain("ccr-triggers-2026-01-30");
    const body = sent(seen[2]);
    expect(body.clear_mcp_connections).toBe(true);
    expect(body.job_config.ccr.events[0]?.data.message.content).toBe(CLAUDE_ROUTINE_PROMPT);
  });

  it("makes no routine when the account has no environment in the vendor's cloud", async () => {
    const { client, seen } = account([], {
      environments: [{ environment_id: "env_01FxRemoteControl000001", kind: "bridge" }],
    });
    await expect(
      client.routine("a", { name: "Infinitary: apps", repository: "https://github.com/o/r" }),
    ).rejects.toMatchObject({ failure: "access" });
    expect(seen.some((call) => call.request.method === "POST")).toBe(false);
  });

  it("reads a run as ended once its worker is idle", async () => {
    const { client } = api(() => ({ status: 200, json: runList("idle") }));
    expect(await client.read("a", "trig_01", "cse_01Fx7k2PqRsTuVwXyZaBcDeF")).toEqual({
      state: "ended",
      outcome: "completed",
      vendorState: "idle",
    });
  });

  it("says a run the vendor no longer lists is gone", async () => {
    const { client } = api(() => ({
      status: 200,
      json: { data: [{ id: "other", status: "running" }] },
    }));
    await expect(client.read("a", "trig_01", "session_01A")).rejects.toMatchObject({
      failure: "gone",
    });
  });

  it.each([
    [401, "access"],
    [403, "access"],
    [404, "gone"],
    [429, "transient"],
    [503, "transient"],
  ])("answers %s as %s", async (status, failure) => {
    const { client } = api(() => ({ status }));
    await expect(client.log("a", "session_01A")).rejects.toSatisfy(
      (caught) => caught instanceof CloudReadError && caught.failure === failure,
    );
  });

  it("refuses without calling out when the account has no sign-in here", async () => {
    let called = false;
    const client = new ClaudeCloudApi({
      credential: async () => undefined,
      http: async () => {
        called = true;
        return { status: 200 };
      },
    });
    await expect(client.log("a", "s")).rejects.toMatchObject({ failure: "access" });
    expect(called).toBe(false);
  });
});

describe("ClaudeCloudApi's routine search, read through the bounded reader", () => {
  const auth = { apiKey: "sk-ant-oat01-not-a-real-token" };
  const LIST =
    "https://api.anthropic.com/v1/code/triggers?limit=5&exclude_session_bound_one_shots=true";

  /**
   * A routine a person made on the vendor's site, in the fields a live
   * account's list showed, with a prompt the size that list measured: 530 KB
   * for one routine. Its words stand in for theirs.
   */
  function personRoutine(id: string, promptCharacters: number) {
    const prompt = {
      type: "user",
      message: { role: "user", content: "x".repeat(promptCharacters) },
    };
    return {
      id,
      name: "Morning digest",
      enabled: true,
      cron_expression: "0 7 * * *",
      job_config: {
        ccr: { environment_id: "env_01FxCloudDefault0000001", events: [{ data: prompt }] },
      },
      session_request: { events: [{ data: prompt }] },
    };
  }

  /** The vendor over the real bounded reader: routine list pages by cursor, the environments, and a create or update. */
  function vendor(pages: Record<string, unknown>) {
    const seen: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seen.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/v1/environment_providers")) return Response.json(ENVIRONMENTS);
      if (init?.method === "POST") return Response.json(CREATE_ANSWER);
      return Response.json(pages[new URL(url).searchParams.get("cursor") ?? ""]);
    };
    const client = new ClaudeCloudApi({
      http: createQuotaHttp(fetchImpl as typeof fetch),
      credential: async () => auth as never,
      organization: async () => "org-1",
    });
    return { client, seen };
  }

  it("finds the project's routine on a later page, past a page of a person's half-megabyte routines", async () => {
    const { client, seen } = vendor({
      "": {
        data: [
          personRoutine("trig_01FxMorning000000001", 265_000),
          personRoutine("trig_01FxMorning000000002", 265_000),
        ],
        has_more: true,
        next_cursor: "c1",
      },
      c1: {
        data: [{ id: "trig_01Old", name: "Infinitary: apps", enabled: true }],
        has_more: false,
      },
    });
    expect(
      await client.routine("a", { name: "Infinitary: apps", repository: "https://github.com/o/r" }),
    ).toEqual({ id: "trig_01Old", name: "Infinitary: apps" });
    expect(seen).toEqual([
      `GET ${LIST}`,
      `GET ${LIST}&cursor=c1`,
      "GET https://api.anthropic.com/v1/environment_providers?limit=100",
      "POST https://api.anthropic.com/v1/code/triggers/trig_01Old",
    ]);
  });

  it("refuses in words, making nothing, when a page is too large to read", async () => {
    const { client, seen } = vendor({
      "": {
        data: Array.from({ length: 5 }, (_, index) =>
          personRoutine(`trig_01FxHuge${index}`, 900_000),
        ),
        has_more: false,
      },
    });
    await expect(
      client.routine("a", { name: "Infinitary: apps", repository: "https://github.com/o/r" }),
    ).rejects.toSatisfy(
      (caught) =>
        caught instanceof CloudReadError &&
        caught.failure === "transient" &&
        caught.message ===
          "Claude cloud's answer to GET /v1/code/triggers could not be read (oversized).",
    );
    expect(seen.some((call) => call.startsWith("POST"))).toBe(false);
  });
});
