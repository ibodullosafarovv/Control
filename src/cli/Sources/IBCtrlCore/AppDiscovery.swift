import Foundation

public struct InstalledApp: Equatable {
    public let path: String // .../Control.app
    public let version: String?
    public let bundleIdentifier: String?
    public let modified: Date?

    public var semVer: SemVer? { version.flatMap(SemVer.init) }

    /// Path of the main executable inside the bundle.
    public var executablePath: String {
        "\(path)/Contents/MacOS/Control"
    }
}

public protocol InstalledAppListing {
    func installedApps() -> [InstalledApp]
}

/// Finds Control.app in the same locations the bundled installer uses:
/// `/Applications`, then `~/Applications` (both overridable via the
/// installer's own environment variables), or a single `--dest-dir`
/// destination. Duplicate installs are reported, never hidden.
public struct AppDiscovery: InstalledAppListing {
    private let fileManager: FileManager
    private let environment: [String: String]
    public let destDirOverride: String?

    public init(
        fileManager: FileManager = .default,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        destDirOverride: String? = nil
    ) {
        self.fileManager = fileManager
        self.environment = environment
        self.destDirOverride = destDirOverride
    }

    public func installedApps() -> [InstalledApp] {
        candidatePaths().compactMap { inspect(path: $0) }
    }

    public func candidatePaths() -> [String] {
        if let destDirOverride, !destDirOverride.isEmpty {
            return ["\(destDirOverride)/Control.app"]
        }
        if let envDest = environment["CONTROL_INSTALL_DEST_DIR"], !envDest.isEmpty {
            return ["\(envDest)/Control.app"]
        }
        let systemDir = environment["CONTROL_INSTALL_SYSTEM_APPS_DIR"] ?? "/Applications"
        let userDir = environment["CONTROL_INSTALL_USER_APPS_DIR"] ?? "\(NSHomeDirectory())/Applications"
        return ["\(systemDir)/Control.app", "\(userDir)/Control.app"]
    }

    /// The directory the installer would choose for a fresh install:
    /// an existing writable copy wins, else writable /Applications,
    /// else ~/Applications. Mirrors `choose_targets` in install.sh.
    public func preferredInstallPath() -> String {
        let candidates = candidatePaths()
        for path in candidates where fileManager.fileExists(atPath: path) {
            let parent = (path as NSString).deletingLastPathComponent
            if fileManager.isWritableFile(atPath: parent) {
                return path
            }
        }
        let systemDir = environment["CONTROL_INSTALL_SYSTEM_APPS_DIR"] ?? "/Applications"
        if fileManager.isWritableFile(atPath: systemDir) {
            return "\(systemDir)/Control.app"
        }
        let userDir = environment["CONTROL_INSTALL_USER_APPS_DIR"] ?? "\(NSHomeDirectory())/Applications"
        return "\(userDir)/Control.app"
    }

    private func inspect(path: String) -> InstalledApp? {
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue else {
            return nil
        }
        let plistPath = "\(path)/Contents/Info.plist"
        var version: String?
        var bundleID: String?
        if let plist = NSDictionary(contentsOfFile: plistPath) {
            bundleID = plist["CFBundleIdentifier"] as? String
            version = (plist["CFBundleShortVersionString"] as? String)
                ?? (plist["CFBundleVersion"] as? String)
        }
        let modified = (try? fileManager.attributesOfItem(atPath: path))?
            .first(where: { $0.key == .modificationDate })?.value as? Date
        return InstalledApp(path: path, version: version, bundleIdentifier: bundleID, modified: modified)
    }
}

public struct RunningControl: Equatable {
    public let pid: Int32
    public let executablePath: String

    public var appPath: String {
        let suffix = "/Contents/MacOS/Control"
        if executablePath.hasSuffix(suffix) {
            return String(executablePath.dropLast(suffix.count))
        }
        return (executablePath as NSString).deletingLastPathComponent
    }
}

public protocol RunningControlProviding {
    func runningControls() -> [RunningControl]
}

/// Lists processes whose executable is a Control main binary (helpers such
/// as `Control Helper (Renderer)` are excluded by the exact suffix match).
/// Uses `ps` comm output; the process list is data inspected by the doctor
/// and focus guard, never executed.
public struct SystemRunningControls: RunningControlProviding {
    private let runner: ProcessRunning

    public init(runner: ProcessRunning = SystemProcessRunner()) {
        self.runner = runner
    }

    public func runningControls() -> [RunningControl] {
        let output = runner.capture("/bin/ps", arguments: ["-axo", "pid=,comm="], environment: nil)?.stdout ?? ""
        return Self.parse(output)
    }

    public static func parse(_ output: String) -> [RunningControl] {
        var results: [RunningControl] = []
        for line in output.split(separator: "\n", omittingEmptySubsequences: true) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard let space = trimmed.firstIndex(of: " ") else { continue }
            guard let pid = Int32(trimmed[..<space]) else { continue }
            let command = String(trimmed[trimmed.index(after: space)...]).trimmingCharacters(in: .whitespaces)
            if command.hasSuffix("/Control.app/Contents/MacOS/Control") {
                results.append(RunningControl(pid: pid, executablePath: command))
            }
        }
        return results
    }
}
