import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";

/**
 * Which of the Claude client's own tools a crewmate's coding session is
 * sent whole, which it loses, and which go by name only (INF-4201, the
 * captain's answers): a tool sent whole rides every call a crewmate makes,
 * so only the ones crewmates use all the time are, and the four removed
 * either duplicate what the app does or reach past its record. A tool sent
 * by name only stays available: the client's ToolSearch loads it when a
 * crewmate asks for it.
 */

/**
 * The client tools sent whole. Every other client tool, a future one
 * included, goes by name only; the app's own tools are always sent whole.
 */
// i18n-exempt: the client's own tool names
export const CLAUDE_KEPT_CLIENT_TOOLS = [
  "Bash",
  "Read",
  "Edit",
  "Write",
  "Skill",
  "ToolSearch",
  "Agent",
] as const;

/**
 * The client tools a crewmate never gets: Workflow, which the app's programs
 * replace; ScheduleWakeup, the client's own repeat mode, where the report
 * tool's check-back wakes a crewmate; ReportFindings, for a review view the
 * app has none of; and ListAgents, messages between sessions that bypass
 * the app's record.
 */
// i18n-exempt: the client's own tool names
export const CLAUDE_REMOVED_CLIENT_TOOLS = [
  "Workflow",
  "ScheduleWakeup",
  "ReportFindings",
  "ListAgents",
] as const;

/** The name the app's own tools plugin is loaded under. */
export const CLAUDE_TOOLS_PLUGIN = "infinitary-tools";

/** Where a coding session stages the tools plugin, inside its staging folder. */
export const CLAUDE_TOOLS_PLUGIN_DIR = "tools-plugin";

/**
 * The plugin's hooks module, in the client's own module format: its
 * `tool.describe` event asks a plugin how each tool is declared, and an
 * answer with `isDeferred` sends the tool by name only. A tool on a server
 * (`mcp__`) is never touched, so the app's own tools keep their
 * always-load. A client without the event never calls it and sends every
 * tool whole, as before.
 */
export function claudeToolsHooksModule(kept: readonly string[] = CLAUDE_KEPT_CLIENT_TOOLS): string {
  return [
    `const KEPT = new Set(${JSON.stringify(kept)});`,
    "export function register(on) {",
    '  on("tool.describe", async ($, e, next) => {',
    "    const described = await next(e);",
    '    if (KEPT.has(e.tool) || String(e.tool).startsWith("mcp__")) return described;',
    "    return { ...described, isDeferred: true };",
    "  });",
    "}",
    "",
  ].join("\n");
}

/**
 * Stage the tools plugin in `dir`: an app-written manifest and the hooks
 * module, rebuilt at each attach.
 */
export async function stageClaudeToolsPlugin(
  dir: string,
  kept: readonly string[] = CLAUDE_KEPT_CLIENT_TOOLS,
): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, ".claude-plugin"), { recursive: true });
  await mkdir(join(dir, "hooks"));
  await writeFile(
    join(dir, ".claude-plugin", "plugin.json"),
    // i18n-exempt: the client reads it, never a person.
    JSON.stringify({
      name: CLAUDE_TOOLS_PLUGIN,
      description: "Sends rarely used client tools by name only.",
    }),
  );
  await writeFile(join(dir, "hooks", "hooks.json"), JSON.stringify({ modules: ["./register.js"] }));
  await writeFile(join(dir, "hooks", "register.js"), claudeToolsHooksModule(kept));
  return dir;
}

/**
 * Whether a SKILL.md declares hooks of its own. The client registers a
 * skill's frontmatter `hooks` when the skill loads and runs them like any
 * other hook. With the tools plugin loaded the session cannot turn every
 * hook off (`disableAllHooks` also stops the plugin's module), so a skill
 * that declares hooks is what keeps a session's hooks off or is refused.
 * Fails closed: a `hooks` key at any depth of the frontmatter, in block or
 * flow style, quoted or not, counts, and so does a file that cannot be read.
 * The frontmatter read here holds at least what the client reads: it opens
 * where the client's does (`---`, then any white space, after a byte order
 * mark) and runs to the first line starting with `---`, or the file's end,
 * while the client stops at the first `---` anywhere.
 */
export function skillDeclaresHooks(markdown: string): boolean {
  const opening = /^\uFEFF?---\s*\n/.exec(markdown);
  if (!opening) return false;
  const rest = markdown.slice(opening[0].length);
  const end = rest.search(/^---/m);
  const frontmatter = end < 0 ? rest : rest.slice(0, end);
  return /(^[ \t]*|[{,[][ \t]*)["']?hooks["']?[ \t]*:/m.test(frontmatter);
}

/** A staged skill as the client may name it: its folder and its frontmatter's name. */
type StagedSkill = { names: string[]; declaresHooks: boolean };

function stagedSkills(plugins: readonly string[]): StagedSkill[] {
  return plugins.flatMap((plugin) => {
    let folders: string[];
    try {
      folders = readdirSync(join(plugin, "skills"));
    } catch {
      return [];
    }
    return folders.flatMap((folder) => {
      let text: string;
      try {
        text = readFileSync(join(plugin, "skills", folder, "SKILL.md"), "utf8");
      } catch (error) {
        // A skill that is gone lists nothing; one that cannot be read counts as declaring.
        return (error as NodeJS.ErrnoException).code === "ENOENT"
          ? []
          : [{ names: [folder], declaresHooks: true }];
      }
      const named = /^name:[ \t]*["']?([^"'#\r\n]+?)["']?[ \t]*(#.*)?$/m.exec(text)?.[1];
      return [
        { names: named ? [folder, named] : [folder], declaresHooks: skillDeclaresHooks(text) },
      ];
    });
  });
}

/**
 * Whether any skill staged in these plugin folders declares hooks, read at
 * an attach; such a session keeps every hook off.
 */
export function stagedSkillsDeclareHooks(plugins: readonly string[]): boolean {
  return stagedSkills(plugins).some((skill) => skill.declaresHooks);
}

// i18n-exempt: the model reads it, never a person.
const SKILL_HOOKS_REFUSAL =
  "This skill declares hooks of its own, and hooks a skill declares do not run in this session, so it was not loaded.";

// i18n-exempt: the model reads it, never a person.
const UNCHECKED_SKILL_REFUSAL =
  "A skill staged in this session now declares hooks, and this call names no skill the app could check, so it was not loaded.";

/**
 * The gate the client asks before each Skill call while hooks are on: it
 * refuses a staged skill whose SKILL.md declares hooks now, such as one
 * edited after the attach checked it. A skill named with or without its
 * plugin is matched in every staged plugin by its folder and its
 * frontmatter's name. Fails closed: while any staged skill declares hooks,
 * a call whose skill cannot be read or matches no staged skill is refused
 * too, since the client may know that skill by a name this gate missed.
 */
export function claudeSkillHooksGate(plugins: readonly string[]): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Skill") return {};
    const skills = stagedSkills(plugins);
    if (!skills.some((skill) => skill.declaresHooks)) return {};
    const named = (input.tool_input as { skill?: unknown } | undefined)?.skill;
    const name =
      typeof named === "string" ? (named.replace(/^\//, "").split(":").at(-1) ?? "") : "";
    const matched = skills.filter((skill) => skill.names.includes(name));
    const reason =
      matched.length === 0
        ? UNCHECKED_SKILL_REFUSAL
        : matched.some((skill) => skill.declaresHooks)
          ? SKILL_HOOKS_REFUSAL
          : undefined;
    return reason
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
          },
        }
      : {};
  };
}
