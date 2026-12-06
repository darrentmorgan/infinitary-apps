import type { CloudVoiceView } from "@shared/cloudVoice";
import * as m from "@shared/i18n/messages.generated";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../design";
import { SettingRow } from "./settingRows";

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
  const [view, setView] = useState<CloudVoiceView | null>(null);
  const [key, setKey] = useState("");
  const [words, setWords] = useState("");
  const [cleanup, setCleanup] = useState("");
  const [error, setError] = useState<string | null>(null);

  const take = useCallback((next: CloudVoiceView) => {
    setView(next);
    setWords(next.words);
    setCleanup(next.cleanup);
  }, []);
  useEffect(() => {
    void window.infinitary.settings
      .getCloudVoice()
      .then(take)
      .catch(() => {});
  }, [take]);

  const run = (write: () => Promise<CloudVoiceView>) =>
    write().then(
      (next) => {
        setError(null);
        take(next);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );

  return (
    <>
      <SettingRow
        id="cloud-voice-key"
        title={m.settingsDictationKey()}
        error={error}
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
              void run(() => window.infinitary.settings.setCloudVoiceKey(key)).then(() =>
                setKey(""),
              );
            }}
          >
            <input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              aria-label={m.settingsDictationKey()}
              style={{ ...AREA_STYLE, minHeight: 0, width: "11rem" }}
            />
            <Button variant="primary" size="sm" type="submit" disabled={!key.trim()}>
              {m.settingsDictationKeySave()}
            </Button>
            {view?.keySaved && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void run(() => window.infinitary.settings.setCloudVoiceKey(""))}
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
        control={
          <Button
            variant="secondary"
            size="sm"
            disabled={!view || words === view.words}
            onClick={() => void run(() => window.infinitary.settings.editCloudVoice({ words }))}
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
        control={
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              variant="secondary"
              size="sm"
              disabled={!view || cleanup === view.defaultCleanup}
              onClick={() =>
                void run(() => window.infinitary.settings.editCloudVoice({ cleanup: "" }))
              }
            >
              {m.settingsDictationCleanupReset()}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!view || cleanup === view.cleanup}
              onClick={() => void run(() => window.infinitary.settings.editCloudVoice({ cleanup }))}
            >
              {m.settingsDictationWordsSave()}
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
