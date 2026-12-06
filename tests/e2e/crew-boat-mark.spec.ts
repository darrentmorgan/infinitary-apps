import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { crewModelName } from "./crew";
import { launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { taskKey } from "./rails";
import { readSavedData } from "./savedData";
import {
  BOAT_PROGRAM_MARKER,
  BOAT_PROGRAM_READY,
  BOAT_PROGRAM_RELEASE,
  boatProgram,
} from "./scenarios/boatProgram";

/**
 * The boat mark (the captain's INA-110 plan, beside the cloud's): a crewmate whose
 * task has a boat program running wears a discreet boat, and Browse crew's Tab stop
 * for it says so, so it is reached from the keyboard. The posture's words stay as
 * they are: the boat is drawn, never worded.
 *
 * Data: one crewmate whose job runs a copy of node named boat. Completion: the
 * stage's own reading of the crewmate's name anchor; after the program ends the anchor drops the mark.
 */
test("a crewmate with a boat program running wears the boat, and its name stop says so", async () => {
  test.setTimeout(120_000);
  const app = await launchApp({ scenarios: [boatProgram], withMockProvider: true });
  let work: string | undefined;
  try {
    const { page } = app;
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${BOAT_PROGRAM_MARKER}`);
    await input.press("Enter");
    const key = await taskKey(page, BOAT_PROGRAM_MARKER);
    const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (row) => row.key === key,
    );
    if (!task) throw new Error("Missing boat program task");
    // The working folder is prepared once the task's first turn has run its command.
    await expect
      .poll(() => {
        work =
          readSavedData(
            app.userDataDir,
            (db) =>
              (
                db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(task.id) as {
                  dir: string | null;
                }
              ).dir,
          ) ?? undefined;
        return work ? existsSync(join(work, BOAT_PROGRAM_READY)) : false;
      })
      .toBe(true);
    if (!work) throw new Error("The running task has no prepared working folder");
    const boat = crewModelName(page, task.id);
    await expect(boat).toHaveAttribute("data-crew-boat", "", { timeout: 60_000 });
    await expect(boat).toHaveAttribute("aria-label", /running on boat\.dev$/);
    writeFileSync(join(work, BOAT_PROGRAM_RELEASE), "done");
    work = undefined;
    await expect(boat).not.toHaveAttribute("data-crew-boat", { timeout: 60_000 });
  } finally {
    if (work) writeFileSync(join(work, BOAT_PROGRAM_RELEASE), "done");
    await app.close();
  }
});
