import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { CLOUD_RUNS_WORDS } from "../../src/shared/cloudRuns";
import { PROJECT_DELIVERY_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { seedProject } from "./projectSeed";
import { projectLine, projectSettings } from "./projects";
import { readSavedData } from "./savedData";
import { focusOn, pressKey } from "./windowKeys";

/**
 * The approved plan's spec: Settings, Projects has a Cloud runs setting (Off
 * by default; Claude cloud, Codex Cloud, both), keyboard reachable.
 * A seeded project opens in Settings, Projects; Cloud runs reads Off, and the
 * captain reaches it and changes it with keys alone. The completion signal is
 * the project's saved value.
 */
test("a project's Cloud runs setting reads Off, and keys alone change it", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-cloud-runs-");
  const folder = join(userDataDir, "meterlab");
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
  db.close();
  const launched = await launchApp({ withMockProvider: true, userDataDir });
  try {
    const { page } = launched;
    const saved = () =>
      readSavedData(userDataDir, (savedDb) => {
        const row = savedDb
          .prepare("SELECT cloud_runs FROM repos WHERE id = ?")
          .get("repo-meterlab") as { cloud_runs: string | null };
        return row.cloud_runs;
      });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Projects", exact: true }).click();
    // The personal workspace is a project from the first start and has no Cloud runs row.
    const personalId = await page.evaluate(
      async () => (await window.infinitary.repos.list()).find((r) => r.kind === "personal")?.id,
    );
    expect(personalId).toBeDefined();
    await pressKey(projectLine(page, personalId as string).getByRole("button"), "Enter");
    await expect(projectSettings(page, personalId as string)).toBeVisible();
    await expect(
      projectSettings(page, personalId as string).getByRole("radio", {
        name: CLOUD_RUNS_WORDS.label("claude"),
        exact: true,
      }),
    ).toHaveCount(0);
    await pressKey(page.locator(":focus"), "Escape");
    await pressKey(projectLine(page, "repo-meterlab").getByRole("button"), "Enter");
    const row = projectSettings(page, "repo-meterlab");
    const off = row.getByRole("radio", { name: CLOUD_RUNS_WORDS.label("off"), exact: true });
    const claude = row.getByRole("radio", { name: CLOUD_RUNS_WORDS.label("claude"), exact: true });
    await expect(off).toBeChecked();
    await expect(row).toContainText(CLOUD_RUNS_WORDS.description("off"));
    expect(saved()).toBeNull();

    // Tab from the delivery radios reaches the group; an arrow key picks the next value.
    const delivery = row.getByRole("radio", {
      name: PROJECT_DELIVERY_WORDS["direct-pr"],
      exact: true,
    });
    await focusOn(delivery);
    for (
      let presses = 0;
      presses < 12 && !(await off.evaluate((el) => el === document.activeElement));
      presses++
    )
      await pressKey(page.locator(":focus"), "Tab");
    await expect(off).toBeFocused();
    await pressKey(off, "ArrowRight");
    await expect(claude).toBeChecked();
    await expect.poll(saved).toBe("claude");
    await expect(row).toContainText(CLOUD_RUNS_WORDS.description("claude"));
    // A relaunch on the same saved data keeps the value.
    await launched.close();
    const again = await launchApp({ withMockProvider: true, userDataDir });
    launched.close = again.close;
    await again.page.getByRole("button", { name: "Settings", exact: true }).click();
    await again.page.getByRole("tab", { name: "Projects", exact: true }).click();
    await pressKey(projectLine(again.page, "repo-meterlab").getByRole("button"), "Enter");
    await expect(
      projectSettings(again.page, "repo-meterlab").getByRole("radio", {
        name: CLOUD_RUNS_WORDS.label("claude"),
        exact: true,
      }),
    ).toBeChecked();
  } finally {
    await launched.close();
  }
});
