import { fileSizeWords } from "@shared/attachments";

/** A picture delivered into a task's hand-over folder, by its name and its path there (`pictureHandover.ts`). */
export type HandedPicture = { name: string; path: string };

/** A non-text or >5 MB file delivered into a task's hand-over folder, by name, size and path. */
export type HandedFile = { name: string; bytes: number; path: string };

/** An attached file whose kept copy was gone or changed and could not be delivered. */
export type MissingFile = { name: string; bytes: number };

/**
 * The lines under a steer's words naming attached files delivered to the hand-over folder,
 * and any whose kept copy was gone or changed. Served to a model, so English.
 */
export function handedFilesLines(
  handed: readonly HandedFile[],
  missing: readonly MissingFile[] = [],
): string {
  // i18n-exempt: served to a model, never shown to a person
  const lines = [
    ...handed.map(
      (file) =>
        `Attached file ${file.name} (${fileSizeWords(file.bytes)}): ${file.path} (copy in your hand-over folder).`,
    ),
    ...missing.map(
      (file) =>
        `Attached file ${file.name} (${fileSizeWords(file.bytes)}): its saved copy is gone or changed and could not be delivered. Say so plainly and ask the captain to send it again rather than answer without it.`,
    ),
  ];
  return lines.join("\n");
}

/** The line under a steer's words while its attached files are still crossing. Served to a model, so English. */
export function pendingFilesLine(count: number): string {
  // i18n-exempt: served to a model, never shown to a person
  return count === 1
    ? "This message carried 1 attached file; it did not reach your hand-over folder. Ask for it if you need it."
    : `This message carried ${count} attached files; they did not reach your hand-over folder. Ask for them if you need them.`;
}

/** The line under a steer's words when attached files will be delivered by the task's brief at start. Served to a model, so English. */
export function briefedFilesLine(count: number): string {
  // i18n-exempt: served to a model, never shown to a person
  return count === 1
    ? "This message carries 1 attached file. Your brief names it by its path in your hand-over folder."
    : `This message carries ${count} attached files. Your brief names each by its path in your hand-over folder.`;
}

/**
 * The lines under a steer's words naming the pictures that did not ride
 * with it. Served to a model, so English.
 */
export function handedPicturesLines(handed: readonly HandedPicture[]): string {
  if (handed.length === 0) return "";
  // i18n-exempt: served to a model, never shown to a person
  const more = handed.length === 1 ? "1 more picture" : `${handed.length} more pictures`;
  return [
    `This message carries ${more} than ride with it. A copy of each is in your hand-over folder; open it by its path:`,
    ...handed.map((picture) => `- ${picture.name}: ${picture.path}`),
  ].join("\n");
}

/**
 * The line under a steer's words for its pictures past those that ride that are not in the
 * hand-over folder: while they cross, what stays true if they never arrive, and after, the ones
 * that did not, below the lines naming those that did (`afterHanded`). Served to a model, so English.
 */
export function pendingPicturesLine(count: number, afterHanded = false): string {
  // i18n-exempt: served to a model, never shown to a person
  return afterHanded
    ? `${count === 1 ? "1 more of its pictures" : `${count} more of its pictures`} did not reach your hand-over folder. Ask for them if you need them.`
    : `This message carried ${count === 1 ? "1 more picture" : `${count} more pictures`} than ride with it; they did not reach your hand-over folder. Ask for them if you need them.`;
}

/**
 * The line under a steer's words for its pictures past those that ride, left to the brief of a
 * task not yet placed for its start, which delivers each where it starts. Served to a model, so English.
 */
export function briefedPicturesLine(count: number): string {
  // i18n-exempt: served to a model, never shown to a person
  return `This message carries ${count === 1 ? "1 more picture" : `${count} more pictures`} than ride with it. Your brief's pictures section names each by its path in your hand-over folder.`;
}

/**
 * The line under the captain's words in the first mate's copy of a message
 * that carried more pictures than ride with it. The first mate has no file
 * reads, and a crewmate started or steered from the message gets every
 * picture (`pictureHandover.ts`), so this line is the rule's one home in what
 * the first mate is served; the vocative keeps it harmless when it rides on
 * into a crewmate's brief. Served to a model, so English.
 */
export function morePicturesFirstmateHint(more: number): string {
  // i18n-exempt: served to a model, never shown to a person
  const pictures = more === 1 ? "1 more picture" : `${more} more pictures`;
  return `[First mate: ${pictures} came with this message than reached you. If the ask needs them, start or steer a crewmate from this message; it gets every picture. Do not ask for them again.]`;
}

/** The same line under a choice's pictures, which no crewmate is started or steered from. */
export function morePicturesOnChoiceHint(more: number): string {
  // i18n-exempt: served to a model, never shown to a person
  const pictures = more === 1 ? "1 more picture" : `${more} more pictures`;
  return `[First mate: ${pictures} came with this choice than reached you; the card's record keeps every one.]`;
}
