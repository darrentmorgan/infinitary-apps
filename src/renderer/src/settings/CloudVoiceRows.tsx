import type { CloudVoiceView } from "@shared/cloudVoice";
import * as m from "@shared/i18n/messages.generated";
import { indexLimitBreak, WORD_INDEX_MAX_WORDS } from "@shared/wordIndex";
import { useEffect, useState } from "react";
import { Button, Input } from "../design";
import { SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

const AREA_STYLE = {
  width: "100%",
  minHeight: "6rem",
  boxSizing: "border-box",
  font: "var(--font-mono)",
  color: "var(--fg-1)",
  background: "var(--bg-1)",
  border: "1px solid var(--line-1)",
  borderRadius: "var(--radius-2)",
  padding: "var(--space-2)",
} as const;

/**
 * Dictation through OpenAI (docs/composer.md, "Voice"): the key, which stays
 * on this computer, and the word index and cleanup instructions both the
 * phone and this window edit. The key field is write-only: the window learns
 * only whether one is saved.
 */
export function CloudVoiceRows() {
  const save = useSettingSave(() => window.infinitary.settings.getCloudVoice());
  const view: CloudVoiceView | null = save.value;
  const [key, setKey] = useState("");
  const [words, setWords] = useState("");
  const [cleanup, setCleanup] = useState("");
  const { refresh } = save;

  useEffect(() => {
    void refresh();
  }, [refresh]);
  // A saved index or instructions, from this window or a phone's edit, becomes
  // the draft; a refused save re-reads the same text and leaves the draft alone.
  const savedWords = view?.words;
  const savedCleanup = view?.cleanup;
  useEffect(() => {
    if (savedWords !== undefined) setWords(savedWords);
  }, [savedWords]);
  useEffect(() => {
    if (savedCleanup !== undefined) setCleanup(savedCleanup);
  }, [savedCleanup]);
  // A phone may have edited them while Settings stayed open.
  useEffect(() => {
    const again = () => void refresh();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [refresh]);
  const wordsBreak = indexLimitBreak(words);

  // A refusal shows under the row that asked, once.
  const [asked, setAsked] = useState<"key" | "words" | "cleanup">("key");
  const write = (row: typeof asked, change: () => Promise<CloudVoiceView>) => {
    setAsked(row);
    return save.save(change);
  };

  return (
    <>
      <SettingRow
        id="cloud-voice-key"
        title={m.settingsDictationKey()}
        error={asked === "key" ? save.error : null}
        description={
          view?.keySaved
            ? `${m.settingsDictationKeySaved()} ${m.settingsDictationKeyHelp()}`
            : m.settingsDictationKeyHelp()
        }
        control={
          <form
            style={{ display: "flex", gap: "var(--space-2)", alignItems: "center" }}
            onSubmit={(event) => {
              event.preventDefault();
              if (!key.trim()) return;
              void write("key", () => window.infinitary.settings.setCloudVoiceKey(key)).then(
                (saved) => {
                  if (saved) setKey("");
                },
              );
            }}
          >
            <Input
              // Write-only: the field starts empty every time, and no call
              // this component can make returns the stored key.
              type="password"
              mono
              autoComplete="off"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              aria-label={m.settingsDictationKey()}
              style={{ width: "11rem" }}
            />
            <Button variant="primary" size="sm" type="submit" disabled={!key.trim()}>
              {m.settingsDictationKeySave()}
            </Button>
            {view?.keySaved && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void write("key", () => window.infinitary.settings.setCloudVoiceKey(""))
                }
              >
                {m.settingsDictationKeyRemove()}
              </Button>
            )}
          </form>
        }
      />
      <SettingRow
        id="cloud-voice-words"
        title={m.settingsDictationWords()}
        description={m.settingsDictationWordsHelp()}
        error={
          wordsBreak
            ? wordsBreak.reason === "count"
              ? m.settingsDictationLimitCount({ count: String(WORD_INDEX_MAX_WORDS) })
              : m.settingsDictationLimitLine({ line: String(wordsBreak.line) })
            : asked === "words"
              ? save.error
              : null
        }
        control={
          <Button
            variant="secondary"
            size="sm"
            disabled={!view || words === view.words || wordsBreak !== null}
            onClick={() =>
              void write("words", () => window.infinitary.settings.editCloudVoice({ words }))
            }
          >
            {m.settingsDictationWordsSave()}
          </Button>
        }
        below={
          <textarea
            aria-label={m.settingsDictationWords()}
            value={words}
            onChange={(event) => setWords(event.target.value)}
            spellCheck={false}
            style={AREA_STYLE}
          />
        }
      />
      <SettingRow
        id="cloud-voice-cleanup"
        title={m.settingsDictationCleanup()}
        description=""
        error={asked === "cleanup" ? save.error : null}
        control={
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              variant="secondary"
              size="sm"
              disabled={!view || cleanup === view.defaultCleanup}
              onClick={() =>
                void write("cleanup", () =>
                  window.infinitary.settings.editCloudVoice({ cleanup: "" }),
                )
              }
            >
              {m.settingsDictationCleanupReset()}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!view || cleanup === view.cleanup}
              onClick={() =>
                void write("cleanup", () => window.infinitary.settings.editCloudVoice({ cleanup }))
              }
            >
              {m.settingsDictationCleanupSave()}
            </Button>
          </div>
        }
        below={
          <textarea
            aria-label={m.settingsDictationCleanup()}
            value={cleanup}
            onChange={(event) => setCleanup(event.target.value)}
            style={AREA_STYLE}
          />
        }
      />
    </>
  );
}
