import Foundation

// MARK: - React snapshot import

/// Accepts a React Control `data.json` snapshot. Unknown fields are ignored,
/// but every collection is validated before anything is imported.
public struct ReactSnapshot {
    public let raw: Data
    public let root: [String: Any]

    public init(data: Data) throws {
        guard data.count <= 64 * 1024 * 1024 else {
            throw ControlError.invalid("Snapshot exceeds 64 MB.")
        }
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              root["tasks"] is [[String: Any]],
              root["modes"] is [[String: Any]],
              root["settings"] is [String: Any],
              root["plans"] is [String: Any] else {
            throw ControlError.invalid("Choose a React Control data.json snapshot.")
        }
        for key in ["tasks", "modes", "notes", "sessions"] {
            if let value = root[key], !(value is [[String: Any]]) {
                throw ControlError.invalid("Invalid \(key) collection.")
            }
            let rows = root[key] as? [[String: Any]] ?? []
            let ids = rows.compactMap { $0["id"] as? String }
            guard ids.count == rows.count, ids.allSatisfy({ !$0.isEmpty }), Set(ids).count == ids.count else {
                throw ControlError.invalid("Missing or duplicate IDs in \(key).")
            }
        }
        self.raw = data
        self.root = root
    }

    public func decode() throws -> ControlData {
        try ControlJSON.decoder().decode(ControlData.self, from: raw)
    }

    public static func date(_ value: Any?) -> Date? {
        guard let text = value as? String else { return nil }
        return ControlJSON.parseDate(text)
    }
}

public enum SnapshotMerge {
    /// Merge a decoded snapshot into native data. Existing records win on ID.
    public static func merge(_ snapshot: ControlData, into native: inout ControlData) -> (addedTasks: Int, addedSessions: Int, addedBlocks: Int, addedNotes: Int) {
        var addedTasks = 0, addedSessions = 0, addedBlocks = 0, addedNotes = 0
        let taskIDs = Set(native.tasks.map(\.id))
        for task in snapshot.tasks where !taskIDs.contains(task.id) {
            native.tasks.append(task); addedTasks += 1
        }
        let modeIDs = Set(native.modes.map(\.id))
        for mode in snapshot.modes where !modeIDs.contains(mode.id) {
            native.modes.append(mode)
        }
        let noteIDs = Set(native.notes.map(\.id))
        for note in snapshot.notes where !noteIDs.contains(note.id) {
            native.notes.append(note); addedNotes += 1
        }
        let sessionIDs = Set(native.sessions.map(\.id))
        for session in snapshot.sessions where !sessionIDs.contains(session.id) {
            native.sessions.append(session); addedSessions += 1
        }
        for (day, plan) in snapshot.plans {
            var target = native.plans[day] ?? DayPlan(date: day)
            let blockIDs = Set(target.blocks.map(\.id))
            for block in plan.blocks where !blockIDs.contains(block.id) {
                target.blocks.append(block); addedBlocks += 1
            }
            native.plans[day] = target
        }
        native.modes.sort { $0.order < $1.order }
        native.tasks.sort { $0.order < $1.order }
        native.sessions.sort { $0.startTime > $1.startTime }
        return (addedTasks, addedSessions, addedBlocks, addedNotes)
    }
}
