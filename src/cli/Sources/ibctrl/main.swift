import ArgumentParser
import Foundation
import IBCtrlCore

// MARK: - Wiring (real system providers)

struct AppEnvironment {
    let console: Console
    let latest: GitHubReleaseFetcher
    let apps: AppDiscovery
    let focus: SystemFocusGuard
    let prompter: SystemPrompter
    let engine: BundledInstallerEngine
    let lock: InstallLock
    let running: SystemRunningControls
    let runner: SystemProcessRunner

    static func make(destDir: String? = nil) -> AppEnvironment {
        let console = Console()
        return AppEnvironment(
            console: console,
            latest: GitHubReleaseFetcher(),
            apps: AppDiscovery(destDirOverride: destDir),
            focus: SystemFocusGuard(),
            prompter: SystemPrompter(console: console),
            engine: BundledInstallerEngine(),
            lock: InstallLock(),
            running: SystemRunningControls(),
            runner: SystemProcessRunner()
        )
    }

    var mutating: MutatingServices {
        MutatingServices(
            console: console,
            latest: latest,
            apps: apps,
            focus: focus,
            prompter: prompter,
            engine: engine,
            lock: lock
        )
    }

    var opening: OpenService {
        OpenService(console: console, apps: apps, running: running) { path in
            let result = SystemProcessRunner().capture("/usr/bin/open", arguments: [path], environment: nil)
            return result?.exitCode == 0
        }
    }
}

/// Runs a throwing body, translating IBError into ArgumentParser's
/// ExitCode after printing the message once.
func execute(_ environment: AppEnvironment, _ body: () throws -> Void) throws {
    do {
        try body()
    } catch let error as IBError {
        environment.console.error(error.message)
        throw ExitCode(error.exitCode)
    }
}

// MARK: - Shared read-only reports

func runVersion(_ env: AppEnvironment, offline: Bool) throws {
    env.console.print("ibctrl \(CLIVersion.value)")
    let installed = env.apps.installedApps()
    if installed.isEmpty {
        env.console.print("Control (installed): not installed")
    } else {
        for app in installed {
            env.console.print("Control (installed): \(app.version ?? "unknown version") (\(app.path))")
        }
    }
    if offline {
        env.console.print("Control (latest):    not checked (--offline)")
        return
    }
    do {
        let release = try env.latest.latestRelease()
        env.console.print("Control (latest):    \(release.version) (\(release.tag))")
        if let current = installed.compactMap(\.semVer).max() {
            if current < release.version {
                env.console.print("Update available:      \(current) -> \(release.version)")
            } else if current == release.version {
                env.console.print("Status:                up to date")
            } else {
                env.console.print("Status:                installed build (\(current)) is newer than the latest release (\(release.version))")
            }
        }
    } catch let error as IBError {
        env.console.warning(error.message)
        throw ExitCode(error.exitCode)
    }
}

func runStatus(_ env: AppEnvironment, offline: Bool) throws {
    let installed = env.apps.installedApps()
    if installed.isEmpty {
        env.console.print("Installed:  not installed — run `ibctrl install`")
    } else {
        for app in installed {
            var line = "Installed:  \(app.version ?? "unknown version")"
            line += " (\(app.path))"
            if let modified = app.modified {
                line += " · modified \(modified.formatted(date: .abbreviated, time: .shortened))"
            }
            env.console.print(line)
        }
        if installed.count > 1 {
            env.console.warning("Multiple Control copies are installed; install/update replaces every writable copy.")
        }
    }

    let assessment = env.focus.assessment()
    if assessment.running.isEmpty {
        env.console.print("Running:    no")
    } else {
        let descriptions = assessment.running.map { "pid \($0.pid) (\($0.appPath))" }
        env.console.print("Running:    yes — \(descriptions.joined(separator: ", "))")
    }
    let sessionText: String
    switch assessment.persisted {
    case .none: sessionText = "none"
    case .active: sessionText = "active (install/update/uninstall will refuse until it ends)"
    case .unknown: sessionText = "unknown (saved state unreadable: \(assessment.dataFile))"
    }
    env.console.print("Focus:      \(sessionText)")

    if offline {
        env.console.print("Update:     not checked (--offline)")
    } else if installed.isEmpty {
        env.console.print("Update:     run `ibctrl install`")
    } else {
        do {
            let release = try env.latest.latestRelease()
            if let current = installed.compactMap(\.semVer).max(), current < release.version {
                env.console.print("Update:     available — \(current) -> \(release.version) (run `ibctrl update`)")
            } else {
                env.console.print("Update:     none — \(release.tag) is the latest release")
            }
        } catch let error as IBError {
            env.console.print("Update:     unknown (\(error.message))")
        }
    }
    env.console.print("Data:       \(env.focus.dataDirectory) (preserved by install/update/uninstall)")
}

func runDoctor(_ env: AppEnvironment, offline: Bool) throws {
    let gatherer = SystemDoctorGatherer(runner: env.runner)
    let inputs = gatherer.gather(offline: offline, latest: env.latest, apps: env.apps, focusGuard: env.focus)
    let checks = DoctorEvaluator.evaluate(inputs)
    env.console.print(env.console.bold("ibctrl doctor"))
    env.console.print("")
    var failures = 0
    var warnings = 0
    for check in checks {
        let label: String
        switch check.level {
        case .pass: label = "PASS"
        case .warn: label = "WARN"; warnings += 1
        case .fail: label = "FAIL"; failures += 1
        }
        env.console.print("\(label)  \(check.name): \(check.detail)")
    }
    env.console.print("")
    if failures > 0 {
        env.console.print("\(failures) failure(s), \(warnings) warning(s) — see above.")
        throw ExitCode(Int32(1))
    } else if warnings > 0 {
        env.console.print("No failures. \(warnings) warning(s) — see above.")
    } else {
        env.console.print("All checks passed.")
    }
}

// MARK: - Commands

struct InstallCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "install", abstract: "Download, verify, and install Control.")
    }

    @Flag(name: .long, help: "Skip the confirmation prompt (the plan is still printed).")
    var yes = false

    @Flag(name: .long, help: "Launch Control after a successful install.")
    var launch = false

    @Flag(name: .long, help: "Install even if Gatekeeper rejects the build as unsigned/notarized. SHA-256 and code-signature verification still run; quarantine is cleared automatically after install.")
    var allowUnsigned = false

    @Option(name: .long, help: "Install into DIR/Control.app instead of /Applications or ~/Applications.")
    var destDir: String?

    func run() throws {
        let env = AppEnvironment.make(destDir: destDir)
        try execute(env) {
            try env.mutating.install(assumeYes: yes, launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
        }
    }
}

struct UpdateCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "update", abstract: "Install a newer release when available.")
    }

    @Flag(name: .long, help: "Skip the confirmation prompt (the plan is still printed).")
    var yes = false

    @Flag(name: .long, help: "Launch Control after a successful update.")
    var launch = false

    @Flag(name: .long, help: "Install even if Gatekeeper rejects the build as unsigned/notarized. SHA-256 and code-signature verification still run; quarantine is cleared automatically after install.")
    var allowUnsigned = false

    @Option(name: .long, help: "Install into DIR/Control.app instead of /Applications or ~/Applications.")
    var destDir: String?

    func run() throws {
        let env = AppEnvironment.make(destDir: destDir)
        try execute(env) {
            try env.mutating.update(assumeYes: yes, launch: launch, destDir: destDir, allowUnsigned: allowUnsigned)
        }
    }
}

struct UninstallCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "uninstall", abstract: "Remove Control after confirmation; keep your data.")
    }

    @Flag(name: .long, help: "Skip the confirmation prompt (the removal plan is still printed).")
    var yes = false

    func run() throws {
        let env = AppEnvironment.make()
        try execute(env) {
            try env.mutating.uninstall(assumeYes: yes)
        }
    }
}

struct VersionCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "version", abstract: "Show CLI, installed, and latest versions.")
    }

    @Flag(name: .long, help: "Do not check for the latest release.")
    var offline = false

    func run() throws {
        let env = AppEnvironment.make()
        // runVersion throws ExitCode directly for network failures after
        // printing the local information and a warning.
        try runVersion(env, offline: offline)
    }
}

struct DoctorCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "doctor", abstract: "Diagnose installation and system issues.")
    }

    @Flag(name: .long, help: "Skip the network connectivity check.")
    var offline = false

    func run() throws {
        let env = AppEnvironment.make()
        try runDoctor(env, offline: offline)
    }
}

struct OpenCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "open", abstract: "Launch Control.")
    }

    func run() throws {
        let env = AppEnvironment.make()
        try execute(env) {
            try env.opening.open()
        }
    }
}

struct StatusCommand: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(commandName: "status", abstract: "Show install, running, focus, and update status.")
    }

    @Flag(name: .long, help: "Do not check whether an update is available.")
    var offline = false

    func run() throws {
        let env = AppEnvironment.make()
        try runStatus(env, offline: offline)
    }
}

// MARK: - Root

@main
struct IBCtrlRoot: ParsableCommand {
    static var configuration: CommandConfiguration {
        CommandConfiguration(
            commandName: "ibctrl",
            abstract: "The official CLI for Control on macOS.",
            version: CLIVersion.value,
            subcommands: [
                InstallCommand.self,
                UpdateCommand.self,
                UninstallCommand.self,
                VersionCommand.self,
                DoctorCommand.self,
                OpenCommand.self,
                StatusCommand.self,
            ]
        )
    }

    static func main() {
        let arguments = Array(CommandLine.arguments.dropFirst())
        switch arguments {
        case ["--help"], ["-h"], ["help"]:
            printHelp(console: Console())
        default:
            Self.main(arguments)
        }
    }

    private static func printHelp(console: Console) {
        func row(_ name: String, _ description: String) {
            let padding = String(repeating: " ", count: max(2, 16 - name.count))
            console.print("  \(console.bold(name))\(padding)\(description)")
        }

        console.print("")
        console.print("""
                   ▄▄▄████████████▄▄▄
               ▄████████████████████████▄
            ▄████████▀▀▀▀▀▀▀▀▀▀██████████▄
           ███████▀                ▀██████▀
          ██████▀
         ██████                      ▄████▄
         ██████                     ████████
         ██████                      ▀████▀
          ██████▄
           ███████▄                ▄██████▄
            ▀████████▄▄▄▄▄▄▄▄▄▄██████████▀
               ▀████████████████████████▀
                   ▀▀▀████████████▀▀▀
        """)
        console.print("")
        console.print("  " + console.bold("ibctrl") + " " + console.dim("v\(CLIVersion.value)") + "  |  Control for macOS")
        console.print("")
        console.print(console.dim("  ------------------------------------------------------------"))
        console.print("")
        console.print(console.bold("  USAGE"))
        console.print("  ibctrl <command> [options]")
        console.print("")
        console.print(console.bold("  COMMANDS"))
        for command in configuration.subcommands {
            let config = command.configuration
            guard config.shouldDisplay, let name = config.commandName else { continue }
            row(name, config.abstract)
        }
        row("help", "Show help for a command.")
        console.print("")
        console.print(console.bold("  OPTIONS"))
        row("-h, --help", "Show this guide.")
        row("--version", "Print the CLI version.")
        console.print("")
        console.print(console.dim("  ------------------------------------------------------------"))
        console.print("  Run " + console.bold("ibctrl") + " to open the interactive menu.")
        console.print("  Run " + console.bold("ibctrl <command> --help") + " for command options.")
        console.print("")
    }

    /// No arguments: interactive menu on a terminal, numbered list on a
    /// pipe. One action runs, then the process exits.
    func run() throws {
        let env = AppEnvironment.make()
        let items = [
            "Install Control",
            "Update Control",
            "Status",
            "Doctor",
            "Open Control",
            "Version",
            "Uninstall Control",
            "Quit",
        ]
        switch InteractiveMenu.choose(title: "ibctrl — Control CLI", items: items, console: env.console) {
        case .cancelled:
            return
        case let .index(index):
            switch items[index] {
            case "Install Control":
                try execute(env) {
                    try env.mutating.install(assumeYes: false, launch: false, destDir: nil, allowUnsigned: false)
                }
            case "Update Control":
                try execute(env) {
                    try env.mutating.update(assumeYes: false, launch: false, destDir: nil, allowUnsigned: false)
                }
            case "Status":
                try runStatus(env, offline: false)
            case "Doctor":
                try runDoctor(env, offline: false)
            case "Open Control":
                try execute(env) {
                    try env.opening.open()
                }
            case "Version":
                try runVersion(env, offline: false)
            case "Uninstall Control":
                try execute(env) {
                    try env.mutating.uninstall(assumeYes: false)
                }
            default: // Quit
                return
            }
        }
    }
}
