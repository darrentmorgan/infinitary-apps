import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initAttachmentsDir, keepFiles } from "../attachments";
import { prepareComposerTurn } from "../composerTurn";
import { ATTACHED_FILE_FIRSTMATE_HINT, withoutFirstmateHint } from "../overflow";
import { AskStore } from "../storage/askStore";
import { openDatabase } from "../storage/db";
import { askFiles } from "../storage/sentFiles";
import { keepCarried } from "./cardSubmissionValue";
import { CrewBrief } from "./crewBrief";
import { HANDOVER_UPDATE_REFUSAL, handOverFiles } from "./pictureHandover";
import { renderWake, withAttachmentsKept, withHandedNamed } from "./wakes";

describe("any file attached to a message (INF-8893 part 1)", () => {
  it("prepareComposerTurn keeps private copies, adds [attached file: name, size] + firstmate hint without local path, and keeps receipt clean", () => {
    const dir = scratchDir("infinitary-any-file-turn-");
    initAttachmentsDir(join(dir, "attachments"));
    const pdf = Buffer.from("%PDF-1.7\n%sample-bytes-12345");
    const turn = prepareComposerTurn({
      text: "Summarize this PDF",
      attachedFiles: [{ name: "report.pdf", data: pdf.toString("base64") }],
    });
    expect(turn.messageFiles).toHaveLength(1);
    expect(turn.messageFiles[0]?.kind).toBe("file");
    expect(turn.text).toContain(`[attached file: report.pdf, ${pdf.length} B]`);
    expect(turn.text).toContain(ATTACHED_FILE_FIRSTMATE_HINT);
    expect(turn.text).not.toContain(turn.messageFiles[0]?.path ?? "missing");
    expect(turn.receipt).toBe("Summarize this PDF");
    expect(withoutFirstmateHint(turn.text)).not.toContain(ATTACHED_FILE_FIRSTMATE_HINT);
  });

  it("AskStore keeps kind 'file' in images_json, skips it in picturesOf, and exposes it in messageFiles and Files you sent", () => {
    const dir = scratchDir("infinitary-any-file-ask-");
    initAttachmentsDir(join(dir, "attachments"));
    const db = openDatabase(join(dir, "db"));
    try {
      const asks = new AskStore(db);
      const specBytes = Buffer.from("%PDF-1.7\x00\x01");
      const [kept] = keepFiles(randomUUID(), [
        { name: "spec.pdf", data: specBytes.toString("base64") },
      ]);
      if (!kept) throw new Error("no kept file");
      asks.insert({
        id: "ask-file-1",
        at: 1_000,
        text: "Read this\n\n[attached file: spec.pdf, 11 B]",
        images: [],
        attachments: [],
        messageFiles: [kept],
        hintTaskId: null,
        taskId: null,
        attachedVia: null,
        attachedAt: null,
        turnState: "open",
        delivery: "pending",
        deliveryFacts: { entries: [], receipt: "Read this" },
        noticeCardId: null,
        followed: true,
        continues: null,
        answerCardId: null,
        acceptedAt: null,
        answeredAt: null,
        crewmateAskedAt: null,
      });
      const row = asks.get("ask-file-1");
      expect(row?.images).toEqual([]);
      expect(row?.attachments).toEqual([]);
      expect(row?.messageFiles).toEqual([kept]);
      const rawJson = (
        db.prepare("SELECT images_json FROM captain_asks WHERE id = ?").get("ask-file-1") as {
          images_json: string | null;
        }
      ).images_json;
      expect(askFiles(rawJson)).toEqual([{ name: "spec.pdf", bytes: specBytes.length }]);
    } finally {
      db.close();
    }
  });

  it("keepCarried stores kept copies for card choices and populates sentFiles and keptFiles", () => {
    const dir = scratchDir("infinitary-any-file-choice-");
    initAttachmentsDir(join(dir, "attachments"));
    const deckBytes = Buffer.from("%PDF-1.7\x00");
    const carried = keepCarried({
      attachedFiles: [{ name: "deck.pdf", data: deckBytes.toString("base64") }],
    });
    expect(carried.record.sentFiles).toEqual([{ name: "deck.pdf", bytes: deckBytes.length }]);
    expect(carried.record.keptFiles).toHaveLength(1);
    expect(carried.record.keptFiles?.[0]?.kind).toBe("file");
    expect(carried.record.files).toContain(`[attached file: deck.pdf, ${deckBytes.length} B]`);
    expect(carried.record.files).toContain(ATTACHED_FILE_FIRSTMATE_HINT);
  });

  it("CrewBrief delivers kind 'file' copies with name, size, and path, reports gone copies plainly, and refuses computers that cannot receive handed files", async () => {
    const dir = scratchDir("infinitary-any-file-brief-");
    initAttachmentsDir(join(dir, "attachments"));
    const budgetBytes = Buffer.from("%PDF-1.7\x00\x02\x03");
    const [kept] = keepFiles(randomUUID(), [
      { name: "budget.pdf", data: budgetBytes.toString("base64") },
    ]);
    if (!kept) throw new Error("no kept");
    const delivered: Array<{ path: string; name: string; sha256: string }> = [];
    const makeBrief = (machine: string, takesHandover = true) =>
      new CrewBrief(
        {
          tasks: {
            get: () => undefined,
            graph: { discoveredOrigins: () => [], replacedPredecessors: () => [] },
            capture: { pictures: () => [], messageFiles: () => [] },
          } as unknown as ConstructorParameters<typeof CrewBrief>[0]["tasks"],
          machines: {
            sourceFile: true,
            takesHandover: () => takesHandover,
          } as unknown as ConstructorParameters<typeof CrewBrief>[0]["machines"],
        } as ConstructorParameters<typeof CrewBrief>[0],
        {
          cards: {} as never,
          machineOf: () => machine,
          deliverHandover: async (_taskId, path, name, sha256) => {
            delivered.push({ path, name, sha256 });
            return { file: name, path: `/handover/${name}` };
          },
          knowledgeFor: () => undefined,
          backendOf: () => undefined,
        },
      );

    // Works identically on home machine ("local") and work machine ("mac-mini-1").
    for (const machine of ["local", "mac-mini-1"]) {
      const result = await makeBrief(machine, true).briefPictures("t1", [], [kept]);
      expect(result.section).toContain(
        `Attached file budget.pdf (${budgetBytes.length} B): /handover/budget.pdf (copy in your hand-over folder).`,
      );
    }
    expect(delivered).toHaveLength(2);

    // Refuses a work computer that cannot receive handed files.
    await expect(makeBrief("old-work", false).briefPictures("t1", [], [kept])).rejects.toThrow(
      HANDOVER_UPDATE_REFUSAL,
    );

    // Gone copy is said plainly rather than crashing or pretending it arrived.
    rmSync(kept.path);
    const goneResult = await makeBrief("local", true).briefPictures("t1", [], [kept]);
    expect(goneResult.section).toContain(
      `Attached file budget.pdf (${budgetBytes.length} B): its saved copy is gone or changed and could not be delivered.`,
    );
  });

  it("steer handover delivers attached files and renders delivered and missing file lines on attachments-kept", async () => {
    const dir = scratchDir("infinitary-any-file-steer-");
    initAttachmentsDir(join(dir, "attachments"));
    const [okFile, goneFile] = keepFiles(randomUUID(), [
      { name: "ok.pdf", data: Buffer.from("%PDF-ok").toString("base64") },
      { name: "gone.pdf", data: Buffer.from("%PDF-gone").toString("base64") },
    ]);
    if (!okFile || !goneFile) throw new Error("missing kept");
    writeFileSync(goneFile.path, "tampered");

    const deliver = vi.fn(async (_path: string, name: string) => `/handover/${name}`);
    const result = await handOverFiles({ receives: true, deliver }, [okFile, goneFile]);
    expect(result.handed).toEqual([{ name: "ok.pdf", bytes: 7, path: "/handover/ok.pdf" }]);
    expect(result.missing).toEqual([{ name: "gone.pdf", bytes: 9 }]);

    const pending = withAttachmentsKept("Check these files", [], 0, 0, { pendingFiles: 2 });
    const revised = withHandedNamed(pending, [], 0, {
      handedFiles: result.handed,
      missingFiles: result.missing,
    });
    const rendered = renderWake(revised);
    expect(rendered).toContain(
      "Attached file ok.pdf (7 B): /handover/ok.pdf (copy in your hand-over folder).",
    );
    expect(rendered).toContain(
      "Attached file gone.pdf (9 B): its saved copy is gone or changed and could not be delivered.",
    );
  });
});
