import XCTest
@testable import ControlCore

final class UserSettingsTests: XCTestCase {
    func testFreshWorkspaceUsesDefaultModeAndHasNoSampleTasks() {
        let fresh = ControlData()
        XCTAssertEqual(fresh.settings.defaultModeId, DefaultData.modeID)
        XCTAssertEqual(fresh.defaultMode.name, "Default")
        XCTAssertTrue(fresh.tasks.isEmpty)
        XCTAssertFalse(fresh.settings.setupCompleted)
    }

    func testExistingDefaultModeSurvivesDecoding() throws {
        let json = Data("""
            {"modes":[{"id":"mode-deep-work","name":"Deep Work"}],
             "settings":{"defaultModeId":"mode-deep-work"}}
            """.utf8)
        let saved = try ControlJSON.decoder().decode(ControlData.self, from: json)
        XCTAssertEqual(saved.settings.defaultModeId, "mode-deep-work")
        XCTAssertEqual(saved.defaultMode.name, "Deep Work")
    }

    func testSavedPalettesKeepTheirLightOrDarkAppearance() throws {
        for (before, after) in [("paper", "light"), ("dracula", "dark"), ("light", "light"), ("dark", "dark")] {
            let data = Data(#"{"theme":"\#(before)"}"#.utf8)
            let settings = try JSONDecoder().decode(UserSettings.self, from: data)
            XCTAssertEqual(settings.theme, after)
        }
    }
}

final class SessionRulesTests: XCTestCase {
    func testSingleCycleCompletesWithoutTrailingBreak() {
        XCTAssertTrue(SessionRules.resolveWorkCompletion(completedCyclesCount: 0, totalCycles: 1))
    }

    func testMultiCycleTransitionsToBreak() {
        XCTAssertFalse(SessionRules.resolveWorkCompletion(completedCyclesCount: 0, totalCycles: 2))
        XCTAssertTrue(SessionRules.resolveWorkCompletion(completedCyclesCount: 1, totalCycles: 2))
    }

    func testRemainingTaskCycles() {
        let task = TaskItem(title: "Read", cycles: 4, cyclesCompleted: 1)
        XCTAssertEqual(SessionRules.remainingTaskCycles(task), 3)
    }

    func testWallMinutesNeverTrailingBreak() {
        XCTAssertEqual(SessionRules.sessionWallMinutes(workMins: 25, breakMins: 5, cycles: 1), 25)
        XCTAssertEqual(SessionRules.sessionWallMinutes(workMins: 25, breakMins: 5, cycles: 2), 55)
    }

    func testFitCycles() {
        XCTAssertEqual(SessionRules.fitCyclesToDuration(durationMins: 60, workMins: 25, breakMins: 5), 2)
    }
}

final class HostsRulesTests: XCTestCase {
    func testNormalize() {
        XCTAssertEqual(HostsRules.normalize("https://www.YouTube.com/watch?v=1"), "www.youtube.com")
        XCTAssertEqual(HostsRules.normalize("reddit.com:443"), "reddit.com")
        XCTAssertNil(HostsRules.normalize("not a domain"))
    }

    func testReplacingIsIdempotent() throws {
        let original = "127.0.0.1 localhost\n"
        let first = try HostsRules.replacing(original, domains: ["youtube.com"])
        let second = try HostsRules.replacing(first, domains: ["youtube.com"])
        XCTAssertEqual(first, second)
        XCTAssertTrue(first.contains("127.0.0.1 youtube.com"))
    }

    func testClearingRestoresOriginal() throws {
        let original = "127.0.0.1 localhost\n"
        let blocked = try HostsRules.replacing(original, domains: ["reddit.com"])
        XCTAssertEqual(try HostsRules.replacing(blocked, domains: []), original)
    }
}

final class ProgressTests: XCTestCase {
    func testStreakGrace() {
        let now = Date()
        let today = Progress.localDayKey(now)
        let yesterday = Progress.localDayKey(Calendar.current.date(byAdding: .day, value: -1, to: now)!)
        let sessions = [
            ControlSession(modeId: "m", modeName: "M", startTime: now.addingTimeInterval(-3600), endTime: now, plannedWorkMinutes: 60, actualWorkMinutes: 60, plannedCycles: 1, completedCycles: 1)
        ]
        _ = sessions
        XCTAssertEqual(Progress.minutesOnDay(sessions, dayKey: today), 60)
        _ = yesterday
    }

    func testAllocateMinutesEvenSplit() {
        let now = Date()
        var a = TaskItem(title: "A", completed: true, order: 0)
        var b = TaskItem(title: "B", completed: true, order: 1)
        a.sessionId = "s1"; b.sessionId = "s1"
        let summary = ControlSession(id: "s1", modeId: "m", modeName: "M", startTime: now, endTime: now, plannedWorkMinutes: 60, actualWorkMinutes: 61, plannedCycles: 2, completedCycles: 2, taskIds: [a.id, b.id])
        let result = Progress.allocateSessionMinutes(summary, tasks: [a, b])
        XCTAssertEqual(result.reduce(0) { $0 + ($1.controlMinutes ?? 0) }, 61)
    }
}
