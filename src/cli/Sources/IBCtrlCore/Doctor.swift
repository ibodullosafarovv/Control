import Foundation

public enum DoctorLevel {
    case pass
    case warn
    case fail
}

public struct DoctorCheck {
    public let level: DoctorLevel
    public let name: String
    public let detail: String

    public init(level: DoctorLevel, name: String, detail: String) {
        self.level = level
        self.name = name
        self.detail = detail
    }
}

public struct DoctorInstalledApp {
    public let path: String
    public let version: String?
    public let bundleIdentifier: String?
    public let codesignOK: Bool
    public let gatekeeperOK: Bool
    public let quarantined: Bool

    public init(path: String, version: String?, bundleIdentifier: String?, codesignOK: Bool, gatekeeperOK: Bool, quarantined: Bool) {
        self.path = path
        self.version = version
        self.bundleIdentifier = bundleIdentifier
        self.codesignOK = codesignOK
        self.gatekeeperOK = gatekeeperOK
        self.quarantined = quarantined
    }
}

public enum LatestCheck: Equatable {
    case ok(version: SemVer, tag: String)
    case failed(String)
    case skippedOffline
}

/// Everything `doctor` needs, gathered once by the system layer so the
/// evaluation itself is a pure, testable function of these inputs.
public struct DoctorInputs {
    public var machineArch: String
    public var isTranslated: Bool // running under Rosetta on Apple silicon
    public var installed: [DoctorInstalledApp]
    public var systemAppsWritable: Bool
    public var userAppsWritable: Bool
    public var diskAvailableBytes: Int64
    public var missingTools: [String]
    public var latest: LatestCheck
    public var focus: FocusAssessment
    public var lockState: InstallLockState
    public var staleArtifacts: [String]
    public var dataDirectoryExists: Bool
    public var launchAgentStale: Bool

    public init(
        machineArch: String,
        isTranslated: Bool,
        installed: [DoctorInstalledApp],
        systemAppsWritable: Bool,
        userAppsWritable: Bool,
        diskAvailableBytes: Int64,
        missingTools: [String],
        latest: LatestCheck,
        focus: FocusAssessment,
        lockState: InstallLockState,
        staleArtifacts: [String],
        dataDirectoryExists: Bool,
        launchAgentStale: Bool
    ) {
        self.machineArch = machineArch
        self.isTranslated = isTranslated
        self.installed = installed
        self.systemAppsWritable = systemAppsWritable
        self.userAppsWritable = userAppsWritable
        self.diskAvailableBytes = diskAvailableBytes
        self.missingTools = missingTools
        self.latest = latest
        self.focus = focus
        self.lockState = lockState
        self.staleArtifacts = staleArtifacts
        self.dataDirectoryExists = dataDirectoryExists
        self.launchAgentStale = launchAgentStale
    }
}

public enum DoctorEvaluator {
    /// Minimum headroom to stage a download + app copy (DMG ≈155 MB,
    /// app ≈370 MB) without filling the destination volume.
    public static let minimumFreeBytes: Int64 = 1_000_000_000

    public static func evaluate(_ input: DoctorInputs) -> [DoctorCheck] {
        var checks: [DoctorCheck] = []

        // Platform / architecture
        if input.machineArch == "arm64" {
            checks.append(DoctorCheck(level: .pass, name: "Architecture", detail: "Apple silicon (arm64)"))
        } else if input.isTranslated {
            checks.append(DoctorCheck(level: .warn, name: "Architecture", detail: "\(input.machineArch) under Rosetta; Control itself is arm64-only"))
        } else {
            checks.append(DoctorCheck(level: .fail, name: "Architecture", detail: "\(input.machineArch); Control for macOS requires Apple silicon"))
        }

        // Installed copies
        if input.installed.isEmpty {
            checks.append(DoctorCheck(level: .warn, name: "Installed app", detail: "Control is not installed. Run `ibctrl install`."))
        }
        if input.installed.count > 1 {
            checks.append(DoctorCheck(level: .warn, name: "Duplicate installs", detail: "\(input.installed.count) copies found: \(input.installed.map(\.path).joined(separator: ", ")). Updates replace every writable copy."))
        }
        for app in input.installed {
            let label = app.version.map { "Control \($0)" } ?? "Control"
            checks.append(DoctorCheck(
                level: app.bundleIdentifier == "com.control.studyapp" ? .pass : .fail,
                name: "\(label) bundle ID",
                detail: "\(app.path): \(app.bundleIdentifier ?? "unreadable")"
            ))
            checks.append(DoctorCheck(
                level: app.codesignOK ? .pass : .fail,
                name: "\(label) signature",
                detail: app.codesignOK
                    ? "codesign --verify --deep --strict OK"
                    : "signature verification FAILED. Do not run this copy; reinstall with `ibctrl install`."
            ))
            checks.append(DoctorCheck(
                level: app.gatekeeperOK ? .pass : .fail,
                name: "\(label) Gatekeeper",
                detail: app.gatekeeperOK
                    ? "spctl assessment accepted"
                    : "spctl assessment rejected (unsigned or not notarized). macOS security checks are never bypassed silently; a signed/notarized release is required for a default install, or pass --allow-unsigned to install this build anyway."
            ))
            if app.quarantined {
                checks.append(DoctorCheck(level: .warn, name: "\(label) quarantine", detail: "Download quarantine flag is set on \(app.path); Gatekeeper will block first launch."))
            }
        }

        // Destinations and disk
        if input.systemAppsWritable {
            checks.append(DoctorCheck(level: .pass, name: "Install destination", detail: "/Applications is writable"))
        } else if input.userAppsWritable {
            checks.append(DoctorCheck(level: .pass, name: "Install destination", detail: "/Applications is not writable; ~/Applications will be used (no administrator rights needed)"))
        } else {
            checks.append(DoctorCheck(level: .fail, name: "Install destination", detail: "Neither /Applications nor ~/Applications is writable. Control cannot be installed."))
        }
        if input.diskAvailableBytes < 300_000_000 {
            checks.append(DoctorCheck(level: .fail, name: "Disk space", detail: "Only \(humanBytes(input.diskAvailableBytes)) free; installing needs the download plus a staged app copy."))
        } else if input.diskAvailableBytes < minimumFreeBytes {
            checks.append(DoctorCheck(level: .warn, name: "Disk space", detail: "Only \(humanBytes(input.diskAvailableBytes)) free."))
        } else {
            checks.append(DoctorCheck(level: .pass, name: "Disk space", detail: "\(humanBytes(input.diskAvailableBytes)) available"))
        }

        // Tools the canonical engine requires
        if input.missingTools.isEmpty {
            checks.append(DoctorCheck(level: .pass, name: "Required tools", detail: "curl, hdiutil, codesign, spctl, ditto, plutil, lipo, shasum present"))
        } else {
            checks.append(DoctorCheck(level: .fail, name: "Required tools", detail: "Missing: \(input.missingTools.joined(separator: ", "))"))
        }

        // Connectivity / latest release
        switch input.latest {
        case let .ok(version, tag):
            checks.append(DoctorCheck(level: .pass, name: "Latest release", detail: "\(tag) (Control \(version)) reachable on GitHub"))
        case let .failed(message):
            checks.append(DoctorCheck(level: .fail, name: "Latest release", detail: message))
        case .skippedOffline:
            checks.append(DoctorCheck(level: .warn, name: "Latest release", detail: "Not checked (--offline)"))
        }

        // Session state
        switch input.focus.persisted {
        case .none:
            checks.append(DoctorCheck(level: .pass, name: "Focus session", detail: "No active focus session in saved data (\(input.focus.dataFile))"))
        case .active:
            checks.append(DoctorCheck(level: .warn, name: "Focus session", detail: "A focus session is active or was left in progress; install/update/uninstall will refuse until it is finished in Control."))
        case .unknown:
            checks.append(DoctorCheck(level: .warn, name: "Focus session", detail: "Saved session state in \(input.focus.dataFile) could not be read."))
        }
        if !input.focus.running.isEmpty {
            checks.append(DoctorCheck(level: .warn, name: "Running app", detail: "Control is running (pid \(input.focus.running.map { String($0.pid) }.joined(separator: ", "))) from \(input.focus.running.map(\.appPath).joined(separator: ", "))."))
        }

        // Lock and interrupted-install leftovers
        switch input.lockState {
        case .none:
            checks.append(DoctorCheck(level: .pass, name: "Install lock", detail: "No installation in progress"))
        case let .heldByLiveProcess(pid):
            checks.append(DoctorCheck(level: .warn, name: "Install lock", detail: "An installation is in progress (pid \(pid))"))
        case let .stale(pid):
            checks.append(DoctorCheck(level: .warn, name: "Install lock", detail: "Lock owner \(pid.map(String.init) ?? "unknown") is absent or unreadable. Recovery may require manual inspection; an installer child could still be running."))
        }
        if !input.staleArtifacts.isEmpty {
            checks.append(DoctorCheck(level: .warn, name: "Interrupted installs", detail: "Leftovers: \(input.staleArtifacts.joined(separator: ", ")). If Control opens normally these can be deleted manually; otherwise keep them until the previous app is restored."))
        }

        // Data + launch agent hygiene
        checks.append(DoctorCheck(
            level: input.dataDirectoryExists ? .pass : .warn,
            name: "User data",
            detail: input.dataDirectoryExists
                ? "\(input.focus.dataFile) present; install/update/uninstall never modify it"
                : "No saved data yet (\(input.focus.dataFile) will be created by Control); installs never modify it"
        ))
        if input.launchAgentStale {
            checks.append(DoctorCheck(level: .warn, name: "Launch agent", detail: "~/Library/LaunchAgents/com.control.studyapp.plist points at a Control copy that is no longer installed"))
        }

        return checks
    }

    static func humanBytes(_ bytes: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
    }
}
