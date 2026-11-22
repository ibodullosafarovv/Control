import XCTest
@testable import ControlCore

final class ICSServiceTests: XCTestCase {
    private func block(_ configure: (inout ScheduleBlock) -> Void = { _ in }) -> ScheduleBlock {
        var block = ScheduleBlock(
            id: "ics-1", date: "2026-11-15", startTime: "09:30", endTime: "10:45",
            kind: "task", modeId: "mode-1", modeName: "Study", modeIcon: "brain",
            modeColor: "#38bdf8", workDuration: 50, breakDuration: 10,
            cycles: 1, status: "approved"
        )
        block.taskTitle = "Deep Work"
        block.location = "Home; Desk"
        block.description = "Line one\nLine two, with comma"
        configure(&block)
        return block
    }

    func testExportEmitsCalendarEnvelopeAndEvent() {
        let ics = ICSService.export(blocks: [block()])
        XCTAssertTrue(ics.hasPrefix("BEGIN:VCALENDAR\r\n"))
        XCTAssertTrue(ics.contains("VERSION:2.0"))
        XCTAssertTrue(ics.contains("BEGIN:VEVENT"))
        XCTAssertTrue(ics.contains("UID:ics-1@control.swift"))
        XCTAssertTrue(ics.contains("SUMMARY:Deep Work"))
        // Text properties escape semicolons, commas and newlines.
        XCTAssertTrue(ics.contains("LOCATION:Home\\; Desk"))
        XCTAssertTrue(ics.contains("DESCRIPTION:Line one\\nLine two\\, with comma"))
        XCTAssertTrue(ics.hasSuffix("END:VCALENDAR\r\n"))
    }

    func testRoundTripPreservesTimesTitleAndTextProperties() throws {
        let original = block()
        let ics = ICSService.export(blocks: [original])
        let imported = ICSService.importEvents(ics, modes: [])
        let first = try XCTUnwrap(imported.first)
        XCTAssertEqual(imported.count, 1)
        XCTAssertEqual(first.id, "ics-1")
        XCTAssertEqual(first.date, "2026-11-15")
        XCTAssertEqual(first.startTime, "09:30")
        XCTAssertEqual(first.endTime, "10:45")
        XCTAssertEqual(first.taskTitle, "Deep Work")
        XCTAssertEqual(first.location, "Home; Desk")
        XCTAssertEqual(first.description, "Line one\nLine two, with comma")
    }

    func testRoundTripPreservesAllDayFlag() throws {
        let original = block {
            $0.startTime = "00:00"
            $0.endTime = "23:59"
            $0.allDay = true
        }
        let ics = ICSService.export(blocks: [original])
        XCTAssertTrue(ics.contains("DTSTART;VALUE=DATE:"))
        let imported = try XCTUnwrap(ICSService.importEvents(ics, modes: []).first)
        XCTAssertEqual(imported.allDay, true)
        XCTAssertEqual(imported.date, "2026-11-15")
        XCTAssertEqual(imported.endTime, "23:59")
    }

    func testUnfoldsLongSummaryLines() throws {
        let longTitle = String(repeating: "Very long session title ", count: 8)
            .trimmingCharacters(in: .whitespaces)
        let original = block { $0.taskTitle = longTitle }
        let ics = ICSService.export(blocks: [original])
        // Folded output must contain a CRLF followed by a single space.
        XCTAssertTrue(ics.contains("\r\n "))
        let imported = try XCTUnwrap(ICSService.importEvents(ics, modes: []).first)
        XCTAssertEqual(imported.taskTitle, longTitle)
    }

    func testIgnoresMalformedEvents() {
        let ics = """
        BEGIN:VCALENDAR
        BEGIN:VEVENT
        SUMMARY:No dates
        END:VEVENT
        END:VCALENDAR
        """
        XCTAssertTrue(ICSService.importEvents(ics, modes: []).isEmpty)
    }
}
