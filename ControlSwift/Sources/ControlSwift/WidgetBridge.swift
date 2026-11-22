import Foundation
import ControlCore

/// Publishes a small, stable snapshot for the native macOS WidgetKit extension.
///
/// Schema version 1 is shared with `macos/ControlWidgets/Sources/Shared/
/// WidgetModels.swift` and the Electron bridge (`electron/widgetBridge.ts`).
/// Both apps write the same file so the installed widgets keep working after a
/// switch between the React and native builds.
enum WidgetBridge {
    static let schemaVersion = 1

    private struct Session: Codable {
        var active: Bool
        var modeName: String
        var modeColor: String
        var phase: String
        var phaseLabel: String
        var isPaused: Bool
        var endsAt: Double?
        var remainingSeconds: Int
        var currentCycle: Int
        var totalCycles: Int
        var currentTask: String?

        static let idle = Session(active: false, modeName: "", modeColor: "#8e8e93", phase: "idle",
                                  phaseLabel: "Idle", isPaused: false, endsAt: nil, remainingSeconds: 0,
                                  currentCycle: 0, totalCycles: 0, currentTask: nil)
    }

    private struct Block: Codable {
        var id: String
        var title: String
        var startTime: String
        var endTime: String
        var modeName: String
        var color: String
        var status: String
    }

    private struct Stats: Codable {
        var focusMinutesToday: Int
        var cyclesToday: Int
        var sessionsToday: Int
        var streakDays: Int
    }

    private struct NoteSnapshot: Codable {
        var text: String
        var updatedAt: String
        var taskTitle: String?
    }

    private struct State: Codable {
        var schemaVersion: Int
        var updatedAt: String
        var name: String
        var session: Session
        var today: Today
        var stats: Stats
        var note: NoteSnapshot?
    }

    private struct Today: Codable {
        var date: String
        var blocks: [Block]
    }

    private static let phaseLabels = [
        "work": "Focus", "short_break": "Short Break", "long_break": "Long Break", "chill": "Chill"
    ]

    private static var primaryURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".control-app", isDirectory: true)
            .appendingPathComponent("widget-state.json")
    }

    private static var containerURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Containers/com.control.widgets.ControlWidgets/Data", isDirectory: true)
            .appendingPathComponent("widget-state.json")
    }

    private static var lastSignature: String?

    /// Best-effort publish. Widgets must never affect app behaviour.
    static func publish(_ data: ControlData, force: Bool = false) {
        let state = build(data)
        let stable = State(schemaVersion: state.schemaVersion, updatedAt: "", name: state.name,
                           session: state.session, today: state.today, stats: state.stats, note: state.note)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let stableData = try? encoder.encode(stable),
              let signature = String(data: stableData, encoding: .utf8) else { return }
        if !force, signature == lastSignature, FileManager.default.fileExists(atPath: primaryURL.path) { return }
        guard let bytes = try? ControlJSON.encoder(pretty: true).encode(state) else { return }
        guard write(bytes, to: primaryURL) else { return }
        lastSignature = signature
        // The extension is sandboxed. Mirror into its container only when macOS
        // has already created it (creating it by hand breaks container metadata).
        let containerDirectory = containerURL.deletingLastPathComponent()
        if FileManager.default.fileExists(atPath: containerDirectory.path) {
            _ = write(bytes, to: containerURL)
        }
    }

    private static func write(_ bytes: Data, to url: URL) -> Bool {
        let directory = url.deletingLastPathComponent()
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let temporary = directory.appendingPathComponent(".widget-state.\(UUID().uuidString).tmp")
            try bytes.write(to: temporary, options: .atomic)
            if FileManager.default.fileExists(atPath: url.path) {
                try FileManager.default.removeItem(at: url)
            }
            try FileManager.default.moveItem(at: temporary, to: url)
            return true
        } catch {
            return false
        }
    }

    private static func build(_ data: ControlData) -> State {
        let today = ControlJSON.localDayKey()
        var session = Session.idle
        if let active = data.activeSession {
            let remaining = active.remainingSeconds()
            let endsAt: Double? = active.isPaused
                ? nil
                : active.phaseStartTime + Double(active.phaseDurationSeconds + active.totalPauseSecondsThisPhase) * 1000
            let task = data.task(id: active.activeTaskId)
                ?? active.taskIds.lazy.compactMap { data.task(id: $0) }.first { !$0.completed }
            session = Session(active: true,
                              modeName: active.modeName.isEmpty ? "Control" : active.modeName,
                              modeColor: active.modeColor.isEmpty ? "#8e8e93" : active.modeColor,
                              phase: active.phase,
                              phaseLabel: phaseLabels[active.phase] ?? "Focus",
                              isPaused: active.isPaused,
                              endsAt: endsAt,
                              remainingSeconds: remaining,
                              currentCycle: active.currentCycle,
                              totalCycles: active.totalCycles,
                              currentTask: task?.title)
        }
        let blocks = (data.plans[today]?.blocks ?? [])
            .filter { $0.allDay != true }
            .sorted { $0.startTime < $1.startTime }
            .map { block in
                Block(id: block.id,
                      title: block.taskTitle?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
                          ? block.taskTitle!
                          : (block.modeName.isEmpty ? "Planned block" : block.modeName),
                      startTime: block.startTime, endTime: block.endTime,
                      modeName: block.modeName,
                      color: block.modeColor.isEmpty ? "#8e8e93" : block.modeColor,
                      status: block.status.isEmpty ? "proposed" : block.status)
            }
        let stats = buildStats(data, today: today)
        let note = data.notes
            .sorted { $0.updatedAt > $1.updatedAt }
            .first { !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .map { NoteSnapshot(text: String($0.content.trimmingCharacters(in: .whitespacesAndNewlines).prefix(280)),
                                updatedAt: ControlJSON.isoString($0.updatedAt),
                                taskTitle: $0.taskTitle) }
        return State(schemaVersion: schemaVersion, updatedAt: ControlJSON.isoString(Date()),
                     name: data.settings.userName.trimmingCharacters(in: .whitespacesAndNewlines),
                     session: session, today: Today(date: today, blocks: blocks), stats: stats, note: note)
    }

    private static func buildStats(_ data: ControlData, today: String) -> Stats {
        let counted = data.sessions.filter(\.countTowardStats)
        var focus = 0
        var cycles = 0
        var sessionsToday = 0
        var activeDays = Set<String>()
        for session in counted {
            let day = ControlJSON.localDayKey(session.startTime)
            if session.actualWorkMinutes > 0 || session.completedCycles > 0 { activeDays.insert(day) }
            if day == today {
                focus += session.actualWorkMinutes
                cycles += session.completedCycles
                sessionsToday += 1
            }
        }
        if let active = data.activeSession, active.countTowardStats {
            focus += active.accumulatedWorkSeconds / 60
            cycles += active.completedCyclesCount
            if active.accumulatedWorkSeconds >= 60 { activeDays.insert(today) }
        }
        var streak = 0
        var cursor = ControlJSON.parseDay(today) ?? Date()
        if !activeDays.contains(today) {
            cursor = Calendar.current.date(byAdding: .day, value: -1, to: cursor) ?? cursor
        }
        while activeDays.contains(ControlJSON.localDayKey(cursor)) {
            streak += 1
            guard let previous = Calendar.current.date(byAdding: .day, value: -1, to: cursor) else { break }
            cursor = previous
        }
        return Stats(focusMinutesToday: max(0, focus), cyclesToday: max(0, cycles),
                     sessionsToday: sessionsToday, streakDays: streak)
    }
}
