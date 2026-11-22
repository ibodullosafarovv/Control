import Foundation

/// Pure session rules extracted from the React implementation.
public enum SessionRules {
    public static let defaultWorkMinutes = 25
    public static let defaultBreakMinutes = 5
    public static let defaultCycles = 1
    public static let longSessionConfirmWallMinutes = 60

    public static func resolveWorkCompletion(completedCyclesCount: Int, totalCycles: Int) -> Bool {
        let done = max(0, completedCyclesCount) + 1
        let total = totalCycles
        if total < 1 { return true }
        return done >= total
    }

    public static func isSingleBlockMode(cycles: Int?, isChillMode: Bool?) -> Bool {
        if isChillMode == true { return false }
        return (cycles ?? 1) <= 1
    }

    public static func positiveMinutes(_ value: Int?) -> Int? {
        guard let value, value > 0 else { return nil }
        return min(1440, value)
    }

    public static func breakMinutes(_ value: Int?) -> Int? {
        guard let value, value >= 0 else { return nil }
        return min(1440, value)
    }

    public static func resolveTaskWorkMinutes(task: TaskItem?, override: Int? = nil, legacyModeWorkMinutes: Int? = nil) -> Int {
        positiveMinutes(override) ?? positiveMinutes(task?.workMinutes) ?? positiveMinutes(legacyModeWorkMinutes) ?? defaultWorkMinutes
    }

    public static func resolveTaskBreakMinutes(task: TaskItem?, override: Int? = nil, legacyModeBreakMinutes: Int? = nil) -> Int {
        breakMinutes(override) ?? breakMinutes(task?.breakMinutes) ?? breakMinutes(legacyModeBreakMinutes) ?? defaultBreakMinutes
    }

    public static func clampCycles(_ value: Int?, fallback: Int = 1) -> Int {
        guard let value else { return fallback }
        return min(12, max(1, value))
    }

    public static func sessionWallMinutes(workMins: Int, breakMins: Int, cycles: Int) -> Int {
        let c = max(1, cycles)
        let w = max(0, workMins)
        let b = max(0, breakMins)
        return c * w + (c > 1 ? (c - 1) * b : 0)
    }

    public static func sessionWallMinutesFull(workMins: Int, breakMins: Int, cycles: Int,
                                              longBreakMins: Int = 0, longBreakInterval: Int = 0) -> Int {
        let c = max(1, cycles)
        if c <= 1 { return max(0, workMins) }
        var total = c * max(0, workMins)
        for i in 1..<c {
            total += breakLength(afterCycle: i, totalCycles: c, longBreakInterval: longBreakInterval,
                                 longBreakMins: longBreakMins, breakMins: breakMins)
        }
        return total
    }

    public static func breakLength(afterCycle cycleIdx: Int, totalCycles: Int, longBreakInterval: Int,
                                   longBreakMins: Int, breakMins: Int) -> Int {
        if cycleIdx >= totalCycles { return 0 }
        if longBreakInterval > 0, longBreakMins > 0, cycleIdx % longBreakInterval == 0 { return longBreakMins }
        return max(0, breakMins)
    }

    public static func remainingTaskCycles(_ task: TaskItem) -> Int {
        let total = task.cycles ?? 0
        if total < 1 { return 1 }
        let done = max(0, task.cyclesCompleted ?? 0)
        return max(1, total - done)
    }

    public static func resolveSessionCycles(tasks: [TaskItem], taskIds: [String], modeCycles: Int?, overrideCycles: Int?) -> Int {
        if let overrideCycles { return clampCycles(overrideCycles, fallback: 1) }
        var best = 0
        for id in taskIds {
            guard let task = tasks.first(where: { $0.id == id }) else { continue }
            let total = task.cycles ?? 0
            if total < 1 { continue }
            best = max(best, remainingTaskCycles(task))
        }
        if best >= 1 { return clampCycles(best, fallback: 1) }
        return clampCycles(modeCycles, fallback: 1)
    }

    public static func fitCyclesToDuration(durationMins: Int, workMins: Int, breakMins: Int) -> Int {
        let w = max(1, workMins)
        let b = max(0, breakMins)
        let dur = max(0, durationMins)
        return clampCycles(Int((Double(dur + b) / Double(w + b)).rounded()), fallback: 1)
    }

    public static func checkQuestionDensity(count: Int?, label: String?, eventMinutes: Int) -> String? {
        guard let count, count > 0, eventMinutes > 0 else { return nil }
        let l = (label ?? "items").lowercased()
        let perMin = Double(count) / Double(eventMinutes)
        let limit: Double = (l.contains("question") || l.contains("problem")) ? 2
            : (l.contains("word") || l.contains("card")) ? 6
            : l.contains("page") ? 0.5 : 4
        guard perMin > limit else { return nil }
        return "\(count) \(label ?? "items") in \(eventMinutes)m (~\(String(format: "%.1f", perMin))/min) looks too dense — consider more time or fewer items."
    }

    /// Break length after completing cycle `cycleNumber` (1-based).
    public static func breakSeconds(afterCycle cycleNumber: Int, session: ActiveSessionState) -> Int {
        let interval = session.longBreakInterval ?? 0
        let long = session.longBreakDurationMins ?? 0
        if interval > 0, long > 0, cycleNumber % interval == 0 {
            return max(0, long) * 60
        }
        return max(0, session.breakDurationMins) * 60
    }
}
