import Foundation

public enum ICSService {
    private static let utc: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        return formatter
    }()

    public static func export(blocks: [ScheduleBlock], calendarName: String = "Control") -> String {
        var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Control Swift//EN",
                     "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:\(escape(calendarName))"]
        let stamp = utc.string(from: Date())
        for block in blocks {
            guard let start = block.startDate, let end = block.endDate, end > start else { continue }
            lines.append("BEGIN:VEVENT")
            lines.append("UID:\(block.id)@control.swift")
            lines.append("DTSTAMP:\(stamp)")
            if block.allDay == true {
                // DATE values are calendar dates in the event's local day, not
                // UTC instants — formatting through a UTC formatter would shift
                // the day in UTC-negative time zones.
                lines.append("DTSTART;VALUE=DATE:\(dateValue(start))")
                let exclusiveEnd = Calendar.current.date(byAdding: .day, value: 1, to: start) ?? end
                lines.append("DTEND;VALUE=DATE:\(dateValue(exclusiveEnd))")
            } else {
                lines.append("DTSTART:\(utc.string(from: start))")
                lines.append("DTEND:\(utc.string(from: end))")
            }
            let title = block.taskTitle ?? (block.modeName.isEmpty ? block.kind.capitalized : block.modeName)
            lines.append("SUMMARY:\(escape(title))")
            if let location = block.location, !location.isEmpty { lines.append("LOCATION:\(escape(location))") }
            if let description = block.description, !description.isEmpty { lines.append("DESCRIPTION:\(escape(description))") }
            if block.status == "completed" { lines.append("STATUS:CONFIRMED") }
            lines.append("END:VEVENT")
        }
        lines.append("END:VCALENDAR")
        return lines.map(fold).joined(separator: "\r\n") + "\r\n"
    }

    public static func importEvents(_ text: String, modes: [StudyMode]) -> [ScheduleBlock] {
        var blocks: [ScheduleBlock] = []
        var current: [String: String]?
        for rawLine in unfold(text) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line == "BEGIN:VEVENT" { current = [:]; continue }
            if line == "END:VEVENT" {
                if let event = current, let block = makeBlock(event, modes: modes) { blocks.append(block) }
                current = nil
                continue
            }
            guard current != nil, let colon = rawLine.firstIndex(of: ":") else { continue }
            let rawKey = String(rawLine[..<colon])
            let value = String(rawLine[rawLine.index(after: colon)...])
                .trimmingCharacters(in: .whitespaces)
            let key = rawKey.components(separatedBy: ";").first ?? rawKey
            current?[key] = value
        }
        return blocks
    }

    private static func makeBlock(_ event: [String: String], modes: [StudyMode]) -> ScheduleBlock? {
        guard let summary = event["SUMMARY"], !summary.isEmpty,
              let startRaw = event["DTSTART"], let endRaw = event["DTEND"] else { return nil }
        let allDay = startRaw.count == 8
        let day: String
        let startTime: String
        let endTime: String
        let durationMinutes: Int
        if allDay {
            // Parse the DATE value directly; converting "YYYYMMDD" through a UTC
            // Date would shift the day for UTC-negative zones.
            guard startRaw.count == 8 else { return nil }
            day = "\(startRaw.prefix(4))-\(startRaw.dropFirst(4).prefix(2))-\(startRaw.dropFirst(6).prefix(2))"
            startTime = "00:00"
            endTime = "23:59"
            durationMinutes = 24 * 60
        } else {
            guard let start = utc.date(from: startRaw), let end = utc.date(from: endRaw) else { return nil }
            let calendar = Calendar.current
            day = ControlJSON.localDayKey(start)
            startTime = String(format: "%02d:%02d", calendar.component(.hour, from: start), calendar.component(.minute, from: start))
            endTime = String(format: "%02d:%02d", calendar.component(.hour, from: end), calendar.component(.minute, from: end))
            durationMinutes = max(0, Int(end.timeIntervalSince(start) / 60))
        }
        let mode = modes.first
        let rawID = event["UID"] ?? ControlID.make("block")
        let id = rawID.hasSuffix("@control.swift")
            ? String(rawID.dropLast("@control.swift".count))
            : rawID
        var block = ScheduleBlock(id: id, date: day, startTime: startTime,
                                  endTime: endTime, kind: "event",
                                  modeId: mode?.id ?? "", modeName: mode?.name ?? "",
                                  modeIcon: mode?.icon ?? "calendar", modeColor: mode?.color ?? "#38bdf8",
                                  workDuration: 0, breakDuration: durationMinutes,
                                  cycles: 1, status: "approved")
        block.taskTitle = unescape(summary)
        block.allDay = allDay
        block.location = event["LOCATION"].map(unescape)
        block.description = event["DESCRIPTION"].map(unescape)
        block.source = "control"
        return block
    }

    /// Local calendar date (`YYYYMMDD`) for an all-day DATE value.
    private static func dateValue(_ date: Date) -> String {
        let calendar = Calendar.current
        return String(format: "%04d%02d%02d",
                      calendar.component(.year, from: date),
                      calendar.component(.month, from: date),
                      calendar.component(.day, from: date))
    }

    /// Reverse ``escape(_:)`` for text properties imported from other clients.
    private static func unescape(_ text: String) -> String {
        var result = ""
        var index = text.startIndex
        while index < text.endIndex {
            let character = text[index]
            if character == "\\" {
                let next = text.index(after: index)
                if next < text.endIndex {
                    switch text[next] {
                    case "n", "N": result.append("\n")
                    case "\\": result.append("\\")
                    case ";": result.append(";")
                    case ",": result.append(",")
                    default: result.append(text[next])
                    }
                    index = text.index(after: next)
                    continue
                }
            }
            result.append(character)
            index = text.index(after: index)
        }
        return result
    }

    /// RFC 5545 §3.1 unfolding: a line beginning with a space or tab continues
    /// the previous line. Without this, long folded SUMMARY/DESCRIPTION values
    /// would be silently truncated or misread as separate properties.
    private static func unfold(_ text: String) -> [String] {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        var lines: [String] = []
        for line in normalized.components(separatedBy: "\n") {
            if (line.hasPrefix(" ") || line.hasPrefix("\t")), !lines.isEmpty {
                lines[lines.count - 1] += String(line.dropFirst())
            } else {
                lines.append(line)
            }
        }
        return lines
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: ";", with: "\\;")
            .replacingOccurrences(of: ",", with: "\\,")
            .replacingOccurrences(of: "\n", with: "\\n")
    }

    private static func fold(_ line: String) -> String {
        guard line.utf8.count > 74 else { return line }
        var result = ""
        var count = 0
        for character in line {
            let size = String(character).utf8.count
            if count + size > 73 {
                result += "\r\n "
                count = 1
            }
            result.append(character)
            count += size
        }
        return result
    }
}
