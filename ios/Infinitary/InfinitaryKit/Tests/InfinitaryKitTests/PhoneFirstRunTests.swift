import Foundation
import Testing
@testable import InfinitaryKit

@Suite("PhoneFirstRun")
struct PhoneFirstRunTests {
    @Test("decodes stage greeting state and evaluates visibility invariant across all combinations")
    func stageGreetingInvariant() throws {
        let json = #"{"gateOpen":false,"greetingState":"stage","firstTurnAt":null,"welcomedAt":1000}"#
        let decoded = try JSONDecoder().decode(PhoneFirstRun.self, from: Data(json.utf8))
        #expect(decoded.showsStageGreeting)

        for gateOpen in [false, true] {
            for greetingState: String? in [nil, "stage", "other"] {
                for firstTurnAt: Double? in [nil, 1234] {
                    let record = PhoneFirstRun(gateOpen: gateOpen, greetingState: greetingState, firstTurnAt: firstTurnAt)
                    let expected = !gateOpen && greetingState == "stage" && firstTurnAt == nil
                    #expect(record.showsStageGreeting == expected)
                }
            }
        }
    }
}
