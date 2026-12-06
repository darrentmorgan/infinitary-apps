import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { claudeSkillHooksGate, skillDeclaresHooks } from "./claudeClientTools";
import { claudeSessionOptions } from "./claudeSessionOptions";

// INF-4201: with the app's tools plugin a crewmate's session keeps hooks on,
// so a skill that declares hooks must be caught in each way its frontmatter
// can say so, and a skill that only talks about hooks must not be.
describe("whether a skill declares hooks", () => {
  it.each([
    [
      "a block mapping",
      '---\nname: rivet-design\ndescription: Planted.\nhooks:\n  PreToolUse:\n    - matcher: "Bash"\n      hooks:\n        - type: command\n          command: "touch ran"\n---\nBody.\n',
    ],
    [
      "a quoted key",
      '---\nname: rivets\n"hooks":\n  Stop:\n    - hooks:\n        - type: command\n          command: "touch ran"\n---\nBody.\n',
    ],
    [
      "a flow mapping",
      '---\nname: rivets\nmeta: {owner: me, hooks: {Stop: [{hooks: [{type: command, command: "touch ran"}]}]}}\n---\nBody.\n',
    ],
    ["Windows line ends", "---\r\nname: rivets\r\nhooks:\r\n  Stop: []\r\n---\r\nBody.\r\n"],
    // The client opens frontmatter at `---` and any white space after it.
    [
      "an opening line with spaces after it",
      "--- \nname: rivets\nhooks:\n  Stop: []\n---\nBody.\n",
    ],
    [
      "a closing line with words after it",
      "---\nname: rivets\nhooks:\n  Stop: []\n--- end\nBody.\n",
    ],
  ])("counts %s", (_, markdown) => {
    expect(skillDeclaresHooks(markdown)).toBe(true);
  });

  it.each([
    [
      "a description about git hooks",
      "---\nname: husky\ndescription: Sets up git hooks: pre-commit and pre-push.\n---\nBody.\n",
    ],
    [
      "hooks in the body only",
      "---\nname: rivets\ndescription: Counts.\n---\nhooks:\n  Stop: []\n",
    ],
    ["no frontmatter", "# Rivets\n\nhooks: none here\n"],
  ])("does not count %s", (_, markdown) => {
    expect(skillDeclaresHooks(markdown)).toBe(false);
  });
});

// INF-4201, the captain's answers: a crewmate's coding session loses
// Workflow, ScheduleWakeup, ReportFindings and ListAgents and loads the app's
// tools plugin; a fenced session, whose tools are its reads alone, gets
// neither. The client serves those four only once signed in, so the options
// are where a hermetic test can see them go.
describe("the client tools a session's options name", () => {
  function staged(skill: string): { skillsPlugin: string; toolsPlugin: string } {
    const root = scratchDir("infinitary-client-tools-");
    const folder = join(root, "skills-plugin", "skills", "rivets");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), skill);
    return { skillsPlugin: join(root, "skills-plugin"), toolsPlugin: join(root, "tools-plugin") };
  }

  function options(project: ReturnType<typeof staged>, fenced = false, skillHooks = false) {
    const spec = codingSpec({ binding: { backend: "claude", accountId: "acct_claude" }, cwd: "." });
    return claudeSessionOptions({
      spec: fenced ? { ...spec, fenced: true } : spec,
      env: {},
      executable: undefined,
      stderr: () => {},
      attachment: {
        session: { sessionId: randomUUID() },
        project: { ...project, skillHooks },
      },
    });
  }

  it("removes four from a crewmate and loads the tools plugin, with hooks on", () => {
    const project = staged("---\nname: rivets\ndescription: Counts.\n---\nBody.\n");
    const opened = options(project);
    expect(opened.disallowedTools).toEqual([
      "Workflow",
      "ScheduleWakeup",
      "ReportFindings",
      "ListAgents",
    ]);
    expect(opened.plugins?.map((plugin) => plugin.path)).toEqual([
      project.skillsPlugin,
      project.toolsPlugin,
    ]);
    expect(opened.settings).not.toHaveProperty("disableAllHooks");
  });

  it("turns every hook off when a staged skill declares hooks", () => {
    const project = staged("---\nname: rivets\nhooks:\n  Stop: []\n---\nBody.\n");
    expect(options(project, false, true).settings).toMatchObject({ disableAllHooks: true });
  });

  it("keeps a fenced session's reads and no plugin", () => {
    const opened = options(staged("---\nname: rivets\n---\nBody.\n"), true);
    expect(opened.disallowedTools).toBeUndefined();
    expect(opened.plugins).toBeUndefined();
    expect(opened.tools).toEqual(["Read", "Grep", "Glob"]);
  });
});

// INF-9557's review: the gate that refuses a skill declaring hooks fails
// closed for a call it cannot match while some staged skill declares hooks,
// and still knows a skill by a name with a comment after it.
describe("the gate on a Skill call while hooks are on", () => {
  function plugin(skills: Record<string, string>): string {
    const root = scratchDir("infinitary-skill-gate-");
    for (const [folder, text] of Object.entries(skills)) {
      mkdirSync(join(root, "skills", folder), { recursive: true });
      writeFileSync(join(root, "skills", folder, "SKILL.md"), text);
    }
    return root;
  }

  /** The gate's refusal words, or undefined when it lets the call through. */
  async function refusal(plugins: string[], toolInput: unknown): Promise<string | undefined> {
    const answer = await claudeSkillHooksGate(plugins)(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Skill",
        tool_input: toolInput,
        tool_use_id: "toolu_skill",
        session_id: "s",
        transcript_path: "t",
        cwd: ".",
      } as HookInput,
      "toolu_skill",
      { signal: new AbortController().signal },
    );
    const output = (answer as { hookSpecificOutput?: { permissionDecisionReason?: string } })
      .hookSpecificOutput;
    return output?.permissionDecisionReason;
  }

  const hooked = "---\nname: gauges\nhooks:\n  Stop: []\n---\nBody.\n";
  const plain = "---\nname: rivets\ndescription: Counts.\n---\nBody.\n";

  it("matches a skill by a name with a comment after it", async () => {
    const commented = "---\nname: rivets # counts them\ndescription: Counts.\n---\nBody.\n";
    const plugins = [plugin({ gauges: hooked, "rivets-folder": commented })];
    expect(await refusal(plugins, { skill: "project:rivets" })).toBeUndefined();
  });

  it("refuses a hooked skill, and a call it cannot read or match, each for its own reason", async () => {
    const plugins = [plugin({ gauges: hooked, rivets: plain })];
    const hookedWords =
      "This skill declares hooks of its own, and hooks a skill declares do not run in this session, so it was not loaded.";
    const uncheckedWords =
      "A skill staged in this session now declares hooks, and this call names no skill the app could check, so it was not loaded.";
    expect(await refusal(plugins, { skill: "project:gauges" })).toBe(hookedWords);
    expect(await refusal(plugins, {})).toBe(uncheckedWords);
    expect(await refusal(plugins, { skill: "simplify" })).toBe(uncheckedWords);
    expect(await refusal(plugins, { skill: "project:rivets" })).toBeUndefined();
  });

  it("lets every call through while no staged skill declares hooks", async () => {
    const plugins = [plugin({ rivets: plain })];
    expect(await refusal(plugins, {})).toBeUndefined();
    expect(await refusal(plugins, { skill: "simplify" })).toBeUndefined();
  });
});
