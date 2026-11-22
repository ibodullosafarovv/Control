import XCTest
@testable import ControlCore

final class CompanionProtocolTests: XCTestCase {
    func testParsesUpsertLink() {
        let command = CompanionProtocol.parseCompanionURL(
            "control://companion?action=note.upsert&id=note-123&content=Hello%20Relay&folder=folder-1"
        )
        XCTAssertEqual(command?.action, "note.upsert")
        XCTAssertEqual(command?.note.id, "note-123")
        XCTAssertEqual(command?.note.content, "Hello Relay")
        XCTAssertEqual(command?.note.folderId, "folder-1")
    }

    func testRejectsDeleteWithoutIDAndUnknownHost() {
        XCTAssertNil(CompanionProtocol.parseCompanionURL("control://companion?action=note.delete"))
        XCTAssertNil(CompanionProtocol.parseCompanionURL("control://other?action=note.upsert&content=x"))
        XCTAssertNil(CompanionProtocol.parseCompanionURL("https://companion?action=note.upsert&content=x"))
    }

    func testRejectsControlCharactersAndOversizedNote() {
        XCTAssertNil(CompanionProtocol.parseCompanionURL("control://companion?action=note.upsert&content=bad%00bad"))
        // Multiline bodies are allowed (only NUL is rejected) — Relay notes can
        // contain markdown paragraphs.
        XCTAssertEqual(CompanionProtocol.parseCompanionURL(
            "control://companion?action=note.upsert&content=first%0Asecond"
        )?.note.content, "first\nsecond")
        let huge = String(repeating: "a", count: 20_001)
        XCTAssertNil(CompanionProtocol.parseCompanionURL("control://companion?action=note.upsert&content=\(huge)"))
    }

    func testParsesPurposeLink() {
        let request = CompanionProtocol.parsePurposeURL("control://focus?mode=Study&task=Read%20chapter")
        XCTAssertEqual(request?.modeId, "Study")
        XCTAssertEqual(request?.purpose, "Read chapter")
        XCTAssertNil(CompanionProtocol.parsePurposeURL("control://focus"))
    }

    func testRoundTripsRequestFile() throws {
        let command = CompanionNoteCommand(id: "relay-1", action: "note.upsert",
                                           note: .init(id: "note-1", content: "Body"))
        let data = try ControlJSON.encoder().encode(command)
        XCTAssertEqual(CompanionProtocol.decodeCompanionRequest(data), command)

        let request = PurposeSessionRequest(id: "url-1", modeId: "mode-study", purpose: "Essay")
        let requestData = try ControlJSON.encoder().encode(request)
        XCTAssertEqual(CompanionProtocol.decodePurposeRequest(requestData), request)
    }
}
