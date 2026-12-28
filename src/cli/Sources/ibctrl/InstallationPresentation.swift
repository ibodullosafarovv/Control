import Foundation
import IBCtrlCore

struct InstallationPresentation {
    let console: Console
    let prompter: SystemPrompter

    func confirm(_ confirmation: InstallationConfirmation) -> Bool {
        switch confirmation {
        case .install(let release): return prompter.confirm("Install Control \(release.tag) now?")
        case .update(let release): return prompter.confirm("Update Control to \(release.tag) now?")
        case .uninstall: return prompter.confirm("Remove Control now?")
        }
    }

    func report(_ event: InstallationEvent) {
        switch event {
        case .engineOutput(let output):
            switch output {
            case .stdout(let data): FileHandle.standardOutput.write(data)
            case .stderr(let data): FileHandle.standardError.write(data)
            }
        case let .installPlan(release, installed, assessment, destination, allowUnsigned):
            console.print("")
            console.print(console.bold("Control \(release.tag) is ready to install:"))
            console.print("  Source:      \(release.assetURL.absoluteString)")
            console.print("  Download:    \(ByteCountFormatter.string(fromByteCount: release.size, countStyle: .file)) (\(ReleaseAsset.name))")
            console.print("  SHA-256:     \(release.sha256)")
            if let destination, !destination.isEmpty {
                console.print("  Install to:  \(destination)/Control.app")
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
        case .updateNotInstalled(let release): console.print("Control is not installed yet; update will install \(release.tag).")
        case let .upToDate(current, release): console.print("Control \(current) is installed; \(release.tag) is the latest available. Nothing to do.")
        case .installed(let release): console.stage("Control \(release.tag) installed successfully.")
        case let .installedLocation(version, path): console.print("Installed version: \(version) at \(path)")
        case .quarantineCleared(let path): console.print("Cleared quarantine on \(path) (unsigned build).")
        case .quarantineClearFailed(let path): console.warning("Could not clear quarantine on \(path). Clear it manually: xattr -dr com.apple.quarantine \(path)")
        case .dataPreserved(let uninstall): console.print(uninstall ? "Your Control data in ~/.control-app was preserved." : "Your existing Control data was not modified.")
        case .launchHint: console.print("Run `ibctrl open` to launch Control.")
        case .uninstallPlan(let targets):
            console.print("")
            console.print(console.bold("Control will be removed from:"))
            for target in targets {
                console.print("  \(target.path)\(target.version.map { " (\($0))" } ?? "")")
            }
            console.print("  Your Control data in ~/.control-app will be preserved.")
            console.print("")
        case .removed(let path): console.stage("Removed \(path)")
        }
    }
}
