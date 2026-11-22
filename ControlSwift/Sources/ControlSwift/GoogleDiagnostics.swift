import Foundation
import ControlCore

/// Sanitized diagnostics log (`Application Support/ControlSwift/google-sync/diagnostics.log`).
///
/// Mirrors Electron's `electron/google/diagnostics.ts`: sync and connect events
/// are recorded with error codes so a broken setup can be diagnosed from the log
/// alone. Tokens, secrets, authorization codes and credential values are
/// redacted both on write and on read (defense in depth).
enum GoogleDiagnostics {
    private static let maxBytes = 200 * 1024
    private static let keepBytes = 100 * 1024

    static var logURL: URL {
        GoogleCalendarService.supportRoot
            .appendingPathComponent("google-sync", isDirectory: true)
            .appendingPathComponent("diagnostics.log")
    }

    /// Strip anything credential-shaped before it can reach the log.
    static func redactSecrets(_ text: String) -> String {
        var output = text
        let patterns: [(String, String)] = [
            ("client_secret=[^&\\s'\"]+", "client_secret=***"),
            ("refresh_token=[^&\\s'\"]+", "refresh_token=***"),
            ("([?&]code=)[^&\\s'\"]+", "$1***"),
            ("(\"access_token\"\\s*:\\s*\")[^\"]+", "$1***"),
            ("('access_token'\\s*:\\s*')[^']+", "$1***")
        ]
        for (pattern, replacement) in patterns {
            output = output.replacingOccurrences(
                of: pattern,
                with: replacement,
                options: .regularExpression
            )
        }
        return output
    }

    static func append(_ event: String, detail: String = "") {
        do {
            let url = logURL
            try FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            let stamp = ISO8601DateFormatter().string(from: Date())
            let suffix = detail.isEmpty ? "" : " " + redactSecrets(detail)
            let line = String(("[\(stamp)] \(event)\(suffix)\n").prefix(2000))
            guard let bytes = line.data(using: .utf8) else { return }

            if !FileManager.default.fileExists(atPath: url.path) {
                _ = FileManager.default.createFile(
                    atPath: url.path,
                    contents: nil,
                    attributes: [.posixPermissions: 0o600]
                )
            }
            let handle = try FileHandle(forWritingTo: url)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: bytes)

            let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
            let size = (attributes?[.size] as? Int) ?? 0
            if size > maxBytes {
                // Keep the newest half; trimming may cut a line at the boundary (cosmetic).
                let content = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
                let tail = String(content.suffix(keepBytes))
                try SnapshotFiles.replace(Data(tail.utf8), at: url, backup: false)
            }
        } catch {
            // Diagnostics must never break sync.
        }
    }

    static func readTail(maxLines: Int = 200) -> String {
        guard let data = try? Data(contentsOf: logURL),
              let text = String(data: data, encoding: .utf8) else {
            return "(no diagnostics recorded yet)"
        }
        let tail = text.split(separator: "\n", omittingEmptySubsequences: false)
            .suffix(maxLines)
            .joined(separator: "\n")
        return redactSecrets(tail)
    }

    /// Clipboard-ready snapshot: client configuration, live status and log tail.
    static func snapshot(settings: GoogleCalendarConfig, state: SyncState?) -> String {
        let credentials = GoogleCalendarService.credentials(settings: settings)
        let source: String
        if settings.clientId?.isEmpty == false, settings.clientSecret?.isEmpty == false {
            source = "settings"
        } else if credentials != nil {
            source = "environment"
        } else {
            source = "none"
        }
        let hasSecret = credentials?.clientSecret.isEmpty == false

        var lines: [String] = []
        lines.append("Control Google Sync diagnostics (\(ISO8601DateFormatter().string(from: Date())))")
        lines.append("Client: configured=\(credentials == nil ? "no" : "yes") source=\(source) hasSecret=\(hasSecret ? "yes" : "no")")
        lines.append("Status: connected=\(settings.connected ? "yes" : "no") email=\(settings.userEmail ?? "-")")

        if let state {
            let pending = state.ops.filter { $0.permanent != true }.count
            lines.append("Sync: imported=\(state.counters.imported) pushed=\(state.counters.pushed) " +
                         "conflicts=\(state.counters.conflicts) pending=\(pending) " +
                         "lastFullSyncAt=\(state.lastFullSyncAt ?? "-")")
            if let code = state.lastErrorCode { lines.append("Last error: \(code)") }
            if let error = state.lastError, !error.isEmpty { lines.append("Detail: \(error)") }
        } else {
            lines.append("Sync: no run recorded in this session")
        }

        lines.append("")
        lines.append("Log:")
        lines.append(readTail())
        return redactSecrets(lines.joined(separator: "\n"))
    }
}
