import Foundation
import CryptoKit
#if canImport(Darwin)
import Darwin
#endif

/// Empty C signal handler installed in the CLI process while the engine
/// runs (see BundledInstallerEngine). Caught dispositions reset to the
/// default across exec, so the engine child keeps its own Ctrl-C trap,
/// while this process survives the signal and can report the outcome.
private func ibctrlNoopSignalHandler(_ signo: Int32) {}

enum SHA256Hex {
    static func digest(of data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

/// Runs the canonical installer engine. Returns the engine's exit code;
/// throws only for failures in preparing the embedded script itself
/// (the engine's own stage-by-stage output explains all other failures).
public protocol EngineRunning {
    func install(launch: Bool, destDir: String?, allowUnsigned: Bool) throws -> Int32
}

/// Executes the copy of `src/website/v1/public/install.sh` embedded in this
/// binary at build time. The bytes are checksum-verified, written to a
/// private temporary file, and run with the system bash — a mutable remote
/// script is never downloaded or executed, and the caller's environment
/// (including test overrides such as `CONTROL_INSTALL_API_URL`) is passed
/// through to the engine unchanged. Streams are inherited so download
/// progress and stage messages stay live.
///
/// The caller (install/update services) holds the shared install lock for
/// the whole run; `CONTROL_INSTALL_LOCK_HELD=1` tells the engine not to
/// acquire it a second time.
public struct BundledInstallerEngine: EngineRunning {
    private let fileManager: FileManager
    private let environment: [String: String]

    public init(
        fileManager: FileManager = .default,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) {
        self.fileManager = fileManager
        self.environment = environment
    }

    public func install(launch: Bool, destDir: String?, allowUnsigned: Bool) throws -> Int32 {
        let script = try EmbeddedInstallScript.decoded()
        let workDir = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("ibctrl-engine-\(UUID().uuidString)")
        do {
            try fileManager.createDirectory(atPath: workDir, withIntermediateDirectories: true)
            try fileManager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: workDir)
        } catch {
            throw IBError.generic("Could not create a temporary directory for the installer.")
        }
        defer { try? fileManager.removeItem(atPath: workDir) }

        let scriptPath = (workDir as NSString).appendingPathComponent("install.sh")
        do {
            try script.write(to: URL(fileURLWithPath: scriptPath), options: [])
            try fileManager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: scriptPath)
        } catch {
            throw IBError.generic("Could not write the embedded installer to \(scriptPath).")
        }

        // The engine is only ever invoked after the CLI has printed its
        // plan and obtained explicit consent (a --yes flag or an accepted
        // prompt), so consent is forwarded with --yes; the engine still
        // prints its own authoritative plan before downloading.
        var arguments = [scriptPath, "--yes"]
        arguments.append(launch ? "--launch" : "--no-launch")
        if let destDir, !destDir.isEmpty {
            arguments.append("--dest-dir")
            arguments.append(destDir)
        }

        let process = Process()
        // A thin /bin/sh wrapper resets INT/TERM to their default
        // dispositions (the parent ignores them, see below, and ignored
        // dispositions are inherited across exec) so the engine's own
        // Ctrl-C trap can fire; it then execs bash on the embedded script.
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", "trap - INT TERM; exec /bin/bash \"$@\"", "ibctrl-engine"] + arguments
        var childEnvironment = environment
        childEnvironment["CONTROL_INSTALL_LOCK_HELD"] = "1"
        if allowUnsigned {
            // Explicit opt-in forwarded to the engine: Gatekeeper
            // rejection (unsigned/notarized) warns instead of aborting.
            // Digest and codesign verification are unaffected.
            childEnvironment["CONTROL_INSTALL_ALLOW_UNSIGNED"] = "1"
        }
        process.environment = childEnvironment
        process.standardOutput = FileHandle.standardOutput
        process.standardError = FileHandle.standardError
        process.standardInput = FileHandle.standardInput
        // Install a no-op handler for SIGINT/SIGTERM in this process while
        // the engine runs. The engine shares the terminal's process group,
        // so Ctrl-C reaches it directly and its trap detaches mounts and
        // removes staging before exiting 130; the handler here lets this
        // process observe that clean exit (and release the install lock)
        // instead of dying instantly and orphaning the engine. Previous
        // dispositions are restored afterwards either way. (SIG_IGN would
        // be inherited across exec and mute the engine's own trap; a
        // caught disposition resets to default on exec, as required.)
        let previousInt = signal(SIGINT, ibctrlNoopSignalHandler)
        let previousTerm = signal(SIGTERM, ibctrlNoopSignalHandler)
        defer {
            _ = signal(SIGINT, previousInt)
            _ = signal(SIGTERM, previousTerm)
        }

        do {
            try process.run()
        } catch {
            throw IBError.generic("Could not start the installer engine (/bin/bash).")
        }
        process.waitUntilExit()
        if process.terminationReason == .exit {
            return process.terminationStatus
        }
        return 128 + process.terminationStatus
    }
}
