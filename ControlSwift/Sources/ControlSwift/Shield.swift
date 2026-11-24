import Foundation
import AppKit
import ControlCore

struct ShieldStatus: Equatable {
    var webActive = false
    var appsActive = false
    var verified = false
    var irreversible = false
    var error: String?
    var active: Bool { webActive || appsActive }
    var label: String {
        if error != nil { return "Shield needs attention" }
        if irreversible { return "SelfControl active until expiry" }
        return active ? "Shield active" : "Shield off"
    }
}

struct ShieldPolicy: Equatable {
    var strategy = "none"
    var domains: [String] = []
    var apps: [String] = []
    var allowedApps: [String] = []
    var allowedDomains: [String] = []
    var appAllowlist = false
    var safariAllowlist = false

    static func list(_ value: [String]) -> [String] {
        Array(Set(value.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty })).sorted()
    }

    static func list(_ value: String?) -> [String] {
        list((value ?? "").components(separatedBy: CharacterSet(charactersIn: ",\n")))
    }

    static func resolve(_ session: ActiveSessionState?, enabled: Bool) -> ShieldPolicy {
        guard let session, enabled,
              session.blockingOverride != false,
              session.phase != "completed", session.phase != "idle",
              session.phase == "work" || session.allowBreakWebsites == false else {
            return ShieldPolicy()
        }
        return configured(for: session)
    }

    static func configured(for session: ActiveSessionState) -> ShieldPolicy {
        guard !session.isChillMode else { return ShieldPolicy() }
        return configured(strategy: session.blockingStrategy, domains: session.blocklist, apps: session.blockedApps,
                          allowedApps: session.allowedApps ?? [], allowedDomains: session.allowlist ?? [],
                          appAllowlist: session.appRestrictionMode == "allowlist",
                          browserAllowlist: session.websiteRestrictionMode == "allowlist")
    }

    static func configured(for mode: StudyMode) -> ShieldPolicy {
        guard mode.isChillMode != true else { return ShieldPolicy() }
        return configured(strategy: mode.blockingStrategy, domains: mode.blocklist, apps: mode.blockedApps,
                          allowedApps: mode.allowedApps ?? [], allowedDomains: mode.allowlist,
                          appAllowlist: mode.appRestrictionMode == "allowlist",
                          browserAllowlist: mode.websiteRestrictionMode == "allowlist")
    }

    private static func configured(strategy: String, domains: [String], apps: [String], allowedApps: [String],
                           allowedDomains: [String], appAllowlist: Bool, browserAllowlist: Bool) -> ShieldPolicy {
        guard strategy != "none" else { return ShieldPolicy() }
        let domains = HostsRules.domains(list(domains))
        let apps = list(apps)
        let allowedDomains = HostsRules.domains(list(allowedDomains))
        guard !domains.isEmpty || !apps.isEmpty || appAllowlist || (browserAllowlist && !allowedDomains.isEmpty) else {
            return ShieldPolicy()
        }
        return ShieldPolicy(strategy: strategy, domains: domains, apps: apps,
                            allowedApps: list(allowedApps), allowedDomains: allowedDomains,
                            appAllowlist: appAllowlist, safariAllowlist: browserAllowlist)
    }
}

@MainActor
protocol ShieldDriving: AnyObject {
    /// Called once for each application the Shield actually terminates while a
    /// protected session is active. Used by the distraction autopsy.
    var onDistraction: ((String) -> Void)? { get set }
    func sync(session: ActiveSessionState?, enabled: Bool, now: Date) -> ShieldStatus
}

struct AppIdentity: Equatable {
    var name: String
    var path: String
    var bundleID: String
    var executable: String

    static func eligible(_ path: String, home: String = NSHomeDirectory()) -> Bool {
        let normalized = URL(fileURLWithPath: path).standardized.path
        guard normalized.hasSuffix(".app"),
              let root = ["/Applications/", "/System/Applications/", home + "/Applications/"].first(where: { normalized.hasPrefix($0) }) else {
            return false
        }
        return !normalized.dropFirst(root.count).split(separator: "/").dropLast().contains { $0.lowercased().hasSuffix(".app") }
    }

    func matches(_ entries: [String]) -> Bool {
        let names = [name, URL(fileURLWithPath: path).deletingPathExtension().lastPathComponent, executable, bundleID].map { $0.lowercased() }
        return entries.contains { entry in
            if entry.hasPrefix("/") {
                return URL(fileURLWithPath: entry).standardized.path.lowercased() == path.lowercased()
            }
            let cleaned = entry.replacingOccurrences(of: #"\.app$"#, with: "", options: .regularExpression).lowercased()
            return names.contains(cleaned)
        }
    }
}

@MainActor
protocol ShieldSystem {
    var selfControlAvailable: Bool { get }
    func hosts(_ domains: [String], now: Date) throws
    func hostsActive() -> Bool
    func selfControlRunning() throws -> Bool
    func startSelfControl(domains: [String], minutes: Int) throws
    func installedApps() -> [AppIdentity]
    func enforce(apps: [AppIdentity], allowedSafariDomains: [String], chromeAllowedDomains: [String]?, now: Date) throws
}

@MainActor
final class NativeShield: ShieldDriving {
    var onDistraction: ((String) -> Void)? {
        didSet {
            if let system = system as? MacShieldSystem { system.onDistraction = onDistraction }
        }
    }
    private let system: ShieldSystem
    private var lastPolicy: ShieldPolicy?
    private var lastWeb = Date.distantPast
    private var lastApps = Date.distantPast
    private var lastDiscovery = Date.distantPast
    private var failedAt = Date.distantPast
    private var lastStatus = ShieldStatus()
    private var installed: [AppIdentity] = []

    init(system: ShieldSystem? = nil) {
        self.system = system ?? MacShieldSystem()
        if let mac = self.system as? MacShieldSystem { mac.onDistraction = onDistraction }
    }

    func sync(session: ActiveSessionState?, enabled: Bool, now: Date) -> ShieldStatus {
        let desired = ShieldPolicy.resolve(session, enabled: enabled)
        let changed = desired != lastPolicy
        if !changed, lastStatus.error != nil, now.timeIntervalSince(failedAt) < 10 { return lastStatus }
        var status = lastStatus
        var errors: [String] = []

        if changed || now.timeIntervalSince(lastWeb) >= 30 {
            do {
                let irreversible = system.selfControlAvailable ? try system.selfControlRunning() : false
                status.irreversible = irreversible
                if desired.strategy == "selfcontrol", !desired.domains.isEmpty, system.selfControlAvailable {
                    if !irreversible {
                        let remaining = session.map { max(1, min(1440, Int(ceil(Double($0.remainingSeconds(at: now)) / 60)) + max(0, $0.totalCycles - $0.currentCycle) * ($0.workDurationMins + $0.breakDurationMins) + $0.breakDurationMins)) } ?? 25
                        try system.startSelfControl(domains: desired.domains, minutes: remaining)
                        guard try system.selfControlRunning() else {
                            throw ControlError.invalid("SelfControl did not confirm an active block.")
                        }
                    } else if changed, let prior = lastPolicy, prior.domains != desired.domains {
                        errors.append("Existing SelfControl block cannot be replaced or removed before expiry.")
                    }
                    try system.hosts([], now: now)
                    status.webActive = true
                    status.irreversible = true
                    status.verified = true
                } else {
                    try system.hosts(desired.domains, now: now)
                    status.webActive = system.hostsActive() || irreversible
                    status.verified = desired.domains.isEmpty || system.hostsActive()
                }
                lastWeb = now
            } catch {
                errors.append(error.localizedDescription)
                status.webActive = system.hostsActive() || status.irreversible
                status.verified = false
            }
        }

        if changed || now.timeIntervalSince(lastApps) >= 2 {
            if changed || now.timeIntervalSince(lastDiscovery) >= 30 || installed.isEmpty {
                installed = system.installedApps()
                lastDiscovery = now
            }
            let protected = ["com.apple.finder", "com.apple.dock", "com.apple.systemuiserver",
                             "com.apple.loginwindow", "com.apple.controlcenter",
                             Bundle.main.bundleIdentifier ?? "com.control.swift"]
            let sharedChrome = desired.appAllowlist && installed.contains { $0.bundleID.hasPrefix("com.google.Chrome.app.") && $0.matches(desired.allowedApps) }
            let targets = installed.filter { app in
                guard AppIdentity.eligible(app.path),
                      !protected.contains(app.bundleID.lowercased()),
                      app.path != Bundle.main.bundlePath,
                      !["control", "controlswift"].contains(app.name.lowercased()) else { return false }
                if sharedChrome && app.bundleID == "com.google.Chrome" { return false }
                return desired.appAllowlist ? !app.matches(desired.allowedApps) : app.matches(desired.apps)
            }
            status.appsActive = !targets.isEmpty
            if !desired.apps.isEmpty, !desired.appAllowlist, targets.isEmpty {
                errors.append("No installed applications match the blocklist.")
            }
            if desired.appAllowlist, targets.isEmpty {
                errors.append("No applications available to verify the app allowlist.")
            }
            let safariAllowed = installed.contains { $0.bundleID == "com.apple.Safari" && $0.matches(desired.allowedApps) }
            do {
                try system.enforce(apps: targets,
                                   allowedSafariDomains: desired.appAllowlist && desired.safariAllowlist && safariAllowed ? desired.allowedDomains : [],
                                   chromeAllowedDomains: sharedChrome ? (desired.safariAllowlist ? desired.allowedDomains : []) : nil,
                                   now: now)
            } catch {
                errors.append(error.localizedDescription)
            }
            lastApps = now
        }
        status.error = errors.isEmpty ? nil : errors.joined(separator: " ")
        if status.error != nil { failedAt = now }
        lastStatus = status
        lastPolicy = desired
        return status
    }
}

// Fixed executable + argv, never shell interpolation. Output is a file so a
// full pipe cannot deadlock the timeout.
enum NativeCommand {
    static func run(_ path: String, _ arguments: [String], input: Data? = nil, timeout: TimeInterval = 5) throws -> String {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("control-command-\(UUID().uuidString)")
        FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
        defer { try? FileManager.default.removeItem(at: url) }
        let output = try FileHandle(forWritingTo: url)
        defer { try? output.close() }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        process.standardOutput = output
        process.standardError = output
        let pipe = Pipe()
        process.standardInput = input == nil ? FileHandle.nullDevice : pipe.fileHandleForReading
        try process.run()
        if let input {
            DispatchQueue.global().async {
                try? pipe.fileHandleForWriting.write(contentsOf: input)
                try? pipe.fileHandleForWriting.close()
            }
        }
        let end = Date().addingTimeInterval(timeout)
        while process.isRunning, Date() < end { Thread.sleep(forTimeInterval: 0.01) }
        if process.isRunning {
            process.terminate()
            Thread.sleep(forTimeInterval: 0.05)
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
            process.waitUntilExit()
            throw ControlError.invalid("\(URL(fileURLWithPath: path).lastPathComponent) timed out.")
        }
        process.waitUntilExit()
        let text = String(data: try Data(contentsOf: url), encoding: .utf8) ?? ""
        guard process.terminationStatus == 0 else {
            throw ControlError.invalid(String(text.prefix(1500)).trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return text
    }
}

@MainActor
final class MacShieldSystem: ShieldSystem {
    static let helper = "/Library/PrivilegedHelperTools/com.control.swift.hosts"
    let selfControlCLI = "/Applications/SelfControl.app/Contents/MacOS/selfcontrol-cli"
    private var terminating: [pid_t: Date] = [:]
    private var pendingKill: [pid_t: (name: String, at: Date)] = [:]
    var onDistraction: ((String) -> Void)?

    var selfControlAvailable: Bool { FileManager.default.isExecutableFile(atPath: selfControlCLI) }

    func hostsActive() -> Bool {
        ((try? String(contentsOfFile: "/private/etc/hosts", encoding: .utf8))?.contains(HostsRules.begin)) ?? false
    }

    func hosts(_ domains: [String], now: Date) throws {
        if domains.isEmpty, !hostsActive() { return }
        guard FileManager.default.isExecutableFile(atPath: Self.helper) else {
            throw ControlError.invalid("Website helper is not installed. Install it from Settings to enable hosts blocking.")
        }
        let input = domains.isEmpty ? nil : try JSONEncoder().encode(HostsLease(domains: domains, expires: Date().addingTimeInterval(90)))
        _ = try NativeCommand.run("/usr/bin/sudo", ["-n", Self.helper, domains.isEmpty ? "clear" : "apply"], input: input)
        if !domains.isEmpty {
            let hosts = try String(contentsOfFile: "/private/etc/hosts", encoding: .utf8)
            guard hosts.contains(HostsRules.section(domains)) else {
                throw ControlError.invalid("Hosts rules failed readback.")
            }
        }
    }

    func selfControlRunning() throws -> Bool {
        try NativeCommand.run(selfControlCLI, ["is-running"]).contains("YES")
    }

    func startSelfControl(domains: [String], minutes: Int) throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("control-selfcontrol-\(UUID().uuidString)")
        try Data(HostsRules.expanded(domains).joined(separator: "\n").utf8).write(to: file, options: .withoutOverwriting)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        defer { try? FileManager.default.removeItem(at: file) }
        let end = ISO8601DateFormatter().string(from: Date().addingTimeInterval(Double(minutes * 60)))
        _ = try NativeCommand.run(selfControlCLI, ["start", "--blocklist", file.path, "--enddate", end], timeout: 30)
    }

    func installedApps() -> [AppIdentity] {
        var apps: [AppIdentity] = []
        for root in ["/Applications", "/System/Applications", NSHomeDirectory() + "/Applications"] {
            guard let walk = FileManager.default.enumerator(at: URL(fileURLWithPath: root),
                                                           includingPropertiesForKeys: [.isDirectoryKey],
                                                           options: [.skipsHiddenFiles]) else { continue }
            for case let url as URL in walk where url.pathExtension == "app" {
                walk.skipDescendants()
                guard AppIdentity.eligible(url.path), let bundle = Bundle(url: url) else { continue }
                apps.append(AppIdentity(
                    name: bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
                        ?? bundle.object(forInfoDictionaryKey: "CFBundleName") as? String
                        ?? url.deletingPathExtension().lastPathComponent,
                    path: url.standardized.path,
                    bundleID: bundle.bundleIdentifier ?? "",
                    executable: bundle.executableURL?.lastPathComponent ?? ""
                ))
            }
        }
        return apps
    }

    func enforce(apps: [AppIdentity], allowedSafariDomains: [String], chromeAllowedDomains: [String]?, now: Date) throws {
        var failed: [String] = []
        let running = NSWorkspace.shared.runningApplications
        let blockedPaths = apps.map(\.path)
        var targets = running.filter { $0.processIdentifier != getpid() && $0.bundleURL.map { blockedPaths.contains($0.standardized.path) } == true }

        // Flush distraction events for apps that exited after a graceful TERM.
        if !pendingKill.isEmpty {
            let alive = Set(running.map(\.processIdentifier))
            for (pid, info) in pendingKill {
                if !alive.contains(pid) || running.first(where: { $0.processIdentifier == pid })?.isTerminated == true {
                    pendingKill.removeValue(forKey: pid)
                    onDistraction?(info.name)
                } else if now.timeIntervalSince(info.at) > 30 {
                    pendingKill.removeValue(forKey: pid)
                }
            }
        }

        if !allowedSafariDomains.isEmpty, let safari = running.first(where: { $0.bundleIdentifier == "com.apple.Safari" }) {
            do {
                let result = try NativeCommand.run("/usr/bin/osascript", ["-e", "tell application \"Safari\"\nset allURLs to \"\"\nrepeat with d in documents\nset allURLs to allURLs & (URL of d) & linefeed\nend repeat\nreturn allURLs\nend tell"], timeout: 4)
                let urls = result.split(whereSeparator: \.isNewline)
                let allowed = !urls.isEmpty && urls.allSatisfy { raw in
                    guard let host = URL(string: String(raw))?.host?.lowercased() else { return false }
                    return allowedSafariDomains.contains { host == $0 || host.hasSuffix("." + $0) }
                }
                if !allowed { targets.append(safari) }
            } catch {
                targets.append(safari)
                failed.append("Safari Automation access unavailable; Safari is restricted until verification succeeds.")
            }
        }

        if let domains = chromeAllowedDomains, let chrome = running.first(where: { $0.bundleIdentifier == "com.google.Chrome" }) {
            if domains.isEmpty {
                targets.append(chrome)
                failed.append("Allowed Chrome web app has no permitted website.")
            } else {
                let checks = HostsRules.domains(domains).flatMap { domain in
                    ["theURL is \"https://\(domain)\"", "theURL starts with \"https://\(domain)/\"", "theURL starts with \"https://\(domain)?\""]
                }.joined(separator: " or ")
                do {
                    _ = try NativeCommand.run("/usr/bin/osascript", ["-e", "tell application \"Google Chrome\"\nrepeat with w in (get windows)\nset permitted to true\nrepeat with t in (get tabs of w)\nset theURL to URL of t\nif not (\(checks)) then set permitted to false\nend repeat\nif not permitted then close w\nend repeat\nend tell"], timeout: 5)
                } catch {
                    targets.append(chrome)
                    failed.append("Chrome Automation access unavailable; browser restricted.")
                }
            }
        }

        let pids = Set(targets.map(\.processIdentifier))
        terminating = terminating.filter { pids.contains($0.key) }
        for app in targets {
            if let since = terminating[app.processIdentifier], now.timeIntervalSince(since) >= 1.6 {
                let killed = app.forceTerminate() || app.isTerminated
                if killed {
                    pendingKill.removeValue(forKey: app.processIdentifier)
                    onDistraction?(app.localizedName ?? "Application")
                } else {
                    failed.append(app.localizedName ?? "Application")
                }
            } else if terminating[app.processIdentifier] == nil {
                terminating[app.processIdentifier] = now
                pendingKill[app.processIdentifier] = (app.localizedName ?? "Application", now)
                _ = app.terminate()
            }
        }
        if !failed.isEmpty {
            throw ControlError.invalid("Could not fully enforce: " + failed.joined(separator: ", "))
        }
    }
}
