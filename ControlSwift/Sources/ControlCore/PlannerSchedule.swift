import Foundation

public struct TemplateScheduleItem: Identifiable {
    public let id: Int
    public var title: String
    public var start: String
    public var end: String
    public var mode: String
    public var kind: String
    public var timer: Bool
    public var controlMode: Bool?
    public var countValue: Int?
    public var countLabel: String?
    public var notes: [String]
    public var kindExplicit: Bool
    public var flex: Bool
}

public struct PlannerScheduleResult {
    public var items: [TemplateScheduleItem]
    public var errors: [String]
    public var warnings: [String]
}

public enum PlannerSchedule {
    private static let countKeys = ["questions", "problems", "words", "items", "cards", "pages", "sets", "reps"]
    private static let breaks = ["break", "rest", "pause", "breather", "coffee", "lunch"]
    private static func match(_ pattern: String, _ text: String, options: NSRegularExpression.Options = []) -> NSTextCheckingResult? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return nil }
        return regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    }
    private static func part(_ result: NSTextCheckingResult, _ index: Int, _ text: String) -> String {
        guard let range = Range(result.range(at: index), in: text) else { return "" }
        return String(text[range])
    }
    private static func clean(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private static func bool(_ value: String) -> Bool? {
        switch clean(value).lowercased() {
        case "true", "yes", "y", "1", "on": return true
        case "false", "no", "n", "0", "off": return false
        default: return nil
        }
    }
    public static func substitute(_ text: String, values: [String: String]) -> String {
        let regex = try! NSRegularExpression(pattern: #"\{\{\s*([\w-]+)\s*\}\}"#)
        var out = text
        for found in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
            let key = part(found, 1, text)
            guard let value = values[key], !value.isEmpty, let range = Range(found.range, in: out) else { continue }
            out.replaceSubrange(range, with: value)
        }
        return out
    }
    public static func isBreakTitle(_ title: String, flex: Bool) -> Bool {
        let text = clean(title).lowercased()
        if breaks.contains(text) { return true }
        guard flex else { return false }
        let word = "(?:break|rest|pause|breather|coffee|lunch)"
        return match("^" + word + #"\s*[-–—:|•]"#, text) != nil || match(#"[\s\-–—:|•]+"# + word + "$", text) != nil
    }
    public static func parse(_ body: String, start: String, defaultDuration: String?) -> [TemplateScheduleItem] {
        parseDetailed(body, start: start, defaultDuration: defaultDuration).items
    }
    public static func parseDetailed(_ body: String, start: String, defaultDuration: String?) -> PlannerScheduleResult {
        let lines = body.components(separatedBy: "\n")
        // The React router tries the absolute-time parser first whenever it
        // finds an enabled H1 entry, including incomplete entries without Time.
        var hasEnabledH1 = false, inEntry = false, inKind = false, enabled = true
        for line in lines {
            let text = clean(line)
            if line.hasPrefix("# ") {
                if inEntry && enabled { hasEnabledH1 = true }
                inEntry = true; inKind = false; enabled = true
            } else if line.hasPrefix("## ") {
                inKind = ["task", "event", "reminder"].contains(clean(String(line.dropFirst(3))).lowercased())
            } else if inEntry && inKind, let found = match(#"^create\s*:\s*(.+)$"#, text, options: .caseInsensitive), bool(part(found, 1, text)) == false {
                enabled = false
            }
        }
        if inEntry && enabled { hasEnabledH1 = true }
        let flex = hasEnabledH1
        var groups: [(String, [String])] = []
        for line in lines {
            if flex && line.hasPrefix("# ") { groups.append((clean(String(line.dropFirst(2))), [])) }
            else if !flex && line.hasPrefix("## ") { groups.append((clean(String(line.dropFirst(3))), [])) }
            else if !groups.isEmpty { groups[groups.count - 1].1.append(line) }
        }
        var errors: [String] = [], warnings: [String] = [], result: [TemplateScheduleItem] = []
        var cursor = validTime(start) ?? -1
        if !flex && cursor < 0 { errors.append("Invalid start time \"\(start)\" (expected HH:mm).") }
        if let defaultDuration, !clean(defaultDuration).isEmpty, durationMinutes(defaultDuration) == nil { errors.append("Invalid default-duration \"\(defaultDuration)\".") }
        for (title, lines) in groups {
            var duration = durationMinutes(defaultDuration ?? "")
            var mode = "", timer: Bool?, control: Bool?, kind = isBreakTitle(title, flex: flex) ? "event" : "task"
            var begin: Int?, finish: Int?, section = "", create = true, explicitKind = false, notes: [String] = []
            var kinds: [String] = [], countValue: Int?, countLabel: String?, content = false, blockingContent = false, modeFound = false
            var otherSections: [String: [String]] = [:], otherSectionOrder: [String] = []
            if title.isEmpty { errors.append("An entry has an empty heading.") }
            for raw in lines {
                var text = clean(raw)
                if flex && text.hasPrefix("## ") {
                    section = clean(String(text.dropFirst(3))).lowercased()
                    if ["event", "reminder", "task"].contains(section), !kinds.contains(section) { kinds.append(section); kind = section; explicitKind = true }
                    continue
                }
                if flex && !section.isEmpty && !["time", "blocking", "task", "event", "reminder"].contains(section) {
                    if otherSections[section] == nil { otherSections[section] = []; otherSectionOrder.append(section) }
                    otherSections[section, default: []].append(raw)
                    continue
                }
                if text.isEmpty { continue }; content = true
                if flex && section == "blocking" { blockingContent = true }
                if !flex, let checkbox = match(#"^[-*]\s+\[[ xX]\]\s*(.*)$"#, text) {
                    let note = clean(part(checkbox, 1, text)); if !note.isEmpty { notes.append(note) }; continue
                }
                if text.hasPrefix("- ") || text.hasPrefix("* ") { text = clean(String(text.dropFirst(2))) }
                if flex && section == "time" {
                    if let range = match(#"^(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})$"#, text) { begin = validTime(part(range, 1, text)); finish = validTime(part(range, 2, text)); continue }
                }
                let parts = text.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
                guard parts.count == 2 else { if !flex || !["time", "blocking"].contains(section) { notes.append(text) }; continue }
                let key = clean(parts[0]).replacingOccurrences(of: "**", with: "").lowercased(), value = clean(parts[1])
                if flex {
                    if section == "time" && key == "start" { begin = validTime(value); continue }
                    if section == "time" && key == "end" { finish = validTime(value); continue }
                    if section == "blocking" && key == "mode" {
                        modeFound = true; mode = value
                        if mode.hasPrefix("{") && mode.hasSuffix("}") && !mode.hasPrefix("{{") { mode = clean(String(mode.dropFirst().dropLast())) }
                        if mode.isEmpty { errors.append("Entry \"\(title)\" has an empty Mode reference.") }; continue
                    }
                    if ["task", "event", "reminder"].contains(section) && key == "create" {
                        if let parsed = bool(value.replacingOccurrences(of: #"\\\s*$"#, with: "", options: .regularExpression)) { create = parsed }
                        else { errors.append("Entry \"\(title)\" has invalid Create value \"\(value)\".") }; continue
                    }
                    if !["time", "blocking"].contains(section) { notes.append(text) }; continue
                }
                switch key {
                case "duration":
                    duration = durationMinutes(value); if duration == nil { errors.append("Invalid Duration \"\(value)\" in \"\(title)\".") }
                case "timer":
                    timer = bool(value); if timer == nil { errors.append("Invalid Timer \"\(value)\" in \"\(title)\".") }
                case "control mode", "control", "focus mode", "focus":
                    control = bool(value); if control == nil { errors.append("Invalid Control Mode \"\(value)\" in \"\(title)\".") }
                case "type":
                    if value.lowercased() == "break" { kind = "event" }
                    else if value.lowercased() == "session" { kind = "task" }
                    else { errors.append("Invalid Type \"\(value)\" in \"\(title)\".") }
                case "mode": mode = value; if mode.isEmpty { errors.append("Mode name must not be empty in \"\(title)\".") }
                case "count":
                    if let found = match(#"^(\d+)(?:\s+(.+))?$"#, value), let number = Int(part(found, 1, value)) { countValue = number; let label = clean(part(found, 2, value)); countLabel = label.isEmpty ? "items" : label.lowercased() }
                    else { errors.append("Invalid Count \"\(value)\" in \"\(title)\".") }
                case let key where countKeys.contains(key):
                    if let n = Int(value), n > 0, String(n) == value { countValue = n; countLabel = key }
                    else { errors.append("Invalid \(key) \"\(value)\" in \"\(title)\".") }
                case "description", "notes", "note": if !value.isEmpty { notes.append(value) }
                default: notes.append(text)
                }
            }
            for name in otherSectionOrder {
                let note = clean((otherSections[name] ?? []).joined(separator: "\n"))
                if !note.isEmpty { notes.append(note) }
            }
            if kinds.count > 1 { errors.append("Entry \"\(title)\" declares more than one entry kind.") }
            if !create { continue }
            if flex && blockingContent && !modeFound { warnings.append("Entry \"\(title)\" has a Blocking section without a Mode line.") }
            if flex && kind == "task" && mode.isEmpty { errors.append("Task \"\(title)\" names no mode.") }
            if !flex && !content { warnings.append("Section \"\(title)\" has no content lines.") }
            let startMinute = flex ? (begin ?? -1) : cursor
            let endMinute = flex ? (finish ?? -1) : (cursor >= 0 && duration != nil ? cursor + duration! : -1)
            if flex && (begin == nil || finish == nil || endMinute <= startMinute || endMinute >= 1440) { errors.append("Entry \"\(title)\" needs a valid same-day Time range.") }
            if !flex && duration == nil { errors.append("Section \"\(title)\" has no usable Duration.") }
            if !flex && endMinute > 1440 { errors.append("\"\(title)\" would end after midnight.") }
            result.append(TemplateScheduleItem(id: result.count, title: title, start: startMinute >= 0 && startMinute < 1440 ? hhmm(startMinute) : "", end: endMinute >= 0 && endMinute <= 1440 ? hhmm(endMinute) : "", mode: mode, kind: kind, timer: timer ?? (kind == "task"), controlMode: control, countValue: countValue, countLabel: countLabel, notes: notes, kindExplicit: explicitKind, flex: flex))
            if !flex { cursor = endMinute }
        }
        if result.isEmpty { errors.append(groups.isEmpty ? "No schedulable entries found." : "No entries are enabled.") }
        return PlannerScheduleResult(items: result, errors: errors, warnings: warnings)
    }
    public static func generate(items: [TemplateScheduleItem], date: String, templateName: String, values: [String: String], modes: [StudyMode], existing: [ScheduleBlock] = []) -> (blocks: [ScheduleBlock], errors: [String], warnings: [String]) {
        var blocks: [ScheduleBlock] = [], errors: [String] = [], warnings: [String] = []
        var substitutions = values; substitutions["date"] = date
        for item in items {
            let title = clean(substitute(item.title, values: substitutions))
            guard !title.isEmpty else { errors.append("Each session needs a title."); continue }
            guard let start = validTime(item.start), let end = validTime(item.end), end > start, start < 1440, (!item.flex || end < 1440) else { errors.append("\(title) needs a valid same-day time range."); continue }
            let modeName = clean(substitute(item.mode, values: substitutions))
            var mode = modes.first { $0.name.caseInsensitiveCompare(modeName) == .orderedSame }
            if mode == nil && !modeName.isEmpty {
                if item.flex { errors.append("Entry \"\(title)\" references unknown mode \"\(modeName)\"."); continue }
                warnings.append("\"\(title)\": Mode \"\(modeName)\" not found; using the default.")
            }
            if mode == nil && !item.flex && item.kind == "event" { mode = modes.first { ["break", "rest"].contains($0.name.lowercased()) } }
            if mode == nil && (!item.flex || item.kind == "task") { mode = modes.first { $0.isDefault == true } ?? modes.first }
            if mode == nil && (!item.flex || item.kind == "task") { errors.append("No control mode available for \"\(title)\"."); continue }
            let calendarOnly = item.kind != "task"
            let inferredBreak = item.kind == "event" && (!item.flex || (!item.kindExplicit && isBreakTitle(title, flex: true)))
            var block = ScheduleBlock(date: date, startTime: hhmm(start), endTime: hhmm(end), kind: item.kind, modeId: mode?.id ?? "", modeName: title, modeIcon: mode?.icon ?? "", modeColor: mode?.color ?? "", workDuration: calendarOnly ? 0 : end - start, breakDuration: inferredBreak ? end - start : 0, cycles: 1, status: "approved", taskTitle: title)
            var detail: [String] = []
            if let count = item.countValue { detail.append("\(count) \(item.countLabel ?? "items")") }
            detail += item.notes.map { substitute($0, values: substitutions) }.filter { !clean($0).isEmpty }
            block.description = detail.isEmpty ? nil : detail.joined(separator: " · ")
            block.timerEnabled = calendarOnly ? false : item.timer; block.controlMode = item.controlMode
            block.source = "control"; block.originTemplate = templateName; block.originTemplateAppliedAt = ControlJSON.isoString(Date())
            if !calendarOnly, let count = item.countValue {
                let label = (item.countLabel ?? "items").lowercased(), density = Double(count) / Double(end - start)
                let limit: Double = label.contains("question") || label.contains("problem") ? 2 : label.contains("word") || label.contains("card") ? 6 : label.contains("page") ? 0.5 : 4
                if density > limit { warnings.append("\"\(title)\": \(count) \(label) in \(end - start)m looks too dense.") }
            }
            for note in item.notes where clean(note).lowercased().hasPrefix("preserved:") { warnings.append("Preserved custom field in \"\(title)\": \(note)") }
            if let mode, !calendarOnly, mode.isChillMode != true, (mode.cycles ?? 1) <= 1, let work = mode.workDuration, work > 0, work != end - start { warnings.append("\"\(title)\" is scheduled \(end - start)m, but \(mode.name) controls \(work)m.") }
            blocks.append(block)
        }
        if !errors.isEmpty { return ([], errors, warnings) }
        if existing.contains(where: { $0.originTemplate == templateName && $0.date == date }) { warnings.append("This template was already applied to \(date).") }
        return (blocks, errors, warnings)
    }
    public static func mergeDaySchedule(existing: String, date: String, title: String, blocks: [ScheduleBlock]) -> String {
        let heading = "## Generated Schedule — \(title) (\(date))"
        let rows = blocks.map { block in
            "- \(block.startTime)–\(block.endTime) · \(block.modeName)" + (block.description.map { " (\($0))" } ?? "")
        }
        let section = ([heading] + rows).joined(separator: "\n") + "\n"
        guard !clean(existing).isEmpty else { return "---\ntype: control-day\ndate: \(date)\n---\n\n" + section }
        var lines = existing.components(separatedBy: "\n")
        let first = lines.firstIndex { clean($0) == heading } ?? lines.firstIndex { clean($0).hasPrefix("## Generated Schedule") }
        guard let first else { return existing.replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression) + "\n\n" + section }
        var end = first + 1
        while end < lines.count && match(#"^#{1,6}\s+"#, lines[end]) == nil { end += 1 }
        lines.replaceSubrange(first..<end, with: [heading] + rows)
        return lines.joined(separator: "\n")
    }
    public static func validTime(_ value: String) -> Int? {
        let pieces = clean(value).split(separator: ":", omittingEmptySubsequences: false)
        guard pieces.count == 2, (1...2).contains(pieces[0].count), pieces[1].count == 2,
              let hour = Int(pieces[0]), let minute = Int(pieces[1]), (0...24).contains(hour), (0...59).contains(minute), hour != 24 || minute == 0 else { return nil }
        return hour * 60 + minute
    }
    private static func durationMinutes(_ value: String) -> Int? {
        let value = clean(value).lowercased()
        if let m = match(#"^(\d+)\s*:\s*([0-5]\d)$"#, value), let h = Double(part(m, 1, value)), let minutes = Double(part(m, 2, value)) { let n = h * 60 + minutes; return n > 0 && n <= 1440 ? Int(n) : nil }
        if let m = match(#"^(\d+(?:\.\d+)?)\s*h(?:ours?)?(?:\s*(\d+(?:\.\d+)?)\s*m(?:in(?:s|utes?)?)?)?$"#, value), let hours = Double(part(m, 1, value)) { let n = (hours * 60 + (Double(part(m, 2, value)) ?? 0)).rounded(); return n > 0 && n <= 1440 ? Int(n) : nil }
        if let m = match(#"^(\d+(?:\.\d+)?)(?:\s*m(?:in(?:s|utes?)?)?)?$"#, value), let n = Double(part(m, 1, value)) { let rounded = n.rounded(); return rounded > 0 && rounded <= 1440 ? Int(rounded) : nil }
        return nil
    }
    private static func hhmm(_ minutes: Int) -> String { String(format: "%02d:%02d", minutes / 60, minutes % 60) }
}
