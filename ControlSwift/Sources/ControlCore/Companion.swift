import Foundation

/// External Companion commands delivered through `control://companion` or the
/// request file shared with Relay. Control stays authoritative: commands only
/// describe a note change, never a raw store write.
public struct CompanionNoteCommand: Codable, Equatable {
    public var version: Int
    public var id: String
    public var createdAt: String
    public var action: String
    public var note: NotePayload

    public struct NotePayload: Codable, Equatable {
        public var id: String?
        public var content: String?
        public var folderId: String?
        public init(id: String? = nil, content: String? = nil, folderId: String? = nil) {
            self.id = id; self.content = content; self.folderId = folderId
        }
    }

    public init(version: Int = 1, id: String, createdAt: String = ControlJSON.isoString(Date()),
                action: String, note: NotePayload) {
        self.version = version; self.id = id; self.createdAt = createdAt
        self.action = action; self.note = note
    }
}

/// A request from Purpose (or a `control://control?mode=…&task=…` link) to
/// start a session. The mode profile itself never crosses the boundary.
public struct PurposeSessionRequest: Codable, Equatable {
    public var version: Int
    public var id: String
    public var createdAt: String
    public var modeId: String
    public var purpose: String

    public init(version: Int = 2, id: String, createdAt: String = ControlJSON.isoString(Date()),
                modeId: String, purpose: String) {
        self.version = version; self.id = id; self.createdAt = createdAt
        self.modeId = modeId; self.purpose = purpose
    }
}

public enum CompanionProtocol {
    public static let maxNoteLength = 20_000
    public static let maxIDLength = 160
    public static let maxURLLength = 250_000

    private static func clean(_ text: String) -> Bool {
        !text.unicodeScalars.contains { scalar in
            scalar.value == 0 || scalar.value < 0x20 || scalar.value == 0x7f
        }
    }

    private static func identifier(_ value: String) -> Bool {
        // React's `id()` accepts printable, non-control path-safe tokens.
        !value.isEmpty && value.count <= maxIDLength && clean(value)
            && !value.contains("/") && !value.contains("?") && !value.contains("#")
            && !value.contains("&") && !value.contains("=")
    }

    /// Parse `control://companion?action=note.upsert&id=…&content=…`.
    public static func parseCompanionURL(_ raw: String) -> CompanionNoteCommand? {
        guard raw.utf8.count <= maxURLLength,
              let components = URLComponents(string: raw),
              components.scheme?.lowercased() == "control",
              components.host?.lowercased() == "companion",
              components.user == nil, components.password == nil, components.port == nil,
              components.fragment == nil,
              components.path.isEmpty || components.path == "/" else { return nil }
        var values: [String: String] = [:]
        for item in components.queryItems ?? [] {
            guard let name = item.name as String? else { continue }
            let allowed = ["action", "id", "folder", "content"]
            guard allowed.contains(name), values[name] == nil, let value = item.value else { return nil }
            let hasForbidden = name == "content" ? value.unicodeScalars.contains { $0.value == 0 } : !clean(value)
            guard !hasForbidden else { return nil }
            values[name] = value
        }
        guard let action = values["action"], action == "note.upsert" || action == "note.delete" else { return nil }
        let noteID = (values["id"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !noteID.isEmpty, !identifier(noteID) { return nil }
        if action == "note.delete", noteID.isEmpty { return nil }
        let content = values["content"]
        if action == "note.upsert" {
            guard let content, content.count <= maxNoteLength, !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        }
        let folder = (values["folder"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !folder.isEmpty, !identifier(folder) { return nil }
        let command = CompanionNoteCommand(
            id: "relay-\(Int(Date().timeIntervalSince1970 * 1000))-\(String(UUID().uuidString.prefix(6)).lowercased())",
            action: action,
            note: .init(id: noteID.isEmpty ? nil : noteID,
                        content: content,
                        folderId: values["folder"] == nil ? nil : (folder.isEmpty ? "" : folder))
        )
        return validate(command) ? command : nil
    }

    public static func validate(_ command: CompanionNoteCommand) -> Bool {
        guard command.version == 1, identifier(command.id), command.createdAt.count <= 40,
              ControlJSON.parseDate(command.createdAt) != nil else { return false }
        guard command.action == "note.upsert" || command.action == "note.delete" else { return false }
        if let id = command.note.id, !identifier(id) { return false }
        if let folder = command.note.folderId, !folder.isEmpty, !identifier(folder) { return false }
        if let content = command.note.content, content.count > maxNoteLength { return false }
        if command.action == "note.delete" {
            return command.note.id != nil && command.note.content == nil
        }
        return command.note.content?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }

    public static func decodeCompanionRequest(_ data: Data) -> CompanionNoteCommand? {
        guard data.count <= 256_000,
              let command = try? ControlJSON.decoder().decode(CompanionNoteCommand.self, from: data),
              validate(command) else { return nil }
        return command
    }

    /// Parse `control://control?mode=…&task=…` (the older `focus` host is kept).
    public static func parsePurposeURL(_ raw: String) -> PurposeSessionRequest? {
        guard raw.utf8.count <= maxURLLength,
              let components = URLComponents(string: raw),
              components.scheme?.lowercased() == "control",
              let host = components.host?.lowercased(), host == "control" || host == "focus",
              components.user == nil, components.password == nil, components.port == nil,
              components.fragment == nil, components.path.isEmpty || components.path == "/" else { return nil }
        var values: [String: String] = [:]
        for item in components.queryItems ?? [] {
            guard let name = item.name as String? else { continue }
            guard ["mode", "task"].contains(name), values[name] == nil, let value = item.value, clean(value) else { return nil }
            values[name] = value
        }
        let mode = (values["mode"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let task = (values["task"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard (!mode.isEmpty || !task.isEmpty), mode.count <= 160, task.count <= 4096 else { return nil }
        return PurposeSessionRequest(id: "url-\(Int(Date().timeIntervalSince1970 * 1000))",
                                     modeId: mode, purpose: task)
    }

    public static func decodePurposeRequest(_ data: Data) -> PurposeSessionRequest? {
        guard data.count <= 32_768,
              let request = try? ControlJSON.decoder().decode(PurposeSessionRequest.self, from: data),
              request.version == 2, identifier(request.id), request.createdAt.count <= 40,
              ControlJSON.parseDate(request.createdAt) != nil,
              !request.modeId.isEmpty, request.modeId.count <= 160,
              request.purpose.count <= 4096 else { return nil }
        return request
    }
}
