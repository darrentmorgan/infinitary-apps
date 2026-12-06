import { describe, expect, it } from "vitest";
import type { QuotaRequest, QuotaResponse } from "../quota/http";
import {
  ClaudeCloudApi,
  claudeFiredRun,
  claudeLogLines,
  claudeRoutinesOf,
  claudeRunReading,
  claudeSessionsOf,
} from "./claudeCloudApi";
import { CloudReadError } from "./cloudWatch";

/**
 * The shapes below are what Claude Code's own RemoteTrigger tool documents for
 * its routes; they were not recorded from a real run (no consent for one yet),
 * so a real answer that differs is a defect to fix here, in the parsers alone.
 */
describe("Claude cloud readers", () => {
  it("reads a routine list given bare or under data, and skips a nameless row", () => {
    expect(
      claudeRoutinesOf([{ id: "trig_01", name: "Infinitary: apps" }, { id: "trig_02" }]),
    ).toEqual([{ id: "trig_01", name: "Infinitary: apps" }]);
    expect(claudeRoutinesOf({ data: [{ trigger_id: "trig_03", name: "Other" }] })).toEqual([
      { id: "trig_03", name: "Other" },
    ]);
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
      http: async (url, request) => {
        seen.push({ url, request: request ?? {} });
        return answer(url, request ?? {});
      },
    });
    return { client, seen };
  }

  it("finds the project's routine by name before it makes one", async () => {
    const { client, seen } = api(() => ({
      status: 200,
      json: [{ id: "trig_01", name: "Infinitary: apps" }],
    }));
    expect(
      await client.routine("a", { name: "Infinitary: apps", repository: "https://github.com/o/r" }),
    ).toEqual({
      id: "trig_01",
      name: "Infinitary: apps",
    });
    expect(seen.map((call) => `${call.request.method} ${call.url}`)).toEqual([
      "GET https://api.anthropic.com/v1/code/triggers",
    ]);
    expect(seen[0]?.request.headers?.["anthropic-beta"]).toContain("ccr-triggers-2026-01-30");
  });

  it("makes the routine on first use", async () => {
    const { client, seen } = api((_url, request) =>
      request.method === "POST"
        ? { status: 200, json: { id: "trig_09" } }
        : { status: 200, json: [] },
    );
    const routine = await client.routine("a", {
      name: "Infinitary: apps",
      repository: "https://github.com/o/r",
    });
    expect(routine.id).toBe("trig_09");
    expect(JSON.parse(new TextDecoder().decode(seen[1]?.request.body)).name).toBe(
      "Infinitary: apps",
    );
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
