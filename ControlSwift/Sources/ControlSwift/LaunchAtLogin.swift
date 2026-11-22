import Foundation
import ServiceManagement

/// Registers the app with the modern login-item service when it runs from a
/// real bundle. Development binaries use a LaunchAgent so the setting still
/// behaves predictably under `swift run`.
enum LaunchAtLogin {
    private static let agentLabel = "com.control.swift"
    private static let legacyPlist: URL = {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(agentLabel).plist")
    }()

    static func set(_ enabled: Bool) {
        if Bundle.main.bundleIdentifier != nil {
            do {
                if enabled {
                    if SMAppService.mainApp.status != .enabled {
                        try SMAppService.mainApp.register()
                    }
                } else if SMAppService.mainApp.status == .enabled {
                    try SMAppService.mainApp.unregister()
                }
            } catch {
                writeLegacy(enabled)
            }
            return
        }
        writeLegacy(enabled)
    }

    private static func writeLegacy(_ enabled: Bool) {
        let fm = FileManager.default
        if !enabled {
            try? fm.removeItem(at: legacyPlist)
            return
        }
        let executable = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.path
        let plist: [String: Any] = [
            "Label": agentLabel,
            "ProgramArguments": [executable],
            "RunAtLoad": true,
            "ProcessType": "Interactive"
        ]
        do {
            try fm.createDirectory(at: legacyPlist.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
            try data.write(to: legacyPlist, options: .atomic)
        } catch {
            // Login items are best-effort; the rest of the app is unaffected.
        }
    }
}
