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

/// Shared dependencies for the mutating commands. Order is a safety
/// property and is identical everywhere: lock → focus guard → fetch and
/// validate metadata → show the plan → explicit consent → act.
public struct MutatingServices {
    public let console: Console
    public let latest: LatestReleasing
    public let apps: InstalledAppListing
    public let focus: FocusGuarding
    public let prompter: Confirming
    public let engine: EngineRunning
    public let lock: Locking
    public let files: FileOperating
    public let runner: ProcessRunning

    public init(
        console: Console,
        latest: LatestReleasing,
        apps: InstalledAppListing,
        focus: FocusGuarding,
        prompter: Confirming,
        engine: EngineRunning,
        lock: Locking,
        files: FileOperating = SystemFileOperator(),
        runner: ProcessRunning = SystemProcessRunner()
    ) {
        self.console = console
        self.latest = latest
        self.apps = apps
        self.focus = focus
        self.prompter = prompter
        self.engine = engine
        self.lock = lock
        self.files = files
        self.runner = runner
    }
}

extension MutatingServices {
    private func runEngine(launch: Bool, destDir: String?, allowUnsigned: Bool) throws {
        let code = try engine.install(launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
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
                console.print("Cleared quarantine on \(path) (unsigned build).")
            } else {
                console.warning("Could not clear quarantine on \(path). Clear it manually: xattr -dr com.apple.quarantine \(path)")
            }
        }
    }

    /// Installed copies matching `version` (i.e. the ones the engine just
    /// installed), falling back to `fallback` when discovery finds none.
    private func justInstalledPaths(version: SemVer, fallback: [String]) -> [String] {
        let matching = apps.installedApps().filter { $0.semVer == version }.map(\.path)
        return matching.isEmpty ? fallback : matching
    }

    private func printPlan(release: Release, installed: [InstalledApp], assessment: FocusAssessment, destDir: String?, allowUnsigned: Bool) {
        console.print("")
        console.print(console.bold("Control \(release.tag) is ready to install:"))
        console.print("  Source:      \(release.assetURL.absoluteString)")
        console.print("  Download:    \(ByteCountFormatter.string(fromByteCount: release.size, countStyle: .file)) (\(ReleaseAsset.name))")
        console.print("  SHA-256:     \(release.sha256)")
        if let destDir, !destDir.isEmpty {
            console.print("  Install to:  \(destDir)/Control.app")
        } else if installed.isEmpty {
            console.print("  Install to:  /Applications (or ~/Applications if /Applications is not writable)")
        } else {
            for app in installed {
                console.print("  Install to:  \(app.path)\(app.version.map { " (currently \($0))" } ?? "")")
            }
        }
        if !FocusRules.runningTargets(assessment, in: installed).isEmpty {
            console.print("  Note:        Control is running and will be quit gracefully (its saved state is flushed first).")
        }
        console.print("  Your existing Control data will not be modified.")
        if allowUnsigned {
            console.print("  Warning:     Unsigned builds are allowed (--allow-unsigned). SHA-256 and")
            console.print("               code-signature verification still run, but a Gatekeeper")
            console.print("               rejection for an unsigned/notarized build will not stop")
            console.print("               the install. Quarantine will be cleared automatically")
            console.print("               after install so the app can launch.")
        }
        console.print("")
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
        printPlan(release: release, installed: installed, assessment: assessment, destDir: destDir, allowUnsigned: allowUnsigned)
        if !assumeYes && !prompter.confirm("Install Control \(release.tag) now?") {
            throw IBError.cancelled
        }
        try runEngine(launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
        console.stage("Control \(release.tag) installed successfully.")
        let after = apps.installedApps()
        if let primary = after.first(where: { $0.semVer != nil }) ?? after.first {
            let version = primary.version ?? release.version.description
            console.print("Installed version: \(version) at \(primary.path)")
            if allowUnsigned {
                clearQuarantine(on: justInstalledPaths(version: release.version, fallback: [primary.path]))
            }
        }
        console.print("Your existing Control data was not modified.")
        if !launch {
            console.print("Run `ibctrl open` to launch Control.")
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
            console.print("Control \(current) is installed; \(release.tag) is the latest available. Nothing to do.")
            return
        }
        if installed.isEmpty {
            console.print("Control is not installed yet; update will install \(release.tag).")
        }
        printPlan(release: release, installed: installed, assessment: assessment, destDir: destDir, allowUnsigned: allowUnsigned)
        if !assumeYes && !prompter.confirm("Update Control to \(release.tag) now?") {
            throw IBError.cancelled
        }
        try runEngine(launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
        console.stage("Control \(release.tag) installed successfully.")
        if allowUnsigned {
            clearQuarantine(on: justInstalledPaths(version: release.version, fallback: []))
        }
        console.print("Your existing Control data was not modified.")
        if !launch {
            console.print("Run `ibctrl open` to launch Control.")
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
        console.print("")
        console.print(console.bold("Control will be removed from:"))
        for target in targets {
            console.print("  \(target.path)\(target.version.map { " (\($0))" } ?? "")")
        }
        console.print("  Your Control data in ~/.control-app will be preserved.")
        console.print("")
        if !assumeYes && !prompter.confirm("Remove Control now?") {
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
                console.stage("Removed \(entry.target)")
            } catch {
                cleanupFailures.append(entry.backup)
            }
        }
        console.print("Your Control data in ~/.control-app was preserved.")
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
    public let console: Console
    public let apps: InstalledAppListing
    public let running: RunningControlProviding
    public let opener: (String) -> Bool

    public init(
        console: Console,
        apps: InstalledAppListing,
        running: RunningControlProviding,
        opener: @escaping (String) -> Bool
    ) {
        self.console = console
        self.apps = apps
        self.running = running
        self.opener = opener
    }

    public func open() throws {
        let targets = apps.installedApps()
        guard let target = targets.first else {
            throw IBError.notInstalled("Control is not installed. Run `ibctrl install` first.")
        }
        if running.runningControls().contains(where: { $0.appPath == target.path }) {
            console.print("Control is already running (\(target.path)).")
            return
        }
        guard opener(target.path) else {
            throw IBError.generic("Could not launch \(target.path). Open it from Applications.")
        }
        console.print("Control launched (\(target.path)).")
    }
}
