import AVFoundation
import InfinitaryKit
import SwiftUI

/// One dictation: the microphone's samples as 16 kHz mono floats, held in memory only, up to 120 seconds, and the
/// computer's transcript of them (docs/composer.md, "Voice"). A tap toggles it and holding the mic talks while held;
/// nothing is written to disk.
@MainActor @Observable final class PhoneDictation {
    enum Phase: Equatable { case idle, starting, listening, working }

    private(set) var phase = Phase.idle
    /// A line under the box: the microphone's refusal or the computer's named failure.
    private(set) var problem: String?
    /// Whether the line is the microphone's refusal, which offers Open Settings.
    private(set) var micRefused = false
    private let engine = AVAudioEngine()
    private let collected = SampleBuffer()
    private var limit: Task<Void, Never>?

    /// Starts listening, asking for the microphone the first time. At the 120-second ceiling `atLimit` runs, which
    /// transcribes what was said, as the Mac's dictation does.
    func start(atLimit: @escaping @MainActor () async -> Void) async {
        guard phase == .idle else { return }
        problem = nil; micRefused = false
        // Set before the permission await so a second tap cannot start a second recording behind the prompt.
        phase = .starting
        guard await AVAudioApplication.requestRecordPermission() else {
            if phase == .starting { phase = .idle; micRefused = true; problem = PhoneMessages.phoneDictationMicDenied() }
            return
        }
        // A field that left the screen behind the first prompt cancelled this start: record nothing.
        guard phase == .starting else { return }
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
            input.installTap(onBus: 0, bufferSize: 4096, format: format, block: Self.tap(converter, from: format, to: target, into: buffer))
            try engine.start()
            phase = .listening
            limit = Task {
                try? await Task.sleep(for: .seconds(PhonePCM.longestSeconds))
                guard !Task.isCancelled else { return }
                // finish() releases the recording, which cancels `limit`; this task is the one sending, so it
                // lets go first or the send is refused as cancelled and the recording is dropped.
                limit = nil
                await atLimit()
            }
        } catch {
            release()
            problem = PhoneMessages.phoneDictationFailed()
        }
    }

    /// Built outside the main actor on purpose: a closure written inside this class inherits its isolation, and the
    /// audio thread that calls it then traps on the main-actor check.
    private nonisolated static func tap(_ converter: AVAudioConverter, from format: AVAudioFormat, to target: AVAudioFormat,
                                        into buffer: SampleBuffer) -> @Sendable (AVAudioPCMBuffer, AVAudioTime) -> Void {
        nonisolated(unsafe) let converter = converter
        return { pcm, _ in
            let ratio = target.sampleRate / format.sampleRate
            guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(pcm.frameLength) * ratio) + 16) else { return }
            var given = false
            converter.convert(to: out, error: nil) { _, status in
                if given { status.pointee = .noDataNow; return nil }
                given = true; status.pointee = .haveData; return pcm
            }
            if let channel = out.floatChannelData?[0] { buffer.append(Array(UnsafeBufferPointer(start: channel, count: Int(out.frameLength)))) }
        }
    }

    /// Stops listening and returns the computer's words, or nil with the problem set; the draft is never touched on failure.
    func finish(session: ReadOnlySession) async -> String? {
        guard phase == .listening else { return nil }
        let pcm = PhonePCM.int16(from: collected.take())
        release()
        phase = .working
        defer { phase = .idle }
        // Under a tenth of a second is a tap, not speech.
        guard pcm.count > PhonePCM.sampleRate / 5 else { return nil }
        do {
            switch try await session.transcribe(pcm) {
            case .text(let words): return words
            case .failure(let failure): problem = failure.words; return nil
            }
        } catch {
            problem = (error as? PhoneError)?.errorDescription ?? PhoneMessages.phoneDictationFailed(); return nil
        }
    }

    /// Drops a recording nobody will transcribe, such as one under a view that left the screen.
    func cancel() {
        guard phase == .listening || phase == .starting else { return }
        release()
        phase = .idle
    }

    /// Ends the capture and gives the microphone back, whichever way the recording ended.
    private func release() {
        limit?.cancel(); limit = nil
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        if phase == .starting { phase = .idle }
    }

    func clearProblem() { problem = nil; micRefused = false }
}

/// The tap's thread appends and the main actor takes; the lock is the only shared state.
private final class SampleBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var samples: [Float] = []
    func append(_ more: [Float]) { lock.lock(); samples += more; lock.unlock() }
    func reset() { lock.lock(); samples = []; lock.unlock() }
    func take() -> [Float] { lock.lock(); defer { lock.unlock() }; return samples }
}

/// The mic beside the message box: shown only when the computer lists `cloud-voice` and holds a key. A short press
/// toggles listening; holding it talks while held. `shortcut` gives Command-D to the one field that has focus.
struct PhoneMicButton: View {
    let session: ReadOnlySession
    let dictation: PhoneDictation
    let shortcut: Bool
    let insert: (String) -> Void
    @State private var pressedAt: Date?
    @State private var began = false
    @State private var releasedHold = false
    /// A press this long is a hold: the recording ends at release.
    private static let holdSeconds = 0.4

    private func stopAndInsert() async {
        if let words = await dictation.finish(session: session) { insert(words) }
    }

    private func begin() async {
        await dictation.start { await stopAndInsert() }
        if releasedHold, dictation.phase == .listening { await stopAndInsert() }
    }

    private func toggle() {
        Task { if dictation.phase == .listening { await stopAndInsert() } else { await begin() } }
    }

    var body: some View {
        Group {
            if dictation.phase == .working || dictation.phase == .starting { ProgressView() }
            else {
                Image(systemName: dictation.phase == .listening ? "stop.circle.fill" : "mic")
                    .foregroundStyle(dictation.phase == .listening ? PhoneTheme.accent : PhoneTheme.secondary)
            }
        }
        .frame(width: 44, height: 48).contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 0)
            .onChanged { _ in
                guard pressedAt == nil, dictation.phase == .idle || dictation.phase == .listening else { return }
                pressedAt = Date(); releasedHold = false
                began = dictation.phase == .idle
                if began { Task { await begin() } }
            }
            .onEnded { _ in
                defer { pressedAt = nil }
                guard let pressedAt else { return }
                let held = Date().timeIntervalSince(pressedAt) >= Self.holdSeconds
                if began {
                    guard held else { return }
                    releasedHold = true
                    if dictation.phase == .listening { Task { await stopAndInsert() } }
                } else if dictation.phase == .listening {
                    Task { await stopAndInsert() }
                }
            })
        .accessibilityElement().accessibilityAddTraits(.isButton)
        .accessibilityLabel(dictation.phase == .listening ? PhoneMessages.phoneDictationStop() : PhoneMessages.phoneDictationStart())
        .accessibilityAction { toggle() }
        .accessibilityIdentifier("dictate")
        .background {
            // The keyboard's way in, held by the focused field's mic alone so two mics never claim one key.
            Button("", action: toggle)
                .keyboardShortcut(shortcut ? KeyboardShortcut("d", modifiers: .command) : nil)
                .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
        }
        .onDisappear { dictation.cancel() }
    }
}

/// The line under a field that dictates: the microphone's refusal, with the way to the iPhone's Settings, or the
/// computer's named failure.
struct PhoneDictationProblem: View {
    let dictation: PhoneDictation
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let words = dictation.problem {
            VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                Text(words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                    .accessibilityIdentifier("dictation-problem")
                if dictation.micRefused {
                    Button(PhoneMessages.phoneDictationOpenSettings()) {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }.font(PhoneFont.caption).accessibilityIdentifier("dictation-open-settings")
                }
            }
        }
    }
}

/// Whether the mic shows: a computer that lists the change, with a key saved on it, that this phone may change.
extension ReadOnlySession {
    var canDictate: Bool { homeTakesCloudVoice && cloudVoice?.keySaved == true && canChange }
}

/// Settings, General → Dictation words: the word index and cleanup instructions, kept on the computer.
struct PhoneDictationWordsView: View {
    let session: ReadOnlySession
    @Environment(\.dismiss) private var dismiss
    @State private var words = ""
    @State private var cleanup = ""
    /// What the computer held when the drafts were filled; a field equal to it is not sent.
    @State private var savedWords = ""
    @State private var savedCleanup = ""
    @State private var problem: String?

    private var wordsBreak: PhoneWordIndex.Break? { PhoneWordIndex.limitBreak(words) }

    /// A draft takes the computer's text only while it still equals what it was filled from, so typing made while
    /// the reading was in flight is kept; what the computer holds is always the new baseline for what is sent.
    private func fill() {
        let heldWords = session.cloudVoice?.words ?? "", heldCleanup = session.cloudVoice?.cleanup ?? ""
        if words == savedWords { words = heldWords }
        if cleanup == savedCleanup { cleanup = heldCleanup }
        savedWords = heldWords
        savedCleanup = heldCleanup
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                    Text(PhoneMessages.phoneDictationWords()).font(PhoneFont.headline)
                    Text(session.cloudVoice?.keySaved == true ? PhoneMessages.phoneDictationKeySaved() : PhoneMessages.phoneDictationKeyMissing())
                        .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier("dictation-key-status")
                    Text(PhoneMessages.phoneDictationWordsHelp()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    TextEditor(text: $words).font(PhoneFont.callout).phoneEditorSurface(minHeight: 160)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .accessibilityIdentifier("dictation-words")
                    if let wordsBreak {
                        Text(PhoneWordIndex.words(for: wordsBreak)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                            .accessibilityIdentifier("dictation-words-limit")
                    }
                    Text(PhoneMessages.phoneDictationCleanup()).font(PhoneFont.headline)
                    TextEditor(text: $cleanup).font(PhoneFont.callout).phoneEditorSurface(minHeight: 180)
                        .accessibilityIdentifier("dictation-cleanup")
                    Button(PhoneMessages.phoneDictationCleanupReset()) { cleanup = session.cloudVoice?.defaultCleanup ?? cleanup }
                        .font(PhoneFont.callout).foregroundStyle(PhoneTheme.accent)
                        .accessibilityIdentifier("dictation-cleanup-reset")
                    if let problem { Text(problem).foregroundStyle(PhoneTheme.warning) }
                }.padding(PhoneTheme.space4)
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(PhoneMessages.phoneDictationSave()) {
                        Task {
                            do {
                                try await session.editCloudVoice(words: words == savedWords ? nil : words,
                                                                 cleanup: cleanup == savedCleanup ? nil : cleanup)
                                dismiss()
                            } catch { problem = (error as? PhoneError)?.errorDescription ?? PhoneMessages.phoneDictationFailed() }
                        }
                    }.disabled(!session.canChange || wordsBreak != nil)
                    .opacity(!session.canChange || wordsBreak != nil ? 0.35 : 1).accessibilityIdentifier("dictation-save")
                }
            }
        }
        .onAppear { fill() }
        .font(PhoneFont.body).foregroundStyle(PhoneTheme.text).tint(PhoneTheme.accent)
        .presentationDragIndicator(.visible).phoneSheetSurface()
        // The reading from the computer lands after the sheet opens: fill from it, so a stale copy is never saved over it.
        .task { await session.refreshCloudVoice(); fill() }
    }
}
