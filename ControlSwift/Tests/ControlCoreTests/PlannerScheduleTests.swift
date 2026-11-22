import XCTest
@testable import ControlCore

final class PlannerScheduleTests: XCTestCase {
    func testSequentialSessionsUseDurationsAndBreakDefaults() {
        let items = PlannerSchedule.parse("""
        ## Study {{subject}}
        - Duration: 1h30m
        - Mode: {{mode}}
        ## Break
        - Duration: 15m
        """, start: "09:00", defaultDuration: nil)
        XCTAssertEqual(items.map(\.start), ["09:00", "10:30"])
        XCTAssertEqual(items.map(\.end), ["10:30", "10:45"])
        XCTAssertEqual(items[0].mode, "{{mode}}")
        XCTAssertEqual(items[1].kind, "event")
        XCTAssertFalse(items[1].timer)
    }

    func testMissingOrInvalidDurationAndMidnightOverflowAreNotClamped() {
        for duration in ["", "15garbage", "999999999999999999999999999999h"] {
            let items = PlannerSchedule.parse("## Work\n- Duration: \(duration)", start: "09:00", defaultDuration: nil)
            XCTAssertEqual(items[0].end, "")
        }
        let items = PlannerSchedule.parse("## Work\n- Duration: 90m", start: "23:00", defaultDuration: nil)
        XCTAssertEqual(items[0].end, "")
    }

    func testAbsoluteTimesAndCreateFalse() {
        let items = PlannerSchedule.parse("""
        # Meeting
        ## Time
        10:00–11:00
        ## Event
        # Skip
        ## Time
        12:00–13:00
        ## Task
        Create: false
        """, start: "09:00", defaultDuration: nil)
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items[0].start, "10:00")
        XCTAssertEqual(items[0].end, "11:00")
        XCTAssertEqual(items[0].kind, "event")
    }
    func testSessionMetadataAndVariableSubstitutionReachBlocks() {
        let parsed = PlannerSchedule.parseDetailed("""
        ## Study {{ subject }}
        - Duration: 30m
        - Mode: {{mode}}
        - Count: 75 questions
        - Control Mode: yes
        - Timer: off
        - [ ] Review {{topic}}
        - Custom: retain this
        """, start: "09:00", defaultDuration: nil)
        XCTAssertTrue(parsed.errors.isEmpty, "\(parsed.errors)")
        let mode = StudyMode(id: "focus", name: "Focus", workDuration: 30)
        let generated = PlannerSchedule.generate(items: parsed.items, date: "2026-11-13", templateName: "Study", values: ["subject": "Math", "topic": "algebra", "mode": "Focus"], modes: [mode])
        XCTAssertTrue(generated.errors.isEmpty)
        let block = generated.blocks[0]
        XCTAssertEqual(block.modeName, "Study Math")
        XCTAssertEqual(block.description, "75 questions · Review algebra · Custom: retain this")
        XCTAssertEqual(block.controlMode, true)
        XCTAssertEqual(block.timerEnabled, false)
        XCTAssertEqual(block.status, "approved")
        XCTAssertTrue(generated.warnings.contains { $0.contains("dense") })
    }

    func testValidationReportsMalformedSessionFields() {
        for line in ["Duration: nonsense", "Timer: perhaps", "Control Mode: perhaps", "Type: nap", "Count: several", "Questions: -1"] {
            let parsed = PlannerSchedule.parseDetailed("## Work\n- Duration: 30m\n- " + line, start: "09:00", defaultDuration: nil)
            XCTAssertFalse(parsed.errors.isEmpty, "Expected validation error for \(line)")
        }
        XCTAssertFalse(PlannerSchedule.parseDetailed("## Work\n- Duration: 30m", start: "bad", defaultDuration: nil).errors.isEmpty)
    }

    func testFlexValidationKindsNotesAndModeResolution() {
        let parsed = PlannerSchedule.parseDetailed("""
        # {{date}} Meeting
        ## Time
        10:00–11:00
        ## Event
        Location: Room 1
        ## Notes
        Talk about {{ subject }}
        Second line
        # Work
        ## Time
        Start: 11:00
        End: 12:00
        ## Blocking
        Mode: {Focus}
        """, start: "09:00", defaultDuration: nil)
        XCTAssertTrue(parsed.errors.isEmpty, "\(parsed.errors)")
        let mode = StudyMode(id: "focus", name: "Focus")
        let result = PlannerSchedule.generate(items: parsed.items, date: "2026-11-13", templateName: "Flex", values: ["subject": "plans"], modes: [mode])
        XCTAssertTrue(result.errors.isEmpty, "\(result.errors)")
        XCTAssertEqual(result.blocks.map(\.kind), ["event", "task"])
        XCTAssertEqual(result.blocks[0].modeName, "2026-11-13 Meeting")
        XCTAssertEqual(result.blocks[0].description, "Location: Room 1 · Talk about plans\nSecond line")
        XCTAssertEqual(result.blocks[0].breakDuration, 0)
        XCTAssertEqual(result.blocks[1].modeId, "focus")
        let unknown = PlannerSchedule.generate(items: parsed.items, date: "2026-11-13", templateName: "Flex", values: [:], modes: [])
        XCTAssertTrue(unknown.blocks.isEmpty)
        XCTAssertFalse(unknown.errors.isEmpty)
    }

    func testBreakTitlesAndFallbackWarnings() {
        for title in ["Break", "Rest — 10 min", "Lunch Break"] { XCTAssertTrue(PlannerSchedule.isBreakTitle(title, flex: true)) }
        XCTAssertFalse(PlannerSchedule.isBreakTitle("Break down 50 problems", flex: true))
        let parsed = PlannerSchedule.parseDetailed("## Work\n- Duration: 25m\n- Mode: Missing\n- Preserved: custom", start: "09:00", defaultDuration: nil)
        let mode = StudyMode(id: "default", name: "Default", isDefault: true, workDuration: 60)
        let existing = ScheduleBlock(date: "2026-11-13", startTime: "09:00", endTime: "10:00")
        var previous = existing; previous.originTemplate = "Study"
        let result = PlannerSchedule.generate(items: parsed.items, date: "2026-11-13", templateName: "Study", values: [:], modes: [mode], existing: [previous])
        XCTAssertEqual(result.blocks[0].modeId, "default")
        XCTAssertGreaterThanOrEqual(result.warnings.count, 4)
    }
    func testDayNoteMergePreservesUnrelatedContentAndReplacesOldSection() {
        var block = ScheduleBlock(date: "2026-11-13", startTime: "09:00", endTime: "09:30", modeName: "Study")
        block.description = "10 questions"
        let existing = "---\ntype: control-day\n---\n\n# Day\n\n- [x] Keep me\n\n## Generated Schedule — Old (2026-11-13)\n- old\n## Journal\nKeep this text\n"
        let merged = PlannerSchedule.mergeDaySchedule(existing: existing, date: "2026-11-13", title: "New", blocks: [block])
        XCTAssertTrue(merged.contains("- [x] Keep me"))
        XCTAssertTrue(merged.contains("- 09:00–09:30 · Study (10 questions)"))
        XCTAssertTrue(merged.contains("## Journal\nKeep this text"))
        XCTAssertFalse(merged.contains("- old"))
        let created = PlannerSchedule.mergeDaySchedule(existing: "", date: "2026-11-13", title: "New", blocks: [block])
        XCTAssertTrue(created.hasPrefix("---\ntype: control-day\ndate: 2026-11-13\n---"))
    }
    func testIncompleteH1EntriesUseFlexValidationAndDisabledEntriesAreIgnored() {
        let incomplete = PlannerSchedule.parseDetailed("# Work\n## Blocking\nMode: {Focus}", start: "09:00", defaultDuration: nil)
        XCTAssertTrue(incomplete.items.first?.flex == true)
        XCTAssertTrue(incomplete.errors.contains { $0.contains("Time") })
        let disabled = PlannerSchedule.parseDetailed("# Draft\n## Task\nCreate: false\n# Meeting\n## Event\n## Time\n09:00–10:00", start: "09:00", defaultDuration: nil)
        XCTAssertEqual(disabled.items.count, 1)
        XCTAssertTrue(disabled.errors.isEmpty, "\(disabled.errors)")
    }
}
