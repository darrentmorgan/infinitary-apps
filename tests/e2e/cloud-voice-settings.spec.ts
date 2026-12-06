import { statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { launchApp } from "./launch";
import { settingRow } from "./settings";

// Intent: INA-13's approved plan - the key and the word index are set in Settings → General on the
// computer, the key stays in a file only its owner reads, a broken limit names its line and keeps the
// draft, and the Mac's own dictation words come back with the index applied. The OpenAI request itself
// is covered against a stand-in server in src/core/voice/cloudVoice.test.ts.
test("saves a dictation key and word index in Settings, names a limit line and applies the index", async () => {
  test.setTimeout(120_000);
  const launched = await launchApp();
  try {
    const { page, userDataDir } = launched;
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "General", exact: true }).click();

    const keyRow = settingRow(page, "cloud-voice-key");
    await keyRow.getByLabel("OpenAI key").fill("sk-disposable-journey-key");
    await keyRow.getByRole("button", { name: "Save key" }).click();
    await expect(keyRow).toContainText(m.settingsDictationKeySaved());
    await expect(keyRow.getByLabel("OpenAI key")).toHaveValue("");
    const keyFile = join(userDataDir, "voice-cloud", "openai-key");
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(statSync(join(userDataDir, "voice-cloud")).mode & 0o777).toBe(0o700);

    const wordsRow = settingRow(page, "cloud-voice-words");
    const words = wordsRow.getByLabel("Dictation words");
    await words.fill("Infinitary: in finitary\nClaude Code: cloud code");
    await wordsRow.getByRole("button", { name: "Save words" }).click();
    await expect
      .poll(() =>
        page.evaluate(async () => (await window.infinitary.settings.getCloudVoice()).words),
      )
      .toBe("Infinitary: in finitary\nClaude Code: cloud code");

    await words.fill("Infinitary: in finitary\ninfinitary: other");
    await expect(wordsRow).toContainText(m.settingsDictationLimitLine({ line: "2" }));
    await expect(wordsRow.getByRole("button", { name: "Save words" })).toBeDisabled();
    await expect(words).toHaveValue("Infinitary: in finitary\ninfinitary: other");

    await words.fill("Infinitary: in finitary\nClaude Code: cloud code");
    const said = await page.evaluate(() =>
      window.infinitary.settings.tidyDictation("ask cloud code about in finitary"),
    );
    expect(said).toBe("ask Claude Code about Infinitary");
  } finally {
    await launched.close();
  }
});
