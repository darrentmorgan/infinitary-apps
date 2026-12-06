/**
 * What `codex exec --cloud --json` prints, one JSON object per line
 * (docs/cloud-runs.md, "Codex Cloud's runner"). The shapes are the ones the
 * 0.176 client printed in recorded runs (`tests/fixtures/codex-cloud/`); a line
 * of any other kind reads as `other`, so a newer client's extra events never
 * end a run.
 */
export type CodexStreamEvent =
  | { kind: "thread"; id: string }
  | { kind: "turn-started" }
  | { kind: "message"; text: string; phase: string | undefined }
  | { kind: "turn-completed" }
  | { kind: "other" };

export function parseCodexLine(line: string): CodexStreamEvent {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { kind: "other" };
  }
  if (typeof value !== "object" || value === null) return { kind: "other" };
  const event = value as { type?: unknown; thread_id?: unknown; item?: unknown };
  if (event.type === "thread.started" && typeof event.thread_id === "string" && event.thread_id)
    return { kind: "thread", id: event.thread_id };
  if (event.type === "turn.started") return { kind: "turn-started" };
  if (event.type === "turn.completed") return { kind: "turn-completed" };
  if (event.type === "item.completed" && typeof event.item === "object" && event.item !== null) {
    const item = event.item as { type?: unknown; text?: unknown; phase?: unknown };
    if (item.type === "agent_message" && typeof item.text === "string")
      return {
        kind: "message",
        text: item.text,
        phase: typeof item.phase === "string" ? item.phase : undefined,
      };
  }
  return { kind: "other" };
}

/** What the app knows of one thread from the command it started and still holds. */
export type CodexThreadState = {
  state: "running" | "completed" | "failed";
  /** The agent's own words, oldest first, kept to the last few. */
  messages: string[];
  /** Why a failed command failed, in Codex's own words. */
  problem?: string;
};

const KEPT_MESSAGES = 20;

/** Folds a thread's stream into its state: a turn that completed is completed. */
export function foldCodexEvent(state: CodexThreadState, event: CodexStreamEvent): CodexThreadState {
  if (event.kind === "message")
    return { ...state, messages: [...state.messages, event.text].slice(-KEPT_MESSAGES) };
  if (event.kind === "turn-started") return { ...state, state: "running" };
  if (event.kind === "turn-completed" && state.state === "running")
    return { ...state, state: "completed" };
  return state;
}

/**
 * The words Codex printed on its error stream, without the notice it prints
 * while it reads standard input, which says nothing about why it failed.
 */
export function codexProblem(stderr: string): string {
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    // i18n-exempt: Codex's own English notice, matched as it prints
    .filter((line) => line !== "" && !line.startsWith("Reading additional input from stdin"));
  // i18n-exempt: Codex's own English error prefix, matched as it prints
  const error = lines.find((line) => line.startsWith("Error:")) ?? lines[0];
  // i18n-exempt: a developer-facing failure reason
  return (error ?? "The Codex client ended without saying why.").slice(0, 500);
}
