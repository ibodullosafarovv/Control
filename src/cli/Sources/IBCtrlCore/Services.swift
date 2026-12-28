import Foundation

/// File operations for uninstall, injectable so rollback can be tested
/// with a mover that fails halfway through a multi-copy uninstall.
public protocol FileOperating {
    func moveItem(atPath: String, toPath: String) throws
    func removeItem(atPath: String) throws
}

public struct SystemFileOperator: FileOperating {
    private let fileManager: FileManager
    public init(fileManager: FileManager = .default) { self.fileManager = fileManager }
    public func moveItem(atPath: String, toPath: String) throws {
        try fileManager.moveItem(atPath: atPath, toPath: toPath)
    }
    public func removeItem(atPath: String) throws {
        try fileManager.removeItem(atPath: atPath)
    }
}

/// Facts produced by installation operations. The caller presents these events.
public enum InstallationEvent {
    case engineOutput(EngineOutput)
    case installPlan(release: Release, installed: [InstalledApp], assessment: FocusAssessment, destination: String?, allowUnsigned: Bool)
    case updateNotInstalled(Release)
    case upToDate(current: SemVer, release: Release)
    case installed(Release)
    case installedLocation(version: String, path: String)
    case quarantineCleared(String)
    case quarantineClearFailed(String)
    case dataPreserved(uninstall: Bool)
    case launchHint
    case uninstallPlan([InstalledApp])
    case removed(String)
}

public enum InstallationConfirmation {
    case install(Release)
    case update(Release)
    case uninstall
}

/// Shared dependencies for the mutating commands. Order is a safety
/// property and is identical everywhere: lock → focus guard → fetch and
/// validate metadata → show the plan → explicit consent → act.
public struct MutatingServices {
    public let latest: LatestReleasing
    public let apps: InstalledAppListing
    public let focus: FocusGuarding
    public let report: (InstallationEvent) -> Void
    public let confirm: (InstallationConfirmation) -> Bool
    public let engine: EngineRunning
    public let lock: Locking
    public let files: FileOperating
    public let runner: ProcessRunning

    public init(
        latest: LatestReleasing,
        apps: InstalledAppListing,
        focus: FocusGuarding,
        report: @escaping (InstallationEvent) -> Void,
        confirm: @escaping (InstallationConfirmation) -> Bool,
        engine: EngineRunning,
        lock: Locking,
        files: FileOperating = SystemFileOperator(),
        runner: ProcessRunning = SystemProcessRunner()
    ) {
        self.latest = latest
        self.apps = apps
        self.focus = focus
        self.report = report
        self.confirm = confirm
        self.engine = engine
        self.lock = lock
        self.files = files
        self.runner = runner
    }
}

extension MutatingServices {
    private func runEngine(release: Release, launch: Bool, destDir: String?, allowUnsigned: Bool) throws {
        let code = try engine.install(release: release, launch: launch, destDir: destDir, allowUnsigned: allowUnsigned) { output in
            report(.engineOutput(output))
        }
        switch code {
        case 0:
            break
        case 130:
            throw IBError.interrupted
        default:
            throw IBError.generic("The installer did not finish (exit \(code)). See the output above; your previous Control install, if any, was left as it was unless the installer reported otherwise.")
        }
    }

    /// After an explicitly allowed unsigned install, clear quarantine on
    /// the copies that were just installed so the app launches without a
    /// second manual step. Runs `xattr -dr com.apple.quarantine` on each
    /// given bundle, then verifies the attribute is actually gone. The
    /// install already succeeded at this point, so a failure here warns
    /// with the manual command instead of failing the operation. Only
    /// ever called when the user passed --allow-unsigned.
    private func clearQuarantine(on paths: [String]) {
        for path in paths {
            _ = runner.capture("/usr/bin/xattr", arguments: ["-dr", "com.apple.quarantine", path], environment: nil)
            let verify = runner.capture("/usr/bin/xattr", arguments: ["-p", "com.apple.quarantine", path], environment: nil)
            if let verify, verify.exitCode != 0 {
                report(.quarantineCleared(path))
            } else {
                report(.quarantineClearFailed(path))
            }
        }
    }

    /// Installed copies matching `version` (i.e. the ones the engine just
    /// installed), falling back to `fallback` when discovery finds none.
    private func justInstalledPaths(in installed: [InstalledApp], version: SemVer, fallback: [String]) -> [String] {
        let matching = installed.filter { $0.semVer == version }.map(\.path)
        return matching.isEmpty ? fallback : matching
    }

    /// `ibctrl install`: download, verify, and install the latest stable
    /// release through the embedded canonical engine.
    public func install(assumeYes: Bool, launch: Bool, destDir: String?, allowUnsigned: Bool) throws {
        let token = try lock.acquire()
        defer { token.release() }
        let assessment = focus.assessment()
        try FocusRules.requireClear(assessment)
        let release = try latest.latestRelease()
        let installed = apps.installedApps()
        report(.installPlan(release: release, installed: installed, assessment: assessment, destination: destDir, allowUnsigned: allowUnsigned))
        if !assumeYes && !confirm(.install(release)) {
            throw IBError.cancelled
        }
        try runEngine(release: release, launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
        report(.installed(release))
        let after = apps.installedApps()
        if let primary = after.first(where: { $0.semVer != nil }) ?? after.first {
            let version = primary.version ?? release.version.description
            report(.installedLocation(version: version, path: primary.path))
            if allowUnsigned {
                clearQuarantine(on: justInstalledPaths(in: after, version: release.version, fallback: [primary.path]))
            }
        }
        report(.dataPreserved(uninstall: false))
        if !launch {
            report(.launchHint)
        }
    }

    /// `ibctrl update`: like install, but a no-op (exit 0, no download)
    /// when the installed version is already the latest available.
    public func update(assumeYes: Bool, launch: Bool, destDir: String?, allowUnsigned: Bool) throws {
        let token = try lock.acquire()
        defer { token.release() }
        let assessment = focus.assessment()
        try FocusRules.requireClear(assessment)
        let release = try latest.latestRelease()
        let installed = apps.installedApps()
        let current = installed.compactMap(\.semVer).max()
        if let current, current >= release.version {
            report(.upToDate(current: current, release: release))
            return
        }
        if installed.isEmpty {
            report(.updateNotInstalled(release))
        }
        report(.installPlan(release: release, installed: installed, assessment: assessment, destination: destDir, allowUnsigned: allowUnsigned))
        if !assumeYes && !confirm(.update(release)) {
            throw IBError.cancelled
        }
        try runEngine(release: release, launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
        report(.installed(release))
        if allowUnsigned {
            clearQuarantine(on: justInstalledPaths(in: apps.installedApps(), version: release.version, fallback: []))
        }
        report(.dataPreserved(uninstall: false))
        if !launch {
            report(.launchHint)
        }
    }

    /// `ibctrl uninstall`: remove app bundles after confirmation while
    /// preserving all user data (`~/.control-app` and the Chromium profile
    /// are never touched). Removal is staged through per-copy backups in
    /// the same directory: if any move fails, already-moved copies are
    /// restored before the error is reported.
    public func uninstall(assumeYes: Bool) throws {
        let token = try lock.acquire()
        defer { token.release() }
        let assessment = focus.assessment()
        try FocusRules.requireClear(assessment)
        let targets = apps.installedApps()
        guard !targets.isEmpty else {
            throw IBError.notInstalled("Control is not installed. Nothing to remove.")
        }
        let running = FocusRules.runningTargets(assessment, in: targets)
        if let first = running.first {
            throw IBError.protectedOperation(
                "Control is running from \(first.appPath). Quit Control manually, then run `ibctrl uninstall` again. Nothing was removed."
            )
        }
        report(.uninstallPlan(targets))
        if !assumeYes && !confirm(.uninstall) {
            throw IBError.cancelled
        }

        var backups: [(target: String, backup: String)] = []
        do {
            for target in targets {
                let parent = (target.path as NSString).deletingLastPathComponent
                let backup = (parent as NSString)
                    .appendingPathComponent(".Control.app.ibctrl-backup.\(tokenShortID())")
                try files.moveItem(atPath: target.path, toPath: backup)
                backups.append((target: target.path, backup: backup))
            }
        } catch {
            // Roll back: restore every copy moved so far.
            var restored: [String] = []
            for entry in backups {
                do {
                    try files.moveItem(atPath: entry.backup, toPath: entry.target)
                    restored.append(entry.target)
                } catch {
                    restored.append("\(entry.target) (backup kept at \(entry.backup))")
                }
            }
            throw IBError.generic(
                "Uninstall failed partway and was rolled back. Restored: \(restored.joined(separator: ", ")). Your data was not touched."
            )
        }

        var cleanupFailures: [String] = []
        for entry in backups {
            do {
                try files.removeItem(atPath: entry.backup)
                report(.removed(entry.target))
            } catch {
                cleanupFailures.append(entry.backup)
            }
        }
        report(.dataPreserved(uninstall: true))
        if !cleanupFailures.isEmpty {
            throw IBError.generic(
                "Control was removed, but these backup copies could not be deleted and were left in place: \(cleanupFailures.joined(separator: ", ")). Delete them manually."
            )
        }
    }

    private func tokenShortID() -> String {
        String(UUID().uuidString.prefix(8))
    }
}

/// `ibctrl open`: launch the installed copy. Already-running is success.
public struct OpenService {
    public let apps: InstalledAppListing
    public let running: RunningControlProviding
    public let opener: (String) -> Bool

    public init(
        apps: InstalledAppListing,
        running: RunningControlProviding,
        opener: @escaping (String) -> Bool
    ) {
        self.apps = apps
        self.running = running
        self.opener = opener
    }

    public enum Result { case alreadyRunning(String), launched(String) }

    public func open() throws -> Result {
        let targets = apps.installedApps()
        guard let target = targets.first else {
            throw IBError.notInstalled("Control is not installed. Run `ibctrl install` first.")
        }
        if running.runningControls().contains(where: { $0.appPath == target.path }) {
            return .alreadyRunning(target.path)
        }
        guard opener(target.path) else {
            throw IBError.generic("Could not launch \(target.path). Open it from Applications.")
        }
        return .launched(target.path)
    }
}
