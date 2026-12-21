import Foundation
#if canImport(Darwin)
import Darwin
#endif

/// Gathers real system facts for `ibctrl doctor`. Tool invocations are
/// read-only assessments (`codesign --verify`, `spctl --assess`, `xattr`);
/// nothing here modifies the system, and Gatekeeper results are reported,
/// never bypassed.
public struct SystemDoctorGatherer {
    private let runner: ProcessRunning
    private let fileManager: FileManager
    private let environment: [String: String]

    public init(
        runner: ProcessRunning = SystemProcessRunner(),
        fileManager: FileManager = .default,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) {
        self.runner = runner
        self.fileManager = fileManager
        self.environment = environment
    }

    public func gather(offline: Bool, latest: LatestReleasing, apps: InstalledAppListing, focusGuard: FocusGuarding) -> DoctorInputs {
        let discovered = apps.installedApps()
        let installedInfo = discovered.map { app -> DoctorInstalledApp in
            let codesign = runner.capture("/usr/bin/codesign", arguments: ["--verify", "--deep", "--strict", app.path], environment: nil)
            let gatekeeper = runner.capture("/usr/bin/spctl", arguments: ["--assess", "--type", "execute", "--verbose=4", app.path], environment: nil)
            let quarantine = runner.capture("/usr/bin/xattr", arguments: ["-p", "com.apple.quarantine", app.path], environment: nil)
            return DoctorInstalledApp(
                path: app.path,
                version: app.version,
                bundleIdentifier: app.bundleIdentifier,
                codesignOK: codesign?.exitCode == 0,
                gatekeeperOK: gatekeeper?.exitCode == 0,
                quarantined: quarantine != nil && quarantine!.exitCode == 0
            )
        }

        let latestCheck: LatestCheck
        if offline {
            latestCheck = .skippedOffline
        } else {
            do {
                let release = try latest.latestRelease()
                latestCheck = .ok(version: release.version, tag: release.tag)
            } catch let error as IBError {
                latestCheck = .failed(error.message)
            } catch {
                latestCheck = .failed("Unknown error while checking the latest release.")
            }
        }

        let focus = focusGuard.assessment()
        let systemDir = environment["CONTROL_INSTALL_SYSTEM_APPS_DIR"] ?? "/Applications"
        let userDir = environment["CONTROL_INSTALL_USER_APPS_DIR"] ?? "\(NSHomeDirectory())/Applications"

        return DoctorInputs(
            machineArch: Self.machineArch(),
            isTranslated: runner.capture("/usr/sbin/sysctl", arguments: ["-n", "sysctl.proc_translated"], environment: nil)?.stdout
                .trimmingCharacters(in: .whitespacesAndNewlines) == "1",
            installed: installedInfo,
            systemAppsWritable: fileManager.isWritableFile(atPath: systemDir),
            userAppsWritable: fileManager.isWritableFile(atPath: userDir),
            diskAvailableBytes: Self.availableDiskBytes(fileManager: fileManager),
            missingTools: Self.missingTools(fileManager: fileManager, environment: environment),
            latest: latestCheck,
            focus: focus,
            lockState: InstallLock(environment: environment).state(),
            staleArtifacts: staleArtifacts(discovered: discovered, environment: environment),
            dataDirectoryExists: fileManager.fileExists(atPath: focus.dataFile),
            launchAgentStale: discovered.isEmpty && fileManager.fileExists(
                atPath: "\(NSHomeDirectory())/Library/LaunchAgents/com.control.studyapp.plist"
            )
        )
    }

    private func staleArtifacts(discovered: [InstalledApp], environment: [String: String]) -> [String] {
        var parents: Set<String> = []
        for app in discovered {
            parents.insert((app.path as NSString).deletingLastPathComponent)
        }
        if parents.isEmpty {
            if let dest = environment["CONTROL_INSTALL_DEST_DIR"], !dest.isEmpty {
                parents.insert(dest)
            } else {
                parents.insert(environment["CONTROL_INSTALL_SYSTEM_APPS_DIR"] ?? "/Applications")
                parents.insert(environment["CONTROL_INSTALL_USER_APPS_DIR"] ?? "\(NSHomeDirectory())/Applications")
            }
        }
        var found: [String] = []
        for parent in parents {
            guard let entries = try? fileManager.contentsOfDirectory(atPath: parent) else { continue }
            for entry in entries.sorted() where entry.hasPrefix(".Control.app.installing.")
                || entry.hasPrefix(".Control.app.backup.")
                || entry.hasPrefix(".Control.app.ibctrl-backup.") {
                found.append((parent as NSString).appendingPathComponent(entry))
            }
        }
        return found
    }

    static func machineArch() -> String {
        #if canImport(Darwin)
        var machine = utsname()
        uname(&machine)
        let mirror = Mirror(reflecting: machine.machine)
        var text = ""
        for child in mirror.children {
            if let value = child.value as? Int8 {
                if value == 0 { break }
                text.append(Character(UnicodeScalar(UInt8(bitPattern: value))))
            }
        }
        return text
        #else
        return "unknown"
        #endif
    }

    static func availableDiskBytes(fileManager: FileManager) -> Int64 {
        let home = URL(fileURLWithPath: NSHomeDirectory())
        if let values = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
           let capacity = values.volumeAvailableCapacityForImportantUsage {
            return Int64(capacity)
        }
        if let attributes = try? fileManager.attributesOfFileSystem(forPath: NSHomeDirectory()),
           let free = attributes[.systemFreeSize] as? NSNumber {
            return free.int64Value
        }
        return 0
    }

    static func missingTools(fileManager: FileManager, environment: [String: String]) -> [String] {
        let required = ["curl", "hdiutil", "codesign", "spctl", "ditto", "plutil", "lipo", "shasum"]
        let pathDirs = (environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")
            .split(separator: ":").map(String.init)
        return required.filter { tool in
            for dir in pathDirs {
                let candidate = (dir as NSString).appendingPathComponent(tool)
                if fileManager.isExecutableFile(atPath: candidate) {
                    return false
                }
            }
            return true
        }
    }
}
