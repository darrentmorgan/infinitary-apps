/**
 * Trusted bridge code for a card's long text (docs/card-authoring.md, "Long
 * text"), spliced into `FRAME_BRIDGE_SCRIPT`. Once the host says it opens
 * the text reader (`read` on `keys`, carrying the button's words in the
 * captain's language), `watchReading()` gives every `<pre>` whose text is
 * taller than its box a corner button, and takes it away again when the box
 * grows to hold its text (`room`, `fitBoxes`). A press on the button, or a
 * click on the box that selected no words, posts the box's whole text and
 * the words that name it - a host strip's `[data-inf-call-title]`, else
 * none, which the host reads as the card's title. Only a trusted press
 * posts it: a body's script cannot open the reader unasked.
 */
import { FRAME_READ_TEXT_MAX, FRAME_READ_TITLE_MAX } from "./bridge";

export const FRAME_READ_SCRIPT = `  var longText = { label: "", watch: null, watched: new WeakSet(), room: 0, fitting: null };
  // A host strip's text box grows into the room the card leaves its document
  // (\`room\`): its own height plus what the document does not take, shared
  // among the boxes, so the card itself needs no scrollbar. The stylesheet
  // keeps each at 240 px or more, all it gets where no room is sent.
  var fitBoxes = function () {
    if (!longText.room || !document.body) return;
    var boxes = document.querySelectorAll(".inf-call pre");
    if (!boxes.length) return;
    var share = (longText.room - document.body.getBoundingClientRect().height) / boxes.length;
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      var style = getComputedStyle(box);
      var content = box.offsetHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0);
      var next = Math.max(0, Math.floor(content + share)) + "px";
      if (box.style.getPropertyValue("--inf-room-box") !== next) box.style.setProperty("--inf-room-box", next);
    }
  };
  var fitRoom = function (height) {
    longText.room = Math.max(0, Number(height) || 0);
    if (!longText.fitting && document.body && typeof ResizeObserver === "function") {
      longText.fitting = new ResizeObserver(function () { fitBoxes(); });
      longText.fitting.observe(document.body);
    }
    fitBoxes();
  };
  // In the box's top right, held there as it scrolls (frame stylesheet). It
  // draws only an icon, so the box's text reads and copies as written.
  var readButton = function (box) {
    var first = box.firstElementChild;
    return first && first.hasAttribute("data-inf-read-open") ? first : null;
  };
  var readTitle = function (box) {
    var strip = box.closest(".inf-call");
    var named = strip ? strip.querySelector("[data-inf-call-title]") : null;
    return named ? (named.textContent || "").replace(/\\s+/g, " ").trim().slice(0, ${FRAME_READ_TITLE_MAX}) : "";
  };
  var openReading = function (box) {
    var text = box.textContent || "";
    if (new TextEncoder().encode(text).length > ${FRAME_READ_TEXT_MAX}) return;
    post({ type: "read", text: text, title: readTitle(box) });
  };
  // A box holds more than it shows only while its text is taller than it.
  var overflowing = function (box) {
    return box.scrollHeight > box.clientHeight + 1;
  };
  var markReading = function (box) {
    var button = readButton(box);
    if (!longText.label || !overflowing(box)) {
      if (button) button.remove();
      return;
    }
    if (button) {
      button.setAttribute("aria-label", longText.label);
      button.title = longText.label;
      return;
    }
    button = document.createElement("button");
    button.type = "button";
    button.setAttribute("data-inf-read-open", "");
    button.setAttribute("aria-label", longText.label);
    button.title = longText.label;
    // Lucide maximize-2, drawn as the card's own icons are.
    button.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/></svg>';
    box.insertBefore(button, box.firstChild);
  };
  var watchReading = function () {
    if (!document.body || typeof ResizeObserver !== "function") return;
    if (!longText.watch) {
      longText.watch = new ResizeObserver(function (seen) {
        seen.forEach(function (entry) { markReading(entry.target); });
      });
      // A refresh in place can take a button away while its box keeps its
      // size, which no resize reports: every change marks the boxes again.
      new MutationObserver(function () {
        watchBoxes();
        markBoxes();
      }).observe(document.body, { childList: true, subtree: true });
    }
    watchBoxes();
    markBoxes();
  };
  var markBoxes = function () {
    var boxes = document.querySelectorAll("pre");
    for (var i = 0; i < boxes.length; i++) markReading(boxes[i]);
  };
  var watchBoxes = function () {
    var boxes = document.querySelectorAll("pre");
    for (var i = 0; i < boxes.length; i++) {
      if (longText.watched.has(boxes[i])) continue;
      longText.watched.add(boxes[i]);
      longText.watch.observe(boxes[i]);
    }
  };
  // The click the bridge's own handler hands here: true when it opened the reader.
  var readPress = function (event, selecting) {
    if (!longText.label || !event.isTrusted) return false;
    var target = event.target;
    var button = target.closest("[data-inf-read-open]");
    if (button) {
      var shown = button.closest("pre");
      if (shown) openReading(shown);
      return true;
    }
    var box = target.closest("pre");
    if (!box || !readButton(box) || target.closest("a, button, summary, label, input, select, textarea, [data-inf-action]")) return false;
    // Words the press selected stay selected; a press on the scrollbar only scrolls.
    if (selecting && String(getSelection())) return false;
    var at = box.getBoundingClientRect();
    if (event.clientX >= at.left + box.clientLeft + box.clientWidth) return false;
    openReading(box);
    return true;
  };
`;
