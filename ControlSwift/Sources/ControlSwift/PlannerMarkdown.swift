import SwiftUI
import AppKit
import ControlCore

private struct MarkdownTask: Identifiable {
    let id: Int
    let line: Int
    var title: String
    var completed: Bool
    var duration: String?
}
private struct MarkdownSection: Identifiable {
    let id: Int
    var title: String
    var tasks: [MarkdownTask] = []
}
private struct MarkdownTemplate: Identifiable {
    var id: String { name }
    let name: String
    let title: String
    let raw: String
    let variables: [String]
    let tasks: Int
    let sections: Int
}

private enum PlannerMarkdownFiles {
    static let checkbox = try! NSRegularExpression(pattern: #"^(\s*[-*]\s+)\[([ xX])\]\s*(.*)$"#)
    static let variable = try! NSRegularExpression(pattern: #"\{\{\s*([\w-]+)\s*\}\}"#)
    static let duration = try! NSRegularExpression(pattern: #"^\s{2,}[-*]\s+(?:\*\*)?Duration(?:\*\*)?\s*:\s*(\d+)\s*(?:m|min|mins|minutes)?\s*$"#, options: .caseInsensitive)
    static func match(_ regex: NSRegularExpression, _ text: String) -> NSTextCheckingResult? { regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) }
    static func part(_ match: NSTextCheckingResult, _ index: Int, _ text: String) -> String {
        guard let range = Range(match.range(at: index), in: text) else { return "" }; return String(text[range])
    }
    static func dirs(_ vault: String) -> (URL, URL) {
        let root = URL(fileURLWithPath: vault, isDirectory: true).appendingPathComponent("Control", isDirectory: true)
        return (root.appendingPathComponent("Days", isDirectory: true), root.appendingPathComponent("Templates", isDirectory: true))
    }
    static func ensure(_ vault: String) throws {
        let (days, templates) = dirs(vault)
        try FileManager.default.createDirectory(at: days, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: templates, withIntermediateDirectories: true)
    }
    static func safeName(_ name: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\?%*:|\"<>#^[]")
        return String(name.components(separatedBy: bad).joined(separator: "-").trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
    }
    static func dayURL(_ vault: String, _ day: String) -> URL { dirs(vault).0.appendingPathComponent(day + ".md") }
    static func templateURL(_ vault: String, _ name: String) -> URL { dirs(vault).1.appendingPathComponent(safeName(name) + ".md") }
    static func frontmatter(_ raw: String) -> ([String: String], String) {
        var lines = raw.components(separatedBy: "\n")
        guard lines.first == "---", let end = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) else { return ([:], raw) }
        var data: [String: String] = [:]
        for line in lines[1..<end] {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let key = String(line[..<colon]).trimmingCharacters(in: .whitespaces)
            let value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
            data[key] = value
        }
        lines.removeFirst(end + 1)
        return (data, lines.joined(separator: "\n"))
    }
    static func sections(_ raw: String) -> [MarkdownSection] {
        let body = frontmatter(raw).1
        var sections: [MarkdownSection] = [MarkdownSection(id: 0, title: "")]
        var count = 0
        for (lineNo, line) in raw.components(separatedBy: "\n").enumerated() {
            if line.hasPrefix("## ") {
                sections.append(MarkdownSection(id: sections.count, title: String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)))
            } else if let found = match(checkbox, line) {
                sections[sections.count - 1].tasks.append(MarkdownTask(id: count, line: lineNo, title: part(found, 3, line).trimmingCharacters(in: .whitespaces), completed: part(found, 2, line).lowercased() == "x")); count += 1
            } else if let found = match(duration, line), !sections[sections.count - 1].tasks.isEmpty {
                let i = sections[sections.count - 1].tasks.count - 1
                sections[sections.count - 1].tasks[i].duration = part(found, 1, line)
            }
        }
        _ = body
        return sections.filter { !$0.tasks.isEmpty || !$0.title.isEmpty }
    }
    static func templates(_ vault: String) throws -> [MarkdownTemplate] {
        try ensure(vault)
        return try FileManager.default.contentsOfDirectory(at: dirs(vault).1, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension.lowercased() == "md" }.sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }.map { url in
                let raw = try String(contentsOf: url, encoding: .utf8)
                let (meta, body) = frontmatter(raw)
                let name = url.deletingPathExtension().lastPathComponent
                let title = meta["name"] ?? body.components(separatedBy: "\n").first(where: { $0.hasPrefix("# ") }).map { String($0.dropFirst(2)) } ?? name
                var variables: [String] = []
                for match in variable.matches(in: body, range: NSRange(body.startIndex..., in: body)) {
                    let value = part(match, 1, body); if !variables.contains(value) { variables.append(value) }
                }
                let parsed = sections(body)
                return MarkdownTemplate(name: name, title: title, raw: raw, variables: variables, tasks: parsed.reduce(0) { $0 + $1.tasks.count }, sections: parsed.filter { !$0.title.isEmpty }.count)
            }
    }
    static func reset(_ body: String) -> String {
        body.components(separatedBy: "\n").map { line in
            guard let found = match(checkbox, line) else { return line }
            let title = part(found, 3, line); return part(found, 1, line) + "[ ]" + (title.isEmpty ? "" : " " + title)
        }.joined(separator: "\n")
    }
    static func apply(_ template: MarkdownTemplate, vault: String, day: String, values: [String: String]) throws {
        try ensure(vault)
        var body = frontmatter(template.raw).1
        for found in variable.matches(in: body, range: NSRange(body.startIndex..., in: body)).reversed() {
            let name = part(found, 1, body)
            if let value = values[name], !value.isEmpty, let range = Range(found.range, in: body) { body.replaceSubrange(range, with: value) }
        }
        guard body.utf8.count <= 1_048_576 else { throw NSError(domain: "Planner", code: 1, userInfo: [NSLocalizedDescriptionKey: "Expanded template exceeds the supported size."]) }
        body = reset(body)
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_US"); formatter.dateFormat = "EEEE — MMMM d"
        let heading = formatter.string(from: ControlJSON.parseDay(day) ?? Date())
        var lines = body.components(separatedBy: "\n")
        if let index = lines.firstIndex(where: { $0.hasPrefix("# ") }) { lines[index] = "# " + heading } else { lines.insert(contentsOf: ["# " + heading, ""], at: 0) }
        let raw = "---\ntype: control-day\ntemplate: \(template.name)\ndate: \(day)\n---\n\n" + lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines) + "\n"
        try raw.write(to: dayURL(vault, day), atomically: true, encoding: .utf8)
    }
}

struct PlannerMarkdownView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let day: String
    let vault: String
    @State private var raw: String?
    @State private var templates: [MarkdownTemplate] = []
    @State private var error: String?
    @State private var showApply = false
    @State private var showManager = false
    @State private var selectedTemplate: String?
    @State private var values: [String: String] = [:]
    @State private var templateName = ""
    @State private var templateContent = ""
    @State private var editingTemplate: String?
    @State private var editingTask: Int?
    @State private var taskTitle = ""
    @State private var scheduleTemplate: MarkdownTemplate?
    @State private var scheduleStart = "09:00"
    @State private var scheduleItems: [TemplateScheduleItem] = []
    @State private var scheduleError: String?
    @State private var scheduleParseErrors: [String] = []
    @State private var scheduleWarnings: [String] = []
    @State private var scheduleValues: [String: String] = [:]
    @State private var replaceDay = false
    @State private var replaceAck = false
    @State private var scheduleDate = Date()
    @State private var scheduleDurations: [Int: String] = [:]
    private var dayURL: URL { PlannerMarkdownFiles.dayURL(vault, day) }
    private var sections: [MarkdownSection] { PlannerMarkdownFiles.sections(raw ?? "") }
    private var tasks: [MarkdownTask] { sections.flatMap(\.tasks) }
    private var selected: MarkdownTemplate? { templates.first { $0.name == selectedTemplate } }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "doc.text").foregroundStyle(.purple)
                VStack(alignment: .leading, spacing: 3) {
                    Text(heading).font(.system(size: 13, weight: .bold))
                    Text(dayURL.path).font(.system(size: 9, design: .monospaced)).foregroundStyle(theme.textMuted).lineLimit(1)
                }
                if !tasks.isEmpty { Text("\(tasks.filter(\.completed).count)/\(tasks.count) · \(tasks.filter(\.completed).count * 100 / tasks.count)%").font(.system(size: 10, weight: .bold, design: .monospaced)).foregroundStyle(.green).padding(.leading, 10) }
                Spacer()
                Button { reload() } label: { Image(systemName: "arrow.clockwise") }.buttonStyle(IconButtonStyle()).help("Reload from disk")
                if raw != nil { Button("Open in Obsidian") { NSWorkspace.shared.open(dayURL) }.buttonStyle(QuietButtonStyle()) }
                Button("Templates") { showManager = true }.buttonStyle(QuietButtonStyle())
                Button("Apply Template") { selectedTemplate = nil; values = [:]; showApply = true }.buttonStyle(PrimaryButtonStyle())
            }.padding(.horizontal, 24).padding(.vertical, 12).overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
            if let error { Text(error).font(.system(size: 11)).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading).padding(10) }
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    if raw == nil {
                        VStack(spacing: 14) {
                            Image(systemName: "sparkles").font(.system(size: 26)).foregroundStyle(.orange)
                            Text("No Day Plan Yet").font(.system(size: 16, weight: .bold))
                            Text("Apply a template to generate \(day).md — or create one in Obsidian and it will appear here automatically.").font(.system(size: 12)).foregroundStyle(theme.textSecondary).multilineTextAlignment(.center)
                            Button("Apply a Template") { showApply = true }.buttonStyle(PrimaryButtonStyle())
                        }.padding(40).frame(maxWidth: .infinity).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 24))
                    } else if tasks.isEmpty {
                        Text("This day file has no checklist tasks yet. Add - [ ] Task lines in Obsidian, or apply a template.").font(.system(size: 12)).foregroundStyle(theme.textMuted).padding(32).frame(maxWidth: .infinity).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 24))
                    }
                    ForEach(sections) { section in
                        VStack(alignment: .leading, spacing: 8) {
                            if !section.title.isEmpty { Text(section.title.uppercased()).font(.system(size: 10, weight: .bold, design: .monospaced)).tracking(1).foregroundStyle(theme.textSecondary) }
                            ForEach(section.tasks) { task in taskRow(task) }
                        }
                    }
                }.padding(24).frame(maxWidth: 700).frame(maxWidth: .infinity)
            }
        }.onAppear(perform: reload).onChange(of: day) { _ in reload() }
        .onReceive(Timer.publish(every: 2, on: .main, in: .common).autoconnect()) { _ in if editingTask == nil && !showManager && !showApply { reload() } }
        .overlay {
            GeometryReader { geometry in
                ZStack {
                    if showApply {
                        Color.black.opacity(0.001).contentShape(Rectangle()).ignoresSafeArea().onTapGesture { showApply = false }
                        ScrollView([.vertical, .horizontal]) { applySheet }
                            .frame(maxWidth: min(500, max(0, geometry.size.width - 32)), maxHeight: max(0, geometry.size.height - 32))
                            .background(theme.bgPrimary).clipShape(RoundedRectangle(cornerRadius: 24))
                            .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
                            .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
                    }
                    if showManager {
                        Color.black.opacity(0.001).contentShape(Rectangle()).ignoresSafeArea().onTapGesture { showManager = false }
                        ScrollView([.vertical, .horizontal]) { managerSheet }
                            .frame(maxWidth: min(720, max(0, geometry.size.width - 32)), maxHeight: max(0, geometry.size.height - 32))
                            .background(theme.bgPrimary).clipShape(RoundedRectangle(cornerRadius: 24))
                            .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
                            .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
                    }
                    if let template = scheduleTemplate {
                        Color.black.opacity(0.001).contentShape(Rectangle()).ignoresSafeArea().onTapGesture { scheduleTemplate = nil }
                        scheduleSheet(template)
                            .frame(maxWidth: min(650, max(0, geometry.size.width - 32)), maxHeight: min(700, max(0, geometry.size.height - 32)))
                            .background(theme.bgPrimary).clipShape(RoundedRectangle(cornerRadius: 24))
                            .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
                            .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
                    }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            }.allowsHitTesting(showApply || showManager || scheduleTemplate != nil)
        }
    }
    private var heading: String {
        if let raw, let line = PlannerMarkdownFiles.frontmatter(raw).1.components(separatedBy: "\n").first(where: { $0.hasPrefix("# ") }) { return String(line.dropFirst(2)) }
        return "Day Plan — " + day
    }
    private func reload() {
        do { try PlannerMarkdownFiles.ensure(vault); raw = try? String(contentsOf: dayURL, encoding: .utf8); templates = try PlannerMarkdownFiles.templates(vault); error = nil }
        catch { self.error = error.localizedDescription }
    }
    private func mutate(_ task: MarkdownTask, title: String? = nil, completed: Bool? = nil) {
        guard let latest = try? String(contentsOf: dayURL, encoding: .utf8) else { reload(); return }
        var lines = latest.components(separatedBy: "\n")
        let currentTasks = PlannerMarkdownFiles.sections(latest).flatMap(\.tasks)
        guard let current = currentTasks.first(where: { $0.id == task.id }), current.title == task.title,
              lines.indices.contains(current.line), let found = PlannerMarkdownFiles.match(PlannerMarkdownFiles.checkbox, lines[current.line]) else { error = "The day file changed. Reload and try again."; return }
        let prefix = PlannerMarkdownFiles.part(found, 1, lines[current.line])
        let text = (title ?? task.title).replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        lines[current.line] = prefix + "[" + ((completed ?? task.completed) ? "x" : " ") + "] " + text
        do { try lines.joined(separator: "\n").write(to: dayURL, atomically: true, encoding: .utf8); reload() } catch { self.error = error.localizedDescription }
    }
    private func taskRow(_ task: MarkdownTask) -> some View {
        HStack(spacing: 12) {
            Button { mutate(task, completed: !task.completed) } label: { Image(systemName: task.completed ? "checkmark.square.fill" : "square").font(.system(size: 18)).foregroundStyle(task.completed ? Color.green : theme.textMuted) }.buttonStyle(.plain)
            if editingTask == task.id {
                TextField("Task", text: $taskTitle, onCommit: { mutate(task, title: taskTitle); editingTask = nil }).textFieldStyle(.plain)
            } else {
                Text(task.title).font(.system(size: 13, weight: .semibold)).strikethrough(task.completed).foregroundStyle(task.completed ? theme.textMuted : theme.textPrimary).frame(maxWidth: .infinity, alignment: .leading).onTapGesture(count: 2) { editingTask = task.id; taskTitle = task.title }
            }
            if let duration = task.duration { Text(duration + "m").font(.system(size: 10, weight: .bold, design: .monospaced)).foregroundStyle(theme.accent) }
        }.padding(12).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 16))
    }
    private var applySheet: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack { Text("Apply Template → " + heading).font(.headline); Spacer(); Button("Close") { showApply = false }.buttonStyle(.plain) }
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if templates.isEmpty { Text("No templates found in \(PlannerMarkdownFiles.dirs(vault).1.path). Create one in Obsidian or via the Templates manager.").foregroundStyle(theme.textMuted).font(.system(size: 11)) }
                    ForEach(templates) { template in
                        Button { selectedTemplate = template.name; values = [:] } label: {
                            HStack { VStack(alignment: .leading) { Text(template.title).font(.system(size: 13, weight: .bold)); Text("\(template.tasks) tasks · \(template.sections) sections").font(.system(size: 10)).foregroundStyle(theme.textMuted) }; Spacer(); if selectedTemplate == template.name { Image(systemName: "checkmark.circle.fill").foregroundStyle(theme.accent) } }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(selectedTemplate == template.name ? theme.accent.opacity(0.15) : theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 12))
                        }.buttonStyle(.plain)
                    }
                    if let selected { ForEach(selected.variables, id: \.self) { name in HStack { Text(name).frame(width: 100, alignment: .leading); TextField(name, text: Binding(get: { values[name] ?? "" }, set: { values[name] = $0 })).textFieldStyle(.roundedBorder) } } }
                }
            }.frame(minHeight: 180, maxHeight: 400)
            HStack { Spacer(); Button("Cancel") { showApply = false }.buttonStyle(QuietButtonStyle()); Button("Apply Template") { apply() }.buttonStyle(PrimaryButtonStyle()).disabled(selected == nil) }
        }.padding(24).frame(minWidth: 420, maxWidth: 500).background(theme.bgPrimary)
    }
    private func apply() {
        guard let selected else { return }
        if raw != nil && !store.confirm("Replace this day plan?", "Applying a template replaces the existing Markdown file for \(day).") { return }
        do { try PlannerMarkdownFiles.apply(selected, vault: vault, day: day, values: values); showApply = false; reload() } catch { self.error = error.localizedDescription }
    }
    private var managerSheet: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack { Text("Templates").font(.headline); Spacer(); Button("Done") { showManager = false }.buttonStyle(.plain) }
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    ScrollView { VStack(spacing: 5) { ForEach(templates) { template in
                        HStack {
                            Button { editingTemplate = template.name; templateName = template.name; templateContent = template.raw } label: { VStack(alignment: .leading) { Text(template.title).font(.system(size: 12, weight: .bold)); Text("\(template.tasks) tasks · \(template.sections) sections").font(.system(size: 10)).foregroundStyle(theme.textMuted) }.frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.plain)
                            Menu { Button("Schedule…") { prepareSchedule(template) }; Button("Open in Obsidian") { NSWorkspace.shared.open(PlannerMarkdownFiles.templateURL(vault, template.name)) }; Button("Duplicate") { duplicate(template) }; Button("Delete", role: .destructive) { delete(template) } } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).fixedSize()
                        }.padding(10).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 10))
                    } } }
                    Button("New Template") { editingTemplate = nil; templateName = ""; templateContent = "# New Template\n\n## Morning\n\n- [ ] First task\n  - Duration: 25m\n" }.buttonStyle(QuietButtonStyle())
                    if raw != nil { Button("Save Day as Template") { saveDayAsTemplate() }.buttonStyle(QuietButtonStyle()) }
                }.frame(width: 220)
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Template name", text: $templateName).textFieldStyle(.roundedBorder)
                    TextEditor(text: $templateContent).font(.system(size: 11, design: .monospaced)).frame(minHeight: 300).overlay(RoundedRectangle(cornerRadius: 5).stroke(theme.border))
                    HStack { Spacer(); Button("Save Template") { saveTemplate() }.buttonStyle(PrimaryButtonStyle()).disabled(templateName.trimmingCharacters(in: .whitespaces).isEmpty || templateContent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
                }
            }
        }.padding(24).frame(minWidth: 640, maxWidth: 720, minHeight: 450).background(theme.bgPrimary)
    }
    private func prepareSchedule(_ template: MarkdownTemplate) {
        let (meta, _) = PlannerMarkdownFiles.frontmatter(template.raw)
        scheduleValues = [:]
        scheduleDate = ControlJSON.parseDay(day) ?? Date()
        replaceDay = false; replaceAck = false
        scheduleStart = meta["default-start"] ?? "09:00"
        updateSchedulePreview(template)
        scheduleTemplate = template
    }
    private func updateSchedulePreview(_ template: MarkdownTemplate) {
        let (meta, body) = PlannerMarkdownFiles.frontmatter(template.raw)
        let parsed = PlannerSchedule.parseDetailed(body, start: scheduleStart, defaultDuration: meta["default-duration"])
        scheduleItems = parsed.items
        scheduleDurations = Dictionary(uniqueKeysWithValues: parsed.items.map { item in (item.id, String(max(0, (PlannerSchedule.validTime(item.end) ?? 0) - (PlannerSchedule.validTime(item.start) ?? 0)))) })
        scheduleParseErrors = parsed.errors; scheduleWarnings = parsed.warnings; scheduleError = nil
        if let version = meta["version"], !version.isEmpty {
            if let number = Int(version), number > 0 { if number > 2 { scheduleWarnings.append("Unknown template version \(number); parsing best-effort as v2.") } }
            else { scheduleParseErrors.append("Invalid version \"\(version)\" (expected a positive integer).") }
        }
    }
    private var scheduleDay: String { ControlJSON.localDayKey(scheduleDate) }
    private var isFlexSchedule: Bool { scheduleItems.first?.flex == true }
    private var fatalScheduleErrors: [String] {
        guard isFlexSchedule else { return scheduleParseErrors }
        return scheduleParseErrors.filter { !$0.contains("Time range") && !$0.contains("names no mode") && !$0.contains("empty Mode reference") }
    }
    private func scheduleResult(_ template: MarkdownTemplate) -> (blocks: [ScheduleBlock], errors: [String], warnings: [String]) {
        PlannerSchedule.generate(items: scheduleItems, date: scheduleDay, templateName: template.name, values: scheduleValues, modes: store.data.modes, existing: store.blocks(on: scheduleDay))
    }
    private func updateSequentialTimes() {
        guard !isFlexSchedule else { return }
        var cursor = PlannerSchedule.validTime(scheduleStart) ?? -1
        for index in scheduleItems.indices {
            let duration = Int(scheduleDurations[scheduleItems[index].id] ?? "") ?? 0
            scheduleItems[index].start = cursor >= 0 && cursor < 1440 ? PlannerView.hhmm(cursor) : ""
            let end = cursor >= 0 && duration > 0 ? cursor + duration : -1
            scheduleItems[index].end = end >= 0 && end <= 1440 ? PlannerView.hhmm(end) : ""
            cursor = end
        }
    }
    private func scheduleSheet(_ template: MarkdownTemplate) -> some View {
        let result = scheduleResult(template)
        let existing = store.blocks(on: scheduleDay)
        let conflicts = result.blocks.flatMap { block in existing.filter { PlannerView.minutes(block.startTime) < PlannerView.minutes($0.endTime) && PlannerView.minutes(block.endTime) > PlannerView.minutes($0.startTime) }.map { "\(block.startTime)–\(block.endTime) \(block.modeName) overlaps \($0.modeName) (\($0.startTime)–\($0.endTime))" } }
        return VStack(alignment: .leading, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(isFlexSchedule ? "Apply " + template.title : "Generate schedule — " + template.title).font(.system(size: 16, weight: .bold))
                            Text(isFlexSchedule ? "Fixed clock times · nothing is created until you confirm." : "\(scheduleItems.count) sessions · nothing is created until you confirm.").font(.system(size: 11)).foregroundStyle(theme.textSecondary)
                        }
                        Spacer()
                        Button { scheduleTemplate = nil } label: { Image(systemName: "xmark") }.buttonStyle(IconButtonStyle())
                    }
                    if !scheduleParseErrors.isEmpty {
                        scheduleNotice("This template needs fixes before it can \(isFlexSchedule ? "be applied" : "generate a schedule")", scheduleParseErrors, color: .red)
                    }
                    HStack(alignment: .top, spacing: 20) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Target date").font(.system(size: 10, weight: .bold)).foregroundStyle(theme.textSecondary)
                            DatePicker("Target date", selection: $scheduleDate, displayedComponents: .date).labelsHidden()
                        }.frame(maxWidth: .infinity, alignment: .leading)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(isFlexSchedule ? "Events" : "Start time").font(.system(size: 10, weight: .bold)).foregroundStyle(theme.textSecondary)
                            if isFlexSchedule { Text(result.blocks.isEmpty ? "—" : "\(result.blocks.count) entries · \(result.blocks.reduce(0) { $0 + PlannerView.minutes($1.endTime) - PlannerView.minutes($1.startTime) }) min total").font(.system(size: 12)) }
                            else { TextField("09:00", text: $scheduleStart).textFieldStyle(.roundedBorder).onChange(of: scheduleStart) { _ in updateSequentialTimes() } }
                        }.frame(maxWidth: .infinity, alignment: .leading)
                    }
                    let variables = template.variables.filter { !isFlexSchedule || $0 != "date" }
                    if !variables.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Template values").font(.system(size: 12, weight: .bold))
                            ForEach(variables, id: \.self) { name in
                                HStack { Text("{{" + name + "}}").font(.system(size: 11, design: .monospaced)).foregroundStyle(theme.textSecondary).frame(width: 110, alignment: .leading); TextField("Value for " + name + "…", text: Binding(get: { scheduleValues[name] ?? "" }, set: { scheduleValues[name] = $0 })).textFieldStyle(.roundedBorder) }
                            }
                        }.padding(14).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 16))
                    }
                    Text(isFlexSchedule ? "Entries" : "Sessions (overrides apply to this run only)").font(.system(size: 12, weight: .bold))
                    ForEach($scheduleItems) { $item in scheduleItemEditor($item) }
                    if !result.errors.isEmpty { scheduleNotice("", result.errors, color: .red) }
                    if !conflicts.isEmpty { scheduleNotice("Overlaps with existing events on " + scheduleDay, conflicts, color: .orange) }
                    if !result.warnings.isEmpty { scheduleNotice("Check before generating", result.warnings, color: .orange) }
                    ForEach(Array(result.blocks.enumerated()), id: \.element.id) { index, block in
                        if let mode = store.data.modes.first(where: { $0.id == block.modeId }), block.kind == "task", mode.isChillMode != true, (mode.cycles ?? 1) <= 1, let duration = mode.workDuration, duration > 0, duration != PlannerView.minutes(block.endTime) - PlannerView.minutes(block.startTime), scheduleItems.indices.contains(index) {
                            HStack {
                                Text("“\(block.modeName)” is scheduled \(PlannerView.minutes(block.endTime) - PlannerView.minutes(block.startTime))m, but single-block mode \(mode.name) controls \(duration)m.").font(.system(size: 11)).foregroundStyle(.orange)
                                Spacer()
                                Button("Snap to \(duration)m") {
                                    if isFlexSchedule { let end = PlannerView.minutes(scheduleItems[index].start) + duration; scheduleItems[index].end = end <= 1440 ? PlannerView.hhmm(end) : "" }
                                    else { scheduleDurations[scheduleItems[index].id] = String(duration); updateSequentialTimes() }
                                }.buttonStyle(QuietButtonStyle())
                            }.padding(12).background(Color.orange.opacity(0.1)).clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                    if !scheduleWarnings.isEmpty { scheduleNotice("Template warnings", scheduleWarnings, color: .orange) }
                    if !result.blocks.isEmpty {
                        Text("\(result.blocks.count) \(isFlexSchedule ? "entries" : "sessions") · \(result.blocks.reduce(0) { $0 + PlannerView.minutes($1.endTime) - PlannerView.minutes($1.startTime) }) min total · \(result.blocks.first?.startTime ?? "") → \(result.blocks.last?.endTime ?? "") on \(scheduleDay)").font(.system(size: 11)).foregroundStyle(theme.textSecondary)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(isFlexSchedule ? "If \(scheduleDay) already has events" : "APPLY:").font(.system(size: 11, weight: .bold))
                        Picker("Apply", selection: $replaceDay) { Text("Add alongside").tag(false); Text("Replace day").tag(true) }.pickerStyle(.segmented).frame(width: 260).onChange(of: replaceDay) { _ in replaceAck = false }
                        if replaceDay && !existing.isEmpty {
                            Text("This removes \(existing.count) existing events. Only generated events are added back.").font(.system(size: 11)).foregroundStyle(.orange)
                            if isFlexSchedule { Toggle("I understand \(existing.count) events will be deleted", isOn: $replaceAck).toggleStyle(.checkbox).font(.system(size: 11)) }
                        }
                    }.padding(isFlexSchedule ? 14 : 0).frame(maxWidth: .infinity, alignment: .leading).background(isFlexSchedule ? theme.bgCard : .clear).clipShape(RoundedRectangle(cornerRadius: 16))
                    if let scheduleError { Text(scheduleError).foregroundStyle(.red).font(.system(size: 11)) }
                    HStack { Spacer(); Button("Cancel") { scheduleTemplate = nil }.buttonStyle(QuietButtonStyle()); Button("Generate \(result.blocks.count) \(isFlexSchedule ? "entries" : "sessions")") { generateSchedule(template) }.buttonStyle(PrimaryButtonStyle()).disabled(!fatalScheduleErrors.isEmpty || !result.errors.isEmpty || result.blocks.isEmpty || (isFlexSchedule && replaceDay && !existing.isEmpty && !replaceAck)) }
                    Text("Sessions become ordinary Day Planner events — editable, startable, and synced like any other. Events never start by themselves unless Automatic Control Execution is on in Settings.").font(.system(size: 10)).foregroundStyle(theme.textMuted).multilineTextAlignment(.center).frame(maxWidth: .infinity)
                }.padding(24)
            }
        }.frame(maxWidth: 650, maxHeight: 700).background(theme.bgPrimary)
    }
    private func scheduleNotice(_ title: String, _ messages: [String], color: Color) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            if !title.isEmpty { Text(title).font(.system(size: 12, weight: .bold)) }
            ForEach(Array(messages.enumerated()), id: \.offset) { _, message in Text(message).font(.system(size: 11)) }
        }.foregroundStyle(color).padding(14).frame(maxWidth: .infinity, alignment: .leading).background(color.opacity(0.1)).clipShape(RoundedRectangle(cornerRadius: 16))
    }
    private func scheduleItemEditor(_ item: Binding<TemplateScheduleItem>) -> some View {
        let value = item.wrappedValue
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                if value.flex { Text(value.title).font(.system(size: 12, weight: .bold)) }
                else { TextField("Title", text: item.title).textFieldStyle(.roundedBorder) }
                Text(value.kind == "event" && !value.flex ? "BREAK" : value.kind.uppercased()).font(.system(size: 9, weight: .bold)).foregroundStyle(theme.textSecondary)
                Spacer()
                if value.flex { TextField("Start", text: item.start).textFieldStyle(.roundedBorder).frame(width: 65); Text("–"); TextField("End", text: item.end).textFieldStyle(.roundedBorder).frame(width: 65) }
                else { Text(value.start + "–" + value.end).font(.system(size: 11, weight: .bold, design: .monospaced)) }
            }
            if value.flex {
                HStack { Text("Mode" + (value.kind == "task" ? "" : " (optional)")).font(.system(size: 11)); Picker("Mode", selection: item.mode) { Text("— choose a mode —").tag(""); ForEach(store.data.modes) { mode in Text(mode.name).tag(mode.name) } }.labelsHidden() }
            } else {
                HStack(alignment: .bottom, spacing: 12) {
                    VStack(alignment: .leading) { Text("Minutes"); TextField("Minutes", text: Binding(get: { scheduleDurations[value.id] ?? "" }, set: { scheduleDurations[value.id] = $0; updateSequentialTimes() })).textFieldStyle(.roundedBorder).frame(width: 70) }
                    if let label = value.countLabel { VStack(alignment: .leading) { Text(label.capitalized); TextField("Count", text: Binding(get: { item.wrappedValue.countValue.map(String.init) ?? "" }, set: { item.wrappedValue.countValue = Int($0) })).frame(width: 70).textFieldStyle(.roundedBorder) } }
                    Toggle("Timer", isOn: item.timer).toggleStyle(.checkbox)
                    VStack(alignment: .leading) { Text("Control"); Picker("Control", selection: Binding(get: { item.wrappedValue.controlMode == nil ? "follow" : item.wrappedValue.controlMode! ? "on" : "off" }, set: { item.wrappedValue.controlMode = $0 == "follow" ? nil : $0 == "on" })) { Text("Follow mode").tag("follow"); Text("On").tag("on"); Text("Off").tag("off") }.labelsHidden() }
                    Spacer()
                }.font(.system(size: 10)).foregroundStyle(theme.textSecondary)
            }
            if !value.mode.isEmpty && !value.flex { Text("Mode: " + value.mode).font(.system(size: 10)).foregroundStyle(theme.textSecondary) }
            if !value.notes.isEmpty { Text(value.notes.joined(separator: " · ")).font(.system(size: 10)).foregroundStyle(theme.textSecondary).lineLimit(2) }
        }.padding(14).frame(maxWidth: .infinity, alignment: .leading).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 16))
    }
    private func generateSchedule(_ template: MarkdownTemplate) {
        let generated = PlannerSchedule.generate(items: scheduleItems, date: scheduleDay, templateName: template.name, values: scheduleValues, modes: store.data.modes, existing: store.blocks(on: scheduleDay))
        guard generated.errors.isEmpty else { scheduleError = generated.errors.joined(separator: "\n"); return }
        let blocks = generated.blocks
        if replaceDay {
            for block in store.blocks(on: scheduleDay) { store.deleteBlock(block) }
        }
        for block in blocks { store.saveBlock(block) }
        do {
            let targetURL = PlannerMarkdownFiles.dayURL(vault, scheduleDay)
            let existing = (try? String(contentsOf: targetURL, encoding: .utf8)) ?? ""
            let updated = PlannerSchedule.mergeDaySchedule(existing: existing, date: scheduleDay, title: template.title, blocks: blocks)
            try updated.write(to: targetURL, atomically: true, encoding: .utf8)
        } catch {
            scheduleTemplate = nil; showManager = false
            self.error = "Calendar entries were added, but the day note could not be updated: " + error.localizedDescription
            store.toast = self.error
            return
        }
        scheduleTemplate = nil; showManager = false; store.toast = "Added \(blocks.count) entries to the planner."
    }
    private func saveTemplate() {
        let name = PlannerMarkdownFiles.safeName(templateName); guard !name.isEmpty else { return }
        let url = PlannerMarkdownFiles.templateURL(vault, name)
        if FileManager.default.fileExists(atPath: url.path), editingTemplate != name, !store.confirm("Replace template?", "A template named \(name) already exists.") { return }
        do { try (templateContent.trimmingCharacters(in: .whitespacesAndNewlines) + "\n").write(to: url, atomically: true, encoding: .utf8); editingTemplate = name; reload() } catch { self.error = error.localizedDescription }
    }
    private func duplicate(_ template: MarkdownTemplate) {
        let name = template.name + " copy"; let url = PlannerMarkdownFiles.templateURL(vault, name)
        guard !FileManager.default.fileExists(atPath: url.path) else { error = "A template named \(name) already exists."; return }
        do { try template.raw.write(to: url, atomically: true, encoding: .utf8); reload() } catch { self.error = error.localizedDescription }
    }
    private func delete(_ template: MarkdownTemplate) {
        guard store.confirm("Delete template?", "Delete \(template.name) from the vault?") else { return }
        do { try FileManager.default.removeItem(at: PlannerMarkdownFiles.templateURL(vault, template.name)); if editingTemplate == template.name { editingTemplate = nil; templateName = ""; templateContent = "" }; reload() } catch { self.error = error.localizedDescription }
    }
    private func saveDayAsTemplate() {
        guard let raw else { return }
        editingTemplate = nil; templateName = "Day \(day)"; templateContent = "---\ntype: control-day-template\nname: Day \(day)\n---\n\n" + PlannerMarkdownFiles.reset(PlannerMarkdownFiles.frontmatter(raw).1).trimmingCharacters(in: .whitespacesAndNewlines) + "\n"
    }
}
