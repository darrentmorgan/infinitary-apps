import AVFoundation
import InfinitaryKit
import SwiftUI

/// One dictation: the microphone's samples as 16 kHz mono floats, held in memory only, up to 120 seconds, and the
/// computer's transcript of them (docs/composer.md, "Voice"). Tapping the mic toggles it; nothing is written to disk.
@MainActor @Observable final class PhoneDictation {
    enum Phase: Equatable { case idle, listening, working }

    private(set) var phase = Phase.idle
    /// A line under the box: the microphone's refusal or the computer's named failure.
    private(set) var problem: String?
    private let engine = AVAudioEngine()
    private let collected = SampleBuffer()
    private var limit: Task<Void, Never>?

    /// Starts listening, asking for the microphone the first time.
    func start() async {
        guard phase == .idle else { return }
        problem = nil
        guard await AVAudioApplication.requestRecordPermission() else {
            problem = PhoneMessages.phoneDictationMicDenied(); return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement)
            try session.setActive(true)
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(PhonePCM.sampleRate),
                                             channels: 1, interleaved: false),
                  let converter = AVAudioConverter(from: format, to: target) else { throw PhoneError.unavailable }
            collected.reset()
            let buffer = collected
            input.installTap(onBus: 0, bufferSize: 4096, format: format) { pcm, _ in
                let ratio = target.sampleRate / format.sampleRate
                guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(pcm.frameLength) * ratio) + 16) else { return }
                var given = false
                converter.convert(to: out, error: nil) { _, status in
                    if given { status.pointee = .noDataNow; return nil }
                    given = true; status.pointee = .haveData; return pcm
                }
                if let channel = out.floatChannelData?[0] { buffer.append(Array(UnsafeBufferPointer(start: channel, count: Int(out.frameLength)))) }
            }
            try engine.start()
            phase = .listening
            limit = Task { [weak self] in
                try? await Task.sleep(for: .seconds(PhonePCM.longestSeconds))
                guard !Task.isCancelled else { return }
                self?.problem = nil; self?.engine.stop()
            }
        } catch {
            problem = PhoneMessages.phoneDictationFailed()
        }
    }

    /// Stops listening and returns the computer's words, or nil with the problem set; the draft is never touched on failure.
    func finish(session: ReadOnlySession, language: String?) async -> String? {
        guard phase == .listening else { return nil }
        limit?.cancel()
        engine.inputNode.removeTap(onBus: 0); engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        let pcm = PhonePCM.int16(from: collected.take())
        phase = .working
        defer { phase = .idle }
        // Under a tenth of a second is a tap, not speech.
        guard pcm.count > PhonePCM.sampleRate / 5 else { return nil }
        do {
            switch try await session.transcribe(pcm, language: language) {
            case .text(let words): return words
            case .failure(let failure): problem = failure.words; return nil
            }
        } catch {
            problem = PhoneMessages.phoneDictationFailed(); return nil
        }
    }

    func clearProblem() { problem = nil }
}

/// The tap's thread appends and the main actor takes; the lock is the only shared state.
private final class SampleBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var samples: [Float] = []
    func append(_ more: [Float]) { lock.lock(); samples += more; lock.unlock() }
    func reset() { lock.lock(); samples = []; lock.unlock() }
    func take() -> [Float] { lock.lock(); defer { lock.unlock() }; return samples }
}

/// The mic beside the message box: shown only when the computer lists `cloud-voice` and holds a key.
struct PhoneMicButton: View {
    let session: ReadOnlySession
    let dictation: PhoneDictation
    let insert: (String) -> Void

    var body: some View {
        Button {
            Task {
                if dictation.phase == .listening {
                    if let words = await dictation.finish(session: session, language: nil) { insert(words) }
                } else { await dictation.start() }
            }
        } label: {
            Group {
                if dictation.phase == .working { ProgressView() }
                else {
                    Image(systemName: dictation.phase == .listening ? "stop.circle.fill" : "mic")
                        .foregroundStyle(dictation.phase == .listening ? PhoneTheme.accent : PhoneTheme.secondary)
                }
            }.frame(width: 44, height: 48).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(dictation.phase == .working)
        .accessibilityLabel(dictation.phase == .listening ? PhoneMessages.phoneDictationStop() : PhoneMessages.phoneDictationStart())
        .accessibilityIdentifier("dictate")
        // Command-D toggles it from a keyboard, as the Mac's key does.
        .keyboardShortcut("d", modifiers: .command)
    }
}

/// Whether the mic shows: a computer that lists the change, with a key saved on it.
extension ReadOnlySession {
    var canDictate: Bool { homeTakesCloudVoice && cloudVoice?.keySaved == true }
}

/// Settings, General → Dictation words: the word index and cleanup instructions, kept on the computer.
struct PhoneDictationWordsView: View {
    let session: ReadOnlySession
    @Environment(\.dismiss) private var dismiss
    @State private var words = ""
    @State private var cleanup = ""
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                    Text(PhoneMessages.phoneDictationWords()).font(PhoneFont.headline)
                    Text(PhoneMessages.phoneDictationWordsHelp()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    TextEditor(text: $words).frame(minHeight: 160).font(PhoneFont.callout)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .accessibilityIdentifier("dictation-words")
                    Text(PhoneMessages.phoneDictationCleanup()).font(PhoneFont.headline)
                    TextEditor(text: $cleanup).frame(minHeight: 120).font(PhoneFont.callout)
                        .accessibilityIdentifier("dictation-cleanup")
                    Button(PhoneMessages.phoneDictationCleanupReset()) { cleanup = session.cloudVoice?.defaultCleanup ?? cleanup }
                        .accessibilityIdentifier("dictation-cleanup-reset")
                    if let problem { Text(problem).foregroundStyle(PhoneTheme.warning) }
                }.padding(PhoneTheme.space4)
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(PhoneMessages.phoneDictationSave()) {
                        Task {
                            do { try await session.editCloudVoice(words: words, cleanup: cleanup); dismiss() }
                            catch { problem = PhoneMessages.phoneDictationFailed() }
                        }
                    }.disabled(!session.canChange).accessibilityIdentifier("dictation-save")
                }
            }
        }
        .onAppear {
            words = session.cloudVoice?.words ?? ""
            cleanup = session.cloudVoice?.cleanup ?? ""
        }
    }
}
