import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { launchApp } from "./launch";
import { seedProject } from "./projectSeed";

/**
 * The approved plan's spec (INA-17, item 4): the Tasks row and the task card
 * name the place a cloud run works, with the run's link on the card. A task
 * with a watched Claude cloud run is seeded as the watch leaves it, and the
 * app reads it back as the Tasks row and the task card do, with no vendor
 * reached: the run's next read is a minute away.
 */
test("a task with a watched Claude cloud run names its place and links the run", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-cloud-place-");
  const folder = join(userDataDir, "meterlab");
  mkdirSync(folder, { recursive: true });
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: folder,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/octo/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  const tasks = new TaskService({ db, strict: true });
  const worktreeDir = join(userDataDir, "worktrees", "cloud-task");
  mkdirSync(worktreeDir, { recursive: true });
  seedTask(tasks, {
    id: "cloud-task",
    repoId: "repo-meterlab",
    title: "Fix the meter rounding",
    status: "running",
    worktreeDir,
  });
  const url = "https://claude.ai/code/session_01Journey";
  seedDelivery(tasks, "cloud-task", {
    cloudRuns: [
      {
        runner: "claude",
        sessionId: "session_01Journey",
        url,
        accountId: "acct-none",
        branch: "claude/meter-rounding",
        base: "main",
        since: Date.now(),
        nextAt: Date.now() + 10 * 60_000,
        state: "running",
        stateSince: Date.now(),
      },
    ],
  });
  db.close();
  const launched = await launchApp({ withMockProvider: true, userDataDir });
  try {
    const { page } = launched;
    const read = () =>
      page.evaluate(async () => {
        const row = (await window.infinitary.tasks.board()).tasks.find(
          (task) => task.id === "cloud-task",
        );
        const detail = await window.infinitary.tasks.detail("cloud-task");
        return {
          cloud: row?.workPosture?.cloud,
          wait: detail.waits?.find((wait) => wait.kind === "run"),
        };
      });
    await expect.poll(read, { timeout: 30_000 }).toMatchObject({
      cloud: "Claude cloud",
      wait: { label: "Claude cloud", url },
    });
  } finally {
    await launched.close();
  }
});
