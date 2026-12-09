import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef } from "react";
import { HEADING_STYLE, META_STYLE, tabRing, useViewerFade, ViewerShell } from "./ViewerShell";

/**
 * Where a card's long text box is read whole (docs/card-authoring.md, "Long
 * text"): the log reader's twin for text the card already shows. A press on
 * a text box taller than its box opens its whole text here, over the
 * window, in a column as wide as the card and in the box's own type, so its
 * lines wrap as they do in the card, from under the header to the window's
 * foot. Every rule here is the design skill's
 * `components/cards/PictureViewer.prompt.md`, "Long text".
 *
 * The reader owns its own leaving, as the viewer does: `onClose` is called
 * once it is gone, and the caller returns focus to what opened it. It sends
 * nothing and decides nothing.
 */

export type TextReaderProps = {
  /** The words that name the text: the strip's title, else the card's. */
  title: string;
  text: string;
  /** The column's width in CSS pixels, the card's as it opened; absent, the column fills the window. */
  width?: number;
  onClose: () => void;
};

/** Lines as the text writes them, so the count is the same at any width. */
export function textLineCount(text: string): number {
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
  return trimmed.split("\n").length;
}

export function TextReader({ title, text, width, onClose }: TextReaderProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLPreElement>(null);
  const { shown, leaving, open, close } = useViewerFade(dialogRef, onClose);

  // The text takes focus at once, so the reading keys scroll it; in on the
  // frame after the first paint at opacity 0, as the picture viewer fades in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves in once, on opening
  useEffect(() => {
    (textRef.current ?? dialogRef.current)?.focus();
    open();
  }, []);

  // Esc and the Tab ring, captured at the window so they never reach the stack underneath.
  useEffect(() => {
    if (leaving) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      } else if (event.key !== "Tab" || !tabRing(event, dialogRef.current)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [leaving, close]);

  return (
    <ViewerShell
      dialogRef={dialogRef}
      label={m.uiTextReaderFrom({ title })}
      marker="data-text-reader"
      shown={shown}
      leaving={leaving}
      heading={
        <span data-text-title="" style={HEADING_STYLE}>
          {title}
        </span>
      }
      meta={
        <span data-text-lines="" style={META_STYLE}>
          {m.uiTextReaderLines({ count: textLineCount(text) })}
        </span>
      }
      closeLabel={m.uiTextReaderClose()}
      close={close}
    >
      {/* The backdrop's click is the pointer's twin of Esc, which the window
          listener above already gives the keyboard. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the backdrop, see above */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc is its key */}
      <div
        data-text-row=""
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          justifyContent: "center",
          alignItems: "flex-start",
          padding: "0 var(--space-4) var(--space-8)",
        }}
      >
        <pre
          ref={textRef}
          data-text-body=""
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region the keyboard reads
          tabIndex={0}
          style={{
            margin: 0,
            boxSizing: "border-box",
            width: width ? `${Math.round(width)}px` : "100%",
            maxWidth: "100%",
            maxHeight: "100%",
            overflow: "auto",
            padding: "var(--space-4)",
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-sm)",
            lineHeight: "var(--leading-body)",
            color: "var(--fg-1)",
            background: "var(--bg-1)",
            borderRadius: "var(--radius-s)",
            boxShadow: "var(--shadow-2)",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {text}
        </pre>
      </div>
    </ViewerShell>
  );
}
