import XCTest
@testable import ControlCore

final class CalendarGridTests: XCTestCase {
    private func makeBlock(_ configure: (inout ScheduleBlock) -> Void = { _ in }) -> ScheduleBlock {
        var block = ScheduleBlock(
            id: "b1", date: "2026-10-12", startTime: "09:00", endTime: "10:00",
            modeId: "m", modeName: "Deep Work", modeIcon: "target",
            modeColor: "#38bdf8", workDuration: 48, breakDuration: 12,
            cycles: 1, status: "approved"
        )
        configure(&block)
        return block
    }

    private func ev(_ id: String, _ start: String, _ end: String) -> CalendarGrid.TimeBlock {
        CalendarGrid.TimeBlock(id: id, startTime: start, endTime: end)
    }

    private let full = CalendarGrid.OverlapPlacement.full

    // MARK: - Time math

    func testSnapsTo15Minutes() {
        XCTAssertEqual(CalendarGrid.snap(0), 0)
        XCTAssertEqual(CalendarGrid.snap(7), 0)
        XCTAssertEqual(CalendarGrid.snap(8), 15)
        XCTAssertEqual(CalendarGrid.snap(532), 525)
        XCTAssertEqual(CalendarGrid.snap(538), 540)
        XCTAssertEqual(CalendarGrid.snap(548), 555)
    }

    func testConvertsHHMMBothWays() {
        XCTAssertEqual(CalendarGrid.minutes("09:00"), 540)
        XCTAssertEqual(CalendarGrid.minutes("23:59"), 1439)
        XCTAssertEqual(CalendarGrid.hhmm(540), "09:00")
        XCTAssertEqual(CalendarGrid.hhmm(0), "00:00")
        XCTAssertEqual(CalendarGrid.hhmm(1439), "23:59")
        XCTAssertEqual(CalendarGrid.hhmm(1440), "23:59")
        XCTAssertEqual(CalendarGrid.hhmm(-5), "00:00")
        XCTAssertTrue(CalendarGrid.wasClampedToMidnight(1440))
        XCTAssertFalse(CalendarGrid.wasClampedToMidnight(1439))
    }

    func testMapsPointerYToMinutesAndBack() {
        XCTAssertEqual(CalendarGrid.minutesSinceMidnight(clientY: 200, gridTop: 200, gridStartHour: 6), 360)
        XCTAssertEqual(CalendarGrid.minutesSinceMidnight(clientY: 268, gridTop: 200, gridStartHour: 6), 420)
        XCTAssertEqual(CalendarGrid.yForMinutes(360, gridStartHour: 6), 0)
        XCTAssertEqual(CalendarGrid.yForMinutes(420, gridStartHour: 6), 68)
        // 09:30 sits exactly halfway between the 09:00 and 10:00 rows.
        XCTAssertEqual(CalendarGrid.yForMinutes(570, gridStartHour: 6),
                       CalendarGrid.yForMinutes(540, gridStartHour: 6) + 34)
        // Round-trips through pointer coordinates.
        let y = CalendarGrid.yForMinutes(663, gridStartHour: 6)
        XCTAssertEqual(CalendarGrid.minutesSinceMidnight(clientY: y, gridTop: 0, gridStartHour: 6),
                       663, accuracy: 1e-8)
    }

    // MARK: - Move / resize / create

    func testMovesPreservingDuration() {
        let forward = CalendarGrid.moveRange(origStart: 540, origEnd: 600, deltaMinutes: 60)
        XCTAssertEqual(forward.start, 600)
        XCTAssertEqual(forward.end, 660)
        let backward = CalendarGrid.moveRange(origStart: 540, origEnd: 600, deltaMinutes: -60)
        XCTAssertEqual(backward.start, 480)
        XCTAssertEqual(backward.end, 540)
    }

    func testClampsMovesInsideTheDay() {
        let early = CalendarGrid.moveRange(origStart: 60, origEnd: 120, deltaMinutes: -500)
        XCTAssertEqual(early.start, 0)
        XCTAssertEqual(early.end, 60)
        let late = CalendarGrid.moveRange(origStart: 1380, origEnd: 1440, deltaMinutes: 500)
        XCTAssertEqual(late.start, 1380)
        XCTAssertEqual(late.end, 1440)
    }

    func testEnforcesMinimumDurations() {
        let tiny = CalendarGrid.moveRange(origStart: 540, origEnd: 545, deltaMinutes: 0)
        XCTAssertEqual(tiny.start, 540)
        XCTAssertEqual(tiny.end, 555)
        XCTAssertEqual(CalendarGrid.resizeEnd(origStart: 540, newEnd: 545), 555)
        XCTAssertEqual(CalendarGrid.resizeEnd(origStart: 540, newEnd: 900), 900)
        XCTAssertEqual(CalendarGrid.resizeEnd(origStart: 540, newEnd: 2000), 1440)
    }

    func testResizesStartWithMinimumDuration() {
        XCTAssertEqual(CalendarGrid.resizeStart(origEnd: 600, newStart: 540), 540)
        XCTAssertEqual(CalendarGrid.resizeStart(origEnd: 600, newStart: 590), 585)
        XCTAssertEqual(CalendarGrid.resizeStart(origEnd: 600, newStart: -30), 0)
        XCTAssertEqual(CalendarGrid.resizeStart(origEnd: 600, newStart: 1000), 585)
    }

    func testNormalizesCreateDragsInEitherDirection() {
        var range = CalendarGrid.createRange(anchor: 540, cursor: 660)
        XCTAssertEqual(range.start, 540)
        XCTAssertEqual(range.end, 660)
        range = CalendarGrid.createRange(anchor: 660, cursor: 540)
        XCTAssertEqual(range.start, 540)
        XCTAssertEqual(range.end, 660)
        range = CalendarGrid.createRange(anchor: 540, cursor: 545)
        XCTAssertEqual(range.start, 540)
        XCTAssertEqual(range.end, 555)
        range = CalendarGrid.createRange(anchor: 540, cursor: 540)
        XCTAssertEqual(range.start, 540)
        XCTAssertEqual(range.end, 555)
    }

    func testDetectsOverlapsHalfOpen() {
        XCTAssertTrue(CalendarGrid.rangesOverlap(540, 600, 590, 660))
        XCTAssertFalse(CalendarGrid.rangesOverlap(540, 600, 600, 660))
        XCTAssertFalse(CalendarGrid.rangesOverlap(540, 600, 500, 540))
        XCTAssertTrue(CalendarGrid.rangesOverlap(540, 600, 500, 660))
    }

    // MARK: - describeMove / applyMove

    func testDescribesMovePreservingDuration() {
        let move = CalendarGrid.describeMove(block: makeBlock(), toDate: "2026-10-12", newStartMinutes: 660)
        XCTAssertEqual(move, CalendarGrid.BlockMove(
            fromDate: "2026-10-12", toDate: "2026-10-12", blockID: "b1",
            startTime: "11:00", endTime: "12:00"
        ))
    }

    func testDescribesCrossDayMoves() {
        let move = CalendarGrid.describeMove(block: makeBlock(), toDate: "2026-10-13", newStartMinutes: 660)
        XCTAssertEqual(move.fromDate, "2026-10-12")
        XCTAssertEqual(move.toDate, "2026-10-13")
    }

    func testAppliesMoveToTargetBlockOnly() {
        let list = [
            makeBlock(),
            makeBlock { $0.id = "b2"; $0.startTime = "12:00"; $0.endTime = "13:00" },
        ]
        let next = CalendarGrid.applyMove(to: list, blockID: "b1", startTime: "11:00", endTime: "12:00")
        XCTAssertEqual(next[0].startTime, "11:00")
        XCTAssertEqual(next[0].endTime, "12:00")
        XCTAssertEqual(next[1].startTime, "12:00")
        // Input untouched.
        XCTAssertEqual(list[0].startTime, "09:00")
    }

    // MARK: - Overlap layout

    func testGivesFullWidthToNonOverlappingEvents() {
        let out = CalendarGrid.layout([ev("a", "09:00", "10:00"), ev("b", "11:00", "12:00")])
        XCTAssertEqual(out["a"], full)
        XCTAssertEqual(out["b"], full)
    }

    func testTreatsTouchingEventsAsNonOverlapping() {
        let out = CalendarGrid.layout([ev("a", "09:00", "10:00"), ev("b", "10:00", "11:00")])
        XCTAssertEqual(out["a"], full)
        XCTAssertEqual(out["b"], full)
    }

    func testPlacesSimpleOverlappingPairSideBySide() {
        let out = CalendarGrid.layout([ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30")])
        XCTAssertEqual(out["a"], .init(left: 0, width: 0.5, lane: 0, span: 1, lanes: 2))
        XCTAssertEqual(out["b"], .init(left: 0.5, width: 0.5, lane: 1, span: 1, lanes: 2))
    }

    func testClustersTransitivelyAndReusesFreedColumns() {
        let out = CalendarGrid.layout([
            ev("a", "09:00", "10:00"),
            ev("b", "09:30", "10:30"),
            ev("c", "10:00", "11:00"),
        ])
        XCTAssertEqual(out["a"], .init(left: 0, width: 0.5, lane: 0, span: 1, lanes: 2))
        XCTAssertEqual(out["b"], .init(left: 0.5, width: 0.5, lane: 1, span: 1, lanes: 2))
        XCTAssertEqual(out["c"], .init(left: 0, width: 0.5, lane: 0, span: 1, lanes: 2))
    }

    func testOpensThirdColumnOnlyForSimultaneousOverlap() {
        let out = CalendarGrid.layout([
            ev("a", "09:00", "12:00"),
            ev("b", "09:30", "10:30"),
            ev("c", "10:00", "11:00"),
        ])
        XCTAssertEqual(out["a"], .init(left: 0, width: 1.0 / 3.0, lane: 0, span: 1, lanes: 3))
        XCTAssertEqual(out["b"], .init(left: 1.0 / 3.0, width: 1.0 / 3.0, lane: 1, span: 1, lanes: 3))
        XCTAssertEqual(out["c"], .init(left: 2.0 / 3.0, width: 1.0 / 3.0, lane: 2, span: 1, lanes: 3))
    }

    func testExpandsAcrossVacatedColumn() {
        let out = CalendarGrid.layout([
            ev("e", "09:00", "10:00"),
            ev("a", "09:00", "09:30"),
            ev("c", "09:00", "09:30"),
            ev("b", "09:30", "10:00"),
        ])
        XCTAssertEqual(out["b"], .init(left: 1.0 / 3.0, width: 2.0 / 3.0, lane: 1, span: 2, lanes: 3))
        XCTAssertEqual(out["a"], .init(left: 1.0 / 3.0, width: 1.0 / 3.0, lane: 1, span: 1, lanes: 3))
        XCTAssertEqual(out["c"], .init(left: 2.0 / 3.0, width: 1.0 / 3.0, lane: 2, span: 1, lanes: 3))
        XCTAssertEqual(out["e"], .init(left: 0, width: 1.0 / 3.0, lane: 0, span: 1, lanes: 3))
    }

    func testSpringsBackToFullWidthWhenOverlappingNothing() {
        let out = CalendarGrid.layout([
            ev("a", "09:00", "09:30"),
            ev("c", "09:00", "09:15"),
            ev("d", "09:15", "09:30"),
            ev("b", "09:30", "10:00"),
        ])
        XCTAssertEqual(out["b"], full)
    }

    func testNeverLetsTimedOverlapsOverlapHorizontally() {
        let blocks = [
            ev("a", "09:00", "12:00"),
            ev("b", "09:00", "09:30"),
            ev("c", "09:15", "10:00"),
            ev("d", "10:00", "11:00"),
            ev("e", "11:00", "12:30"),
            ev("f", "12:00", "13:00"),
        ]
        let out = CalendarGrid.layout(blocks)
        for i in 0..<blocks.count {
            for j in (i + 1)..<blocks.count {
                let a = blocks[i], b = blocks[j]
                let overlapsTime = CalendarGrid.rangesOverlap(
                    CalendarGrid.minutes(a.startTime), CalendarGrid.minutes(a.endTime),
                    CalendarGrid.minutes(b.startTime), CalendarGrid.minutes(b.endTime)
                )
                guard overlapsTime, let pa = out[a.id], let pb = out[b.id] else { continue }
                let overlapsHoriz = pa.left < pb.left + pb.width - 1e-9
                    && pb.left < pa.left + pa.width - 1e-9
                XCTAssertFalse(overlapsHoriz, "\(a.id) and \(b.id) overlap both ways")
            }
        }
    }

    func testKeepsSeparateClustersIndependent() {
        let out = CalendarGrid.layout([
            ev("a", "09:00", "10:00"),
            ev("b", "09:30", "09:45"),
            ev("c", "14:00", "15:00"),
            ev("d", "14:30", "15:30"),
        ])
        XCTAssertEqual([out["a"]?.lanes, out["b"]?.lanes, out["c"]?.lanes, out["d"]?.lanes], [2, 2, 2, 2])
        XCTAssertNotEqual(out["c"]?.lane, out["d"]?.lane)
    }

    func testPointEventGetsSideColumnAndInvalidTimesFullWidth() {
        let out = CalendarGrid.layout([
            ev("zero", "09:00", "09:00"),
            ev("bad", "nope", "10:00"),
            ev("ok", "09:00", "10:00"),
        ])
        XCTAssertEqual(out["zero"], .init(left: 0.5, width: 0.5, lane: 1, span: 1, lanes: 2))
        XCTAssertEqual(out["ok"], .init(left: 0, width: 0.5, lane: 0, span: 1, lanes: 2))
        XCTAssertEqual(out["bad"], full)
    }

    func testIsDeterministicRegardlessOfInputOrder() {
        let blocks = [ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30"), ev("c", "09:45", "11:00")]
        let forward = CalendarGrid.layout(blocks)
        let backward = CalendarGrid.layout(blocks.reversed())
        XCTAssertEqual(forward, backward)
    }

    func testClustersOvernightEventsWithEvening() {
        let out = CalendarGrid.layout([
            ev("night", "22:00", "06:00"),
            ev("late", "23:00", "23:30"),
            ev("morning", "09:00", "10:00"),
        ])
        XCTAssertEqual(out["night"]?.lanes, 2)
        XCTAssertEqual(out["late"]?.lanes, 2)
        XCTAssertNotEqual(out["night"]?.lane, out["late"]?.lane)
        XCTAssertEqual(out["morning"], full)
    }

    func testSplitsSameStartEventsIntoColumns() {
        let out = CalendarGrid.layout([
            ev("a", "09:00", "10:00"),
            ev("b", "09:00", "10:30"),
        ])
        // The longer event keeps the left column.
        XCTAssertEqual(out["b"], .init(left: 0, width: 0.5, lane: 0, span: 1, lanes: 2))
        XCTAssertEqual(out["a"], .init(left: 0.5, width: 0.5, lane: 1, span: 1, lanes: 2))
    }

    func testSplitsSameStartTriplesIntoThirds() {
        let out = CalendarGrid.layout([
            ev("a", "09:00", "10:00"),
            ev("b", "09:00", "10:00"),
            ev("c", "09:00", "10:00"),
        ])
        XCTAssertEqual(Set([out["a"]?.lane, out["b"]?.lane, out["c"]?.lane]), Set([0, 1, 2]))
        XCTAssertEqual(out["a"]?.lanes, 3)
        XCTAssertEqual(out["a"]?.width ?? 0, 1.0 / 3.0, accuracy: 1e-8)
    }

    func testIdenticalPointEventsGetDistinctLanes() {
        let out = CalendarGrid.layout([
            ev("p1", "09:00", "09:00"),
            ev("p2", "09:00", "09:00"),
        ])
        XCTAssertEqual(out["p1"]?.lanes, 2)
        XCTAssertNotEqual(out["p1"]?.lane, out["p2"]?.lane)
    }

    // MARK: - nextSharedHorizon

    func testFindsNextLaterEventInSameColumn() {
        let blocks = [ev("a", "09:00", "09:15"), ev("b", "09:15", "09:30")]
        let out = CalendarGrid.layout(blocks)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "a", blocks: blocks, placements: out), 9 * 60 + 15)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "b", blocks: blocks, placements: out), 24 * 60)
    }

    func testIgnoresEventsInDifferentHorizontalColumn() {
        let blocks = [ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30")]
        let out = CalendarGrid.layout(blocks)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "a", blocks: blocks, placements: out), 24 * 60)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "b", blocks: blocks, placements: out), 24 * 60)
    }

    func testCapsAgainstNearestLaterNeighbour() {
        let blocks = [ev("a", "09:00", "09:15"), ev("b", "09:15", "09:30"), ev("c", "09:30", "09:45")]
        let out = CalendarGrid.layout(blocks)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "a", blocks: blocks, placements: out), 9 * 60 + 15)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "b", blocks: blocks, placements: out), 9 * 60 + 30)
        XCTAssertEqual(CalendarGrid.nextSharedHorizon(blockID: "c", blocks: blocks, placements: out), 24 * 60)
    }

    // MARK: - makeCopy

    func testMakeCopyStripsIdentityAndGoogleLinkage() {
        let source = makeBlock {
            $0.id = "orig"
            $0.googleCalendarEventId = "g1"
            $0.googleEventETag = "\"e\""
            $0.googleCalendarId = "primary"
            $0.googleRaw = "{}"
            $0.createdAt = "2020-01-01T00:00:00.000Z"
            $0.updatedAt = "2020-01-01T00:00:00.000Z"
            $0.originTemplate = "Daily SAT"
            $0.controlMode = false
        }
        let copy = CalendarGrid.makeCopy(block: source, toDate: "2026-10-13",
                                         startTime: "14:00", endTime: "15:00", id: "copy-1")
        XCTAssertEqual(copy.id, "copy-1")
        XCTAssertEqual(copy.date, "2026-10-13")
        XCTAssertEqual(copy.startTime, "14:00")
        XCTAssertEqual(copy.modeName, "Deep Work")
        XCTAssertEqual(copy.status, "approved")
        XCTAssertEqual(copy.source, "control")
        // Template prefs travel; sync linkage must not.
        XCTAssertEqual(copy.originTemplate, "Daily SAT")
        XCTAssertEqual(copy.controlMode, false)
        XCTAssertNil(copy.googleCalendarEventId)
        XCTAssertNil(copy.googleEventETag)
        XCTAssertNil(copy.googleCalendarId)
        XCTAssertNil(copy.googleRaw)
        XCTAssertNil(copy.createdAt)
        XCTAssertNil(copy.updatedAt)
        XCTAssertEqual(source.id, "orig")
    }
}
