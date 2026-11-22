import Foundation

public struct ObsidianSyncResult {
    public var success: Bool
    public var syncedCount: Int
    public var createdCount: Int
    public var updatedCount: Int
    public var folder: String
    public var error: String?
    public var fileIds: [String]
}

public struct ObsidianTaskFile {
    public var id: String?
    public var fileName: String
    public var title: String
    public var completed: Bool
    public var order: Int?
    public var modeName: String?
    public var createdAt: Date?
    public var completedAt: Date?
    public var workMinutes: Int?
    public var breakMinutes: Int?
    public var cycles: Int?
}

public enum ObsidianService {
    public static func folder(for config: ObsidianConfig) -> URL {
        URL(fileURLWithPath: config.vaultPath, isDirectory: true)
            .appendingPathComponent("Control", isDirectory: true)
            .appendingPathComponent(config.folderName.isEmpty ? "Tasks" : config.folderName, isDirectory: true)
    }

    public static func syncTasks(_ tasks: [TaskItem], modes: [StudyMode], config: ObsidianConfig) throws -> ObsidianSyncResult {
        guard config.enabled, !config.vaultPath.isEmpty else {
            return ObsidianSyncResult(success: false, syncedCount: 0, createdCount: 0, updatedCount: 0,
                                      folder: "", error: "Obsidian sync is not configured.", fileIds: [])
        }
        let folder = folder(for: config)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let included = tasks.filter { config.includeCompleted || !$0.completed }
        var created = 0, updated = 0
        var fileIds: [String] = []
        if config.syncFormat == "individual" || config.syncFormat == "both" {
            var existing = Set((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [])
            for task in included {
                let name = safeFileName(task) + ".md"
                fileIds.append(task.id)
                let url = folder.appendingPathComponent(name)
                let markdown = individualMarkdown(task, modeName: modes.first { $0.id == task.modeId }?.name)
                let old = try? String(contentsOf: url, encoding: .utf8)
                if old != markdown {
                    try markdown.write(to: url, atomically: true, encoding: .utf8)
                    if existing.contains(name) { updated += 1 } else { created += 1; existing.insert(name) }
                }
            }
            // Remove files this app owns that no longer correspond to a task.
            if let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) {
                let wanted = Set(included.map { safeFileName($0) + ".md" })
                for file in files where file.pathExtension == "md" && !wanted.contains(file.lastPathComponent) {
                    if let text = try? String(contentsOf: file, encoding: .utf8),
                       text.contains("managed-by: Control") {
                        try? FileManager.default.removeItem(at: file)
                    }
                }
            }
        }
        if config.syncFormat == "consolidated" || config.syncFormat == "both" {
            let url = folder.appendingPathComponent("Tasks.md")
            let markdown = consolidatedMarkdown(included, modes: modes)
            let old = try? String(contentsOf: url, encoding: .utf8)
            if old != markdown {
                try markdown.write(to: url, atomically: true, encoding: .utf8)
                if old == nil { created += 1 } else { updated += 1 }
            }
        }
        return ObsidianSyncResult(success: true, syncedCount: included.count, createdCount: created,
                                  updatedCount: updated, folder: folder.path, error: nil, fileIds: fileIds)
    }

    public static func readTasks(_ config: ObsidianConfig) throws -> [ObsidianTaskFile] {
        let folder = folder(for: config)
        guard FileManager.default.fileExists(atPath: folder.path) else { return [] }
        var result: [ObsidianTaskFile] = []
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for file in files where file.pathExtension == "md" {
            guard let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            if file.lastPathComponent == "Tasks.md" {
                result.append(contentsOf: parseConsolidated(text, fileName: file.lastPathComponent))
            } else if let parsed = parseIndividual(text, fileName: file.lastPathComponent) {
                result.append(parsed)
            }
        }
        return result
    }

    /// File wins for existing IDs; new hand-made notes are appended.
    public static func mergeImportedTasks(existing: [TaskItem], imported: [ObsidianTaskFile],
                                          modes: [StudyMode]) -> (tasks: [TaskItem], changed: Bool, needsIdBackfill: Bool) {
        var tasks = existing
        var changed = false
        var needsIdBackfill = false
        for item in imported {
            if let id = item.id, let index = tasks.firstIndex(where: { $0.id == id }) {
                var task = tasks[index]
                if task.title != item.title { task.title = item.title; changed = true }
                if task.completed != item.completed {
                    task.completed = item.completed
                    task.completedAt = item.completed ? (item.completedAt ?? Date()) : nil
                    changed = true
                }
                if let modeName = item.modeName, let mode = modes.first(where: { $0.name == modeName }) {
                    if task.modeId != mode.id { task.modeId = mode.id; changed = true }
                }
                tasks[index] = task
            } else if item.id == nil {
                let mode = item.modeName.flatMap { name in modes.first { $0.name == name } }
                var task = TaskItem(title: item.title, completed: item.completed,
                                    order: tasks.count, modeId: mode?.id,
                                    createdAt: item.createdAt ?? Date())
                task.completedAt = item.completed ? item.completedAt : nil
                tasks.append(task)
                changed = true
                needsIdBackfill = true
            }
        }
        return (tasks, changed, needsIdBackfill)
    }

    // MARK: - Markdown

    private static func safeFileName(_ task: TaskItem) -> String {
        let base = task.title
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let clipped = String(base.prefix(70))
        let suffix = String(task.id.suffix(6))
        return clipped.isEmpty ? "Task-\(suffix)" : "\(clipped)-\(suffix)"
    }

    private static func individualMarkdown(_ task: TaskItem, modeName: String?) -> String {
        var lines = ["---"]
        lines.append("managed-by: Control")
        lines.append("id: \"\(yamlEscape(task.id))\"")
        lines.append("title: \"\(yamlEscape(task.title))\"")
        lines.append("completed: \(task.completed)")
        lines.append("order: \(task.order)")
        if let modeName { lines.append("mode: \"\(yamlEscape(modeName))\"") }
        if let work = task.workMinutes { lines.append("workMinutes: \(work)") }
        if let rest = task.breakMinutes { lines.append("breakMinutes: \(rest)") }
        if let cycles = task.cycles { lines.append("cycles: \(cycles)") }
        lines.append("createdAt: \"\(ControlJSON.isoString(task.createdAt))\"")
        if let completedAt = task.completedAt { lines.append("completedAt: \"\(ControlJSON.isoString(completedAt))\"") }
        lines.append("---")
        lines.append("")
        lines.append("# \(task.title)")
        lines.append("")
        if let target = task.targetProgress { lines.append("Target: \(target)") }
        if let minutes = task.controlMinutes, minutes > 0 { lines.append("Control time: \(minutes)m") }
        return lines.joined(separator: "\n") + "\n"
    }

    private static func consolidatedMarkdown(_ tasks: [TaskItem], modes: [StudyMode]) -> String {
        var lines = ["---", "managed-by: Control", "---", "", "# Control tasks", ""]
        for task in tasks.sorted(by: { $0.order < $1.order }) {
            let box = task.completed ? "x" : " "
            var suffix = ""
            if let mode = modes.first(where: { $0.id == task.modeId }) { suffix += " · \(mode.name)" }
            if let target = task.targetProgress { suffix += " · \(target)" }
            lines.append("- [\(box)] \(task.title)\(suffix)")
            lines.append("  <!-- id: \(task.id) -->")
        }
        return lines.joined(separator: "\n") + "\n"
    }

    private static func parseIndividual(_ text: String, fileName: String) -> ObsidianTaskFile? {
        let meta = frontmatter(text)
        let title = meta["title"] ?? heading(text) ?? fileName.replacingOccurrences(of: ".md", with: "")
        return ObsidianTaskFile(
            id: meta["id"],
            fileName: fileName,
            title: title,
            completed: (meta["completed"] ?? "false").lowercased() == "true",
            order: meta["order"].flatMap(Int.init),
            modeName: meta["mode"],
            createdAt: meta["createdAt"].flatMap(ControlJSON.parseDate),
            completedAt: meta["completedAt"].flatMap(ControlJSON.parseDate),
            workMinutes: meta["workMinutes"].flatMap(Int.init),
            breakMinutes: meta["breakMinutes"].flatMap(Int.init),
            cycles: meta["cycles"].flatMap(Int.init)
        )
    }

    private static func parseConsolidated(_ text: String, fileName: String) -> [ObsidianTaskFile] {
        var result: [ObsidianTaskFile] = []
        var pendingID: String?
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("<!-- id:") {
                pendingID = line.replacingOccurrences(of: "<!-- id:", with: "")
                    .replacingOccurrences(of: "-->", with: "")
                    .trimmingCharacters(in: .whitespaces)
                continue
            }
            guard line.hasPrefix("- [") else { continue }
            let completed = line.hasPrefix("- [x]") || line.hasPrefix("- [X]")
            var title = line.replacingOccurrences(of: "- [x] ", with: "")
                .replacingOccurrences(of: "- [X] ", with: "")
                .replacingOccurrences(of: "- [ ] ", with: "")
            var modeName: String?
            let pieces = title.components(separatedBy: " · ")
            if pieces.count > 1 {
                title = pieces[0]
                modeName = pieces.dropFirst().first
            }
            result.append(ObsidianTaskFile(id: pendingID, fileName: fileName, title: title,
                                           completed: completed, order: nil, modeName: modeName,
                                           createdAt: nil, completedAt: nil, workMinutes: nil,
                                           breakMinutes: nil, cycles: nil))
            pendingID = nil
        }
        return result
    }

    private static func frontmatter(_ text: String) -> [String: String] {
        var result: [String: String] = [:]
        let lines = text.components(separatedBy: .newlines)
        guard lines.first?.trimmingCharacters(in: .whitespaces) == "---" else { return result }
        for line in lines.dropFirst() {
            if line.trimmingCharacters(in: .whitespaces) == "---" { break }
            guard let colon = line.firstIndex(of: ":") else { continue }
            let key = String(line[..<colon]).trimmingCharacters(in: .whitespaces)
            var value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            if value.hasPrefix("\""), value.hasSuffix("\""), value.count >= 2 {
                value = String(value.dropFirst().dropLast())
            }
            result[key] = value
        }
        return result
    }

    private static func heading(_ text: String) -> String? {
        for line in text.components(separatedBy: .newlines) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("# ") { return String(trimmed.dropFirst(2)) }
        }
        return nil
    }

    private static func yamlEscape(_ value: String) -> String {
        value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
    }
}
