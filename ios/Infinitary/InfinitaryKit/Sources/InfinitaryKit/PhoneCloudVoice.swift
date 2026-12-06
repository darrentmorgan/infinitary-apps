import Foundation

/// The computer's OpenAI dictation as the phone reads it (`inf:voice:cloud:get`): whether a key is saved there, and the
/// word index and cleanup instructions the phone edits. The key itself never leaves the computer.
public struct PhoneCloudVoice: Decodable, Sendable, Equatable {
    public let keySaved: Bool
    public let words: String
    public let cleanup: String
    public let defaultCleanup: String
}

/// Why a recording came back with no words (`inf:voice:cloud:transcribe`); the draft is kept either way.
public enum PhoneDictationFailure: String, Sendable, Equatable {
    case noKey = "no-key", rejectedKey = "rejected-key", rateLimit = "rate-limit", offline, failed

    public var words: String {
        switch self {
        case .noKey: PhoneMessages.phoneDictationNoKey()
        case .rejectedKey: PhoneMessages.phoneDictationRejectedKey()
        case .rateLimit: PhoneMessages.phoneDictationRateLimit()
        case .offline: PhoneMessages.phoneDictationOffline()
        case .failed: PhoneMessages.phoneDictationFailed()
        }
    }
}

public enum PhoneTranscript: Decodable, Sendable, Equatable {
    case text(String)
    case failure(PhoneDictationFailure)

    private enum Keys: String, CodingKey { case ok, text, reason }

    public init(from decoder: Decoder) throws {
        let keys = try decoder.container(keyedBy: Keys.self)
        if try keys.decode(Bool.self, forKey: .ok) {
            self = .text(try keys.decode(String.self, forKey: .text))
        } else {
            self = .failure(PhoneDictationFailure(rawValue: try keys.decode(String.self, forKey: .reason)) ?? .failed)
        }
    }
}

/// What the recorder hands the computer: 16 kHz mono 16-bit little-endian samples, at most 120 seconds.
public enum PhonePCM {
    public static let sampleRate = 16_000
    public static let longestSeconds = 120

    /// Samples in -1...1 as 16-bit little-endian bytes; anything past `longestSeconds` is dropped.
    public static func int16(from samples: [Float]) -> Data {
        var data = Data(capacity: min(samples.count, sampleRate * longestSeconds) * 2)
        for sample in samples.prefix(sampleRate * longestSeconds) {
            let value = Int16((max(-1, min(1, sample)) * Float(Int16.max)).rounded())
            withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
        }
        return data
    }
}

/// What the phone knows of the computer's OpenAI dictation, kept apart so the session file does not grow.
@MainActor @Observable public final class PhoneCloudDictation {
    /// Whether the computer lists `cloud-voice` (docs/composer.md, "OpenAI dictation and the word index").
    public internal(set) var homeLists = false
    /// Whether a key is saved there, and the word index and cleanup instructions it holds.
    public internal(set) var reading: PhoneCloudVoice?
}

extension ReadOnlySession {
    public var homeTakesCloudVoice: Bool { dictation.homeLists }
    public var cloudVoice: PhoneCloudVoice? { dictation.reading }

    /// Reads the computer's dictation at each welcome: whether it has a key, and the word index.
    func readCloudVoice() {
        guard homeTakesCloudVoice, contact == "in-reach" else { return }
        Task { [weak self] in
            guard let value = try? await self?.request(.cloudVoice, as: PhoneCloudVoice.self), let self,
                  self.homeTakesCloudVoice else { return }
            self.dictation.reading = value
        }
    }

    /// Saves the word index and cleanup instructions on the computer, which answers with its own reading of both.
    /// Only the fields given go, so a field the person did not touch never overwrites a newer one from the computer.
    public func editCloudVoice(words: String?, cleanup: String?) async throws {
        var edit: [String: String] = [:]
        if let words { edit["words"] = words }
        if let cleanup { edit["cleanup"] = cleanup }
        dictation.reading = try await request(.cloudVoiceEdit, args: [edit], as: PhoneCloudVoice.self)
    }

    /// One recording, 16 kHz mono 16-bit PCM, to the computer; its words come back, or why there are none.
    public func transcribe(_ pcm: Data) async throws -> PhoneTranscript {
        try await request(.cloudVoiceTranscribe, args: [["pcm": pcm.base64EncodedString()]], as: PhoneTranscript.self, waits: false)
    }

    /// Reads the computer's key status and word index again, for a screen that shows them.
    public func refreshCloudVoice() async {
        guard homeTakesCloudVoice, contact == "in-reach",
              let value = try? await request(.cloudVoice, as: PhoneCloudVoice.self) else { return }
        dictation.reading = value
    }
}

/// The word index's limits (docs/composer.md, "OpenAI dictation and the word index"), checked before a save so the
/// person is told which line to fix; the computer refuses the same texts, so the limits come from its owner and
/// lengths count UTF-16 units as it does.
public enum PhoneWordIndex {
    public static let maxWords = PhoneLimits.indexWords, maxForms = PhoneLimits.indexForms
    public static let maxEntryCharacters = PhoneLimits.indexEntryChars

    public enum Break: Equatable, Sendable { case count, line(Int) }

    /// The first limit the text breaks, or nil.
    public static func limitBreak(_ text: String) -> Break? {
        var seen = Set<String>(), words = 0
        for (at, line) in text.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "\n" || $0 == "\r\n" }).enumerated() {
            let parts = line.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
            let word = parts[0].trimmingCharacters(in: .whitespaces)
            if word.isEmpty { continue }
            words += 1
            if words > maxWords { return .count }
            let forms = parts.count > 1
                ? parts[1].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } : []
            if !seen.insert(word.lowercased()).inserted || forms.count > maxForms
                || ([word] + forms).contains(where: { $0.utf16.count > maxEntryCharacters }) { return .line(at + 1) }
        }
        return nil
    }

    /// The words that name a limit break, in the person's language.
    public static func words(for broke: Break) -> String {
        switch broke {
        case .count: PhoneMessages.phoneDictationLimitCount(count: String(maxWords))
        case .line(let at): PhoneMessages.phoneDictationLimitLine(line: String(at))
        }
    }
}
