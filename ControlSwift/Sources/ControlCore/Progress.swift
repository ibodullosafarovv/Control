import Foundation

public struct WeeklyDigest {
    public var weekStart: String
    public var weekMinutes: Int
    public var prevWeekMinutes: Int
    public var deltaPct: Int?
    public var sessionsCount: Int
    public var tasksCompleted: Int
    public var activeDays: Int
    public var dailyAvg: Int
    public var bestDay: (name: String, minutes: Int)?
    public var topMode: (name: String, minutes: Int)?
}

public enum Progress {
    public static func localDayKey(_ date: Date = Date()) -> String {
        ControlJSON.localDayKey(date)
    }

    public static func minutesByLocalDay(_ sessions: [ControlSession]) -> [String: Int] {
        var map: [String: Double] = [:]
        let calendar = Calendar.current
        for session in sessions where session.countTowardStats {
            let minutes = session.actualWorkMinutes
            guard minutes > 0 else { continue }
            let start = session.startTime
            let end = session.endTime > start ? session.endTime : start.addingTimeInterval(Double(minutes) * 60)
            guard end > start else {
                let key = localDayKey(start)
                map[key, default: 0] += Double(minutes)
                continue
            }
            var cursor = start
            let total = max(1, end.timeIntervalSince(start))
            while cursor < end {
                let day = calendar.startOfDay(for: cursor)
                let nextMidnight = calendar.date(byAdding: .day, value: 1, to: day) ?? end
                let segmentEnd = min(end, nextMidnight)
                let share = Double(minutes) * (segmentEnd.timeIntervalSince(cursor) / total)
                map[localDayKey(cursor), default: 0] += share
                cursor = segmentEnd
            }
        }
        return map.mapValues { Int($0.rounded()) }
    }

    public static func minutesOnDay(_ sessions: [ControlSession], dayKey: String) -> Int {
        minutesByLocalDay(sessions)[dayKey] ?? 0
    }

    public static func computeStreak(_ sessions: [ControlSession], goalMinutes: Int, now: Date = Date()) -> Int {
        guard goalMinutes > 0 else { return 0 }
        let byDay = minutesByLocalDay(sessions)
        func qualifies(_ key: String) -> Bool { (byDay[key] ?? 0) >= goalMinutes }
        let calendar = Calendar.current
        var cursor = now
        if !qualifies(localDayKey(cursor)) {
            guard let yesterday = calendar.date(byAdding: .day, value: -1, to: cursor) else { return 0 }
            cursor = yesterday
            if !qualifies(localDayKey(cursor)) { return 0 }
        }
        var streak = 0
        while qualifies(localDayKey(cursor)) {
            streak += 1
            guard let previous = calendar.date(byAdding: .day, value: -1, to: cursor) else { break }
            cursor = previous
        }
        return streak
    }

    private static func startOfWeekMonday(_ date: Date) -> Date {
        let calendar = Calendar.current
        let day = calendar.startOfDay(for: date)
        let weekday = calendar.component(.weekday, from: day)
        let offset = (weekday + 5) % 7
        return calendar.date(byAdding: .day, value: -offset, to: day) ?? day
    }

    public static func weeklyDigest(_ sessions: [ControlSession], now: Date = Date()) -> WeeklyDigest {
        let calendar = Calendar.current
        let start = startOfWeekMonday(now)
        let end = calendar.date(byAdding: .day, value: 7, to: start) ?? start
        let prevStart = calendar.date(byAdding: .day, value: -7, to: start) ?? start
        func inRange(_ session: ControlSession, _ from: Date, _ to: Date) -> Bool {
            session.startTime >= from && session.startTime < to
        }
        let week = sessions.filter { inRange($0, start, end) }
        let prev = sessions.filter { inRange($0, prevStart, start) }
        let weekMinutes = week.reduce(0) { $0 + $1.actualWorkMinutes }
        let prevMinutes = prev.reduce(0) { $0 + $1.actualWorkMinutes }
        var byDay: [String: Int] = [:]
        for session in week {
            byDay[localDayKey(session.startTime), default: 0] += session.actualWorkMinutes
        }
        var bestDay: (String, Int)?
        for (key, minutes) in byDay {
            if bestDay == nil || minutes > bestDay!.1 {
                if let date = ControlJSON.parseDay(key) {
                    let formatter = DateFormatter()
                    formatter.locale = Locale(identifier: "en_US")
                    formatter.dateFormat = "EEEE"
                    bestDay = (formatter.string(from: date), minutes)
                } else {
                    bestDay = (key, minutes)
                }
            }
        }
        var byMode: [String: Int] = [:]
        for session in week { byMode[session.modeName, default: 0] += session.actualWorkMinutes }
        var topMode: (String, Int)?
        for (name, minutes) in byMode where topMode == nil || minutes > topMode!.1 {
            topMode = (name, minutes)
        }
        return WeeklyDigest(
            weekStart: localDayKey(start),
            weekMinutes: weekMinutes,
            prevWeekMinutes: prevMinutes,
            deltaPct: prevMinutes > 0 ? Int((Double(weekMinutes - prevMinutes) / Double(prevMinutes) * 100).rounded()) : nil,
            sessionsCount: week.count,
            tasksCompleted: week.reduce(0) { $0 + ($1.tasksCompleted ?? 0) },
            activeDays: byDay.count,
            dailyAvg: Int((Double(weekMinutes) / 7).rounded()),
            bestDay: bestDay.map { (name: $0.0, minutes: $0.1) },
            topMode: topMode.map { (name: $0.0, minutes: $0.1) }
        )
    }

    /// Attribute a finished session's minutes to its completed tasks.
    public static func allocateSessionMinutes(_ summary: ControlSession, tasks: [TaskItem],
                                              dwellSeconds: [String: Int]? = nil) -> [TaskItem] {
        let mins = max(0, summary.actualWorkMinutes)
        guard mins > 0 else { return tasks }
        let inSession = Set(summary.taskIds ?? [])
        let targets = tasks.filter { task in
            task.completed && (task.sessionId == summary.id || inSession.contains(task.id))
        }
        guard !targets.isEmpty else { return tasks }
        var shares: [String: Int] = [:]
        if let dwellSeconds {
            let total = targets.reduce(0) { $0 + max(0, dwellSeconds[$1.id] ?? 0) }
            if total > 0 {
                let ordered = summary.taskIds.map { ids in targets.sorted { (ids.firstIndex(of: $0.id) ?? Int.max) < (ids.firstIndex(of: $1.id) ?? Int.max) } } ?? targets
                var assigned = 0
                for (index, task) in ordered.enumerated() {
                    if index == ordered.count - 1 { continue }
                    let share = max(0, Int(Double(mins * max(0, dwellSeconds[task.id] ?? 0)) / Double(total)))
                    shares[task.id] = share
                    assigned += share
                }
                if let last = ordered.last { shares[last.id] = max(0, mins - assigned) }
                return tasks.map { task in
                    guard let share = shares[task.id] else { return task }
                    var copy = task
                    copy.controlMinutes = (copy.controlMinutes ?? 0) + share
                    return copy
                }
            }
        }
        let share = mins / targets.count
        var remainder = mins - share * targets.count
        let orderIndex: (String) -> Int = { id in summary.taskIds?.firstIndex(of: id) ?? Int.max }
        let ordered = targets.sorted { orderIndex($0.id) < orderIndex($1.id) }
        return tasks.map { task in
            guard targets.contains(where: { $0.id == task.id }) else { return task }
            var copy = task
            var value = share
            if remainder > 0, ordered.contains(where: { $0.id == task.id }) {
                value += 1
                remainder -= 1
            }
            copy.controlMinutes = (copy.controlMinutes ?? 0) + value
            return copy
        }
    }

    public static func heatmap(sessions: [ControlSession], days: Int = 120, now: Date = Date()) -> [(day: String, date: Date, minutes: Int)] {
        let calendar = Calendar.current
        let byDay = minutesByLocalDay(sessions)
        return (0..<days).reversed().compactMap { offset in
            guard let date = calendar.date(byAdding: .day, value: -offset, to: now) else { return nil }
            let key = localDayKey(date)
            return (key, date, byDay[key] ?? 0)
        }
    }
}
