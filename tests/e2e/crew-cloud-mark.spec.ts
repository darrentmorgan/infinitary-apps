import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { crewModelName, crewSummary } from "./crew";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import { focusOn } from "./windowKeys";

/**
 * The cloud mark (the captain's INF-17 plan, written in over a star): a
 * crewmate whose task works in Claude cloud wears a discreet cloud, and
 * Browse crew's Tab stop for it says so, so it is reached from the keyboard.
 *
 * Data: two started crewmates, one with a run the app watches in Claude cloud
 * (read next a day on, so no vendor is asked). Completion: the stage's own
 * reading of each crewmate's name anchor and the summary the focused crewmate
 * opens.
 */
function fixture(): string {
  const userDataDir = scratchDir("infinitary-cloud-mark-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  for (const [id, title] of [
    ["cm-home", "Chart the harbour"],
    ["cm-cloud", "Survey the reef"],
  ] as const) {
    const worktreeDir = join(userDataDir, "worktrees", id);
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, {
      id,
      title,
      status: "idle",
      worktreeDir,
      model: { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
    });
  }
  seedDelivery(tasks, "cm-cloud", {
    cloudRuns: [
      {
        runner: "claude",
        sessionId: "session_cloud_mark",
        url: "https://claude.ai/code/session_cloud_mark",
        accountId: "none",
        branch: "inf/cloud-mark",
        base: "main",
        since: Date.now(),
        nextAt: Date.now() + 24 * 60 * 60_000,
        state: "running",
      },
    ],
  });
  db.close();
  return userDataDir;
}

test("a crewmate whose task works in Claude cloud wears the cloud, and its name stop and summary say so", async () => {
  test.setTimeout(120_000);
  const { app, page, close } = await launchApp({ userDataDir: fixture(), withMockProvider: true });
  try {
    await resizeWindow(app, page, { width: 1280, height: 1000 });
    const cloud = crewModelName(page, "cm-cloud");
    const home = crewModelName(page, "cm-home");
    await expect(cloud).toHaveAttribute("data-crew-cloud", "", { timeout: 30_000 });
    await expect(cloud).toHaveAttribute("aria-label", /working in Claude cloud$/);
    await expect(home).not.toHaveAttribute("data-crew-cloud");
    await expect(home).not.toHaveAttribute("aria-label", /Claude cloud/);
    await focusOn(cloud);
    await expect(crewSummary(page)).toContainText("Claude cloud");
  } finally {
    await close();
  }
});
