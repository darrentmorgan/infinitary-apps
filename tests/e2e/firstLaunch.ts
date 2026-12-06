import { expect, type Page } from "@playwright/test";
import { FIRST_CREWMATE_TITLE } from "@shared/firstCrewmateNote";
import { WELCOME_TITLE } from "@shared/welcome";
import { TASK_PROMPT_SELECTOR } from "./prompt";
import { expectNoCard, noteDone, shownCard } from "./stack";

/**
 * What the page's own typist met before the gate showed (`reloadTypingEarly`):
 * how often it found the main input, and the words the input took.
 */
export type EarlyInput = { seen: number; took: string[] };
declare global {
  interface Window {
    earlyInput: EarlyInput;
  }
}

/**
 * Starts the window again on the same profile with someone typing and
 * sending at the first moment the main input takes words, before the shell
 * has read whether the gate is up. That moment is shorter than Playwright's
 * round trip, so the page types itself: the field's own insertText and
 * Enter run the real handlers. It stops once the gate shows; read what it
 * met from `window.earlyInput`.
 */
export async function reloadTypingEarly(page: Page): Promise<void> {
  await page.addInitScript(
    ({ selector, words }) => {
      window.earlyInput = { seen: 0, took: [] };
      const observer = new MutationObserver(() => {
        if (document.querySelector('[data-first-run-gate="open"]')) {
          observer.disconnect();
          return;
        }
        const input = document.querySelector<HTMLTextAreaElement>(selector);
        if (!input) return;
        window.earlyInput.seen += 1;
        if (input.disabled || window.earlyInput.took.length > 0) return;
        input.focus();
        document.execCommand("insertText", false, words);
        window.earlyInput.took.push(input.value);
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      observer.observe(document, { attributes: true, childList: true, subtree: true });
    },
    { selector: TASK_PROMPT_SELECTOR, words: "typed before the gate was read" },
  );
  await page.reload();
}

export async function committedStageGreeting(page: Page) {
  await expect(page.locator("[data-stage-greeting]")).toBeVisible({ timeout: 20_000 });
  const state = await page.evaluate(async () => ({
    record: await window.infinitary.app.firstRun(),
    cards: await window.infinitary.cards.list(),
  }));
  expect(state.record).toMatchObject({
    gateOpen: false,
    welcomeState: "consumed",
    greetingState: "stage",
  });
  expect(state.record.welcomeCardId).toBeUndefined();
  expect(state.cards.filter((card) => card.title === WELCOME_TITLE)).toHaveLength(0);
  return state;
}

/**
 * A new person's first crewmate started (docs/first-launch.md, "The first
 * crewmate's note"): its note is the shown card, and its Got it puts it
 * away, so the crewmate's own card arrives on an open stage. A journey that
 * signs a new profile in through the gate and starts a crewmate calls it
 * once the start shows.
 */
export async function putAwayFirstCrewmateNote(page: Page): Promise<void> {
  const note = shownCard(page, FIRST_CREWMATE_TITLE);
  await expect(note).toBeVisible();
  await noteDone(page, note).click();
  await expectNoCard(page, FIRST_CREWMATE_TITLE);
}

/**
 * Presses one of the first launch's three choices of where the first mate
 * lives (docs/first-launch.md): This computer opens the subscription chips,
 * One already running the chips that join a first mate on another computer.
 * A journey reaching either from a fresh profile presses its choice first.
 */
export async function chooseWhereFirstMateLives(
  page: Page,
  choice: "here" | "another" | "running",
): Promise<void> {
  await page.locator(`[data-first-run-gate="open"] [data-gate-choice="${choice}"]`).click();
}
