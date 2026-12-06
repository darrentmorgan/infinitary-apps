import Foundation
import Testing
@testable import InfinitaryKit

// Intent: INA-13's plan, part 1 and 7 - the phone sends 16 kHz mono 16-bit audio, at most 120 s, and reads
// the computer's named failures.
struct PhoneCloudVoiceTests {
    @Test func packsSamplesAsLittleEndianInt16() {
        let data = PhonePCM.int16(from: [0, 1, -1, 2, -0.5])
        #expect(Array(data) == [0x00, 0x00, 0xFF, 0x7F, 0x01, 0x80, 0xFF, 0x7F, 0x00, 0xC0])
    }

    @Test func dropsAnythingPastOneHundredTwentySeconds() {
        let data = PhonePCM.int16(from: Array(repeating: 0.25, count: 16_000 * 121))
        #expect(data.count == 16_000 * 120 * 2)
    }

    @Test func readsWordsAndEachFailure() throws {
        let decoder = JSONDecoder()
        let said = try decoder.decode(PhoneTranscript.self, from: Data(#"{"ok":true,"text":"Ask Claude Code"}"#.utf8))
        #expect(said == .text("Ask Claude Code"))
        for (reason, failure) in [("no-key", PhoneDictationFailure.noKey), ("rejected-key", .rejectedKey),
                                  ("rate-limit", .rateLimit), ("offline", .offline), ("failed", .failed)] {
            let body = Data(#"{"ok":false,"reason":"\#(reason)"}"#.utf8)
            #expect(try decoder.decode(PhoneTranscript.self, from: body) == .failure(failure))
        }
    }

    // Intent: the plan's limits - 100 words, 8 forms, 50 characters each, no duplicates - named by line before a save.
    @Test func namesTheLineThatBreaksAWordLimit() {
        #expect(PhoneWordIndex.limitBreak("Claude Code: cloud code\nInfinitary") == nil)
        #expect(PhoneWordIndex.limitBreak("A: a\nB: " + (0...8).map { "f\($0)" }.joined(separator: ", ")) == .line(2))
        #expect(PhoneWordIndex.limitBreak("Word: " + String(repeating: "x", count: 51)) == .line(1))
        #expect(PhoneWordIndex.limitBreak("Word: " + String(repeating: "x", count: 50)) == nil)
        // 26 emoji are 26 characters but 52 UTF-16 units: the computer refuses them, so the phone names the line.
        #expect(PhoneWordIndex.limitBreak("Word: " + String(repeating: "😀", count: 26)) == .line(1))
        #expect(PhoneWordIndex.limitBreak("Claude: a\nOther\nclaude: b") == .line(3))
        #expect(PhoneWordIndex.limitBreak((0..<101).map { "W\($0)" }.joined(separator: "\n")) == .count)
    }
}
