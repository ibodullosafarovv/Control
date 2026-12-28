import Foundation
import CryptoKit

enum SHA256Hex {
    static func digest(of data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

/// Raw chunks preserve stream identity and bytes, including partial UTF-8 sequences.
public enum EngineOutput {
    case stdout(Data)
    case stderr(Data)
}

/// Returns the process exit status, or 128 plus its terminating signal.
public protocol EngineRunning {
    func install(release: Release, launch: Bool, destDir: String?, allowUnsigned: Bool,
                 onOutput: @escaping (EngineOutput) -> Void) throws -> Int32
}

/// Executes the copy of `src/website/v1/public/install.sh` embedded in this
/// binary at build time. The bytes are checksum-verified, written to a
/// private temporary file, and run with the system bash — a mutable remote
/// script is never downloaded or executed, and the caller's environment
/// (including test overrides such as `CONTROL_INSTALL_API_URL`) is passed
/// through apart from explicit options. Output is delivered as stream-tagged bytes.
/// Callbacks run on reader threads, are serialized, and finish before the method returns.
///
/// The caller (install/update services) holds the shared install lock for
/// the whole run; `CONTROL_INSTALL_LOCK_HELD=1` tells the engine not to
/// acquire it a second time.
public struct BundledInstallerEngine: EngineRunning {
    private let fileManager: FileManager
    private let environment: [String: String]
    private let processChanged: (Int32?) -> Void

    public init(
        fileManager: FileManager = .default,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        processChanged: @escaping (Int32?) -> Void = { _ in }
    ) {
        self.fileManager = fileManager
        self.environment = environment
        self.processChanged = processChanged
    }

    public func install(release: Release, launch: Bool, destDir: String?, allowUnsigned: Bool,
                        onOutput: @escaping (EngineOutput) -> Void) throws -> Int32 {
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

        var childEnvironment = Self.explicitEnvironment(environment, launch: launch, allowUnsigned: allowUnsigned)
        childEnvironment["CONTROL_INSTALL_LOCK_HELD"] = "1"
        childEnvironment["CONTROL_INSTALL_APPROVED_TAG"] = release.tag
        childEnvironment["CONTROL_INSTALL_APPROVED_URL"] = release.assetURL.absoluteString
        childEnvironment["CONTROL_INSTALL_APPROVED_SHA256"] = release.sha256
        childEnvironment["CONTROL_INSTALL_APPROVED_SIZE"] = String(release.size)
        // Reset dispositions before exec, including when a CLI host has installed
        // handlers to survive terminal signals while the child cleans up.
        return try Self.run(executable: "/bin/sh",
                            arguments: ["-c", "trap - INT TERM; exec /bin/bash \"$@\"", "ibctrl-engine"] + arguments,
                            environment: childEnvironment, onOutput: onOutput, processChanged: processChanged)
    }

    /// Drains both pipes concurrently. Delivery is serialized, but ordering
    /// between the two streams is inherently unspecified.
    static func run(executable: String, arguments: [String], environment: [String: String],
                    onOutput: @escaping (EngineOutput) -> Void,
                    processChanged: (Int32?) -> Void = { _ in }) throws -> Int32 {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = environment
        process.standardInput = FileHandle.nullDevice
        let stdout = Pipe()
        let stderr = Pipe()
        process.standardOutput = stdout
        process.standardError = stderr
        do {
            try process.run()
        } catch {
            throw IBError.generic("Could not start the installer engine (/bin/bash).")
        }
        processChanged(process.processIdentifier)

        let readers = DispatchGroup()
        let deliveryLock = NSLock()
        func drain(_ handle: FileHandle, event: @escaping (Data) -> EngineOutput) {
            readers.enter()
            DispatchQueue.global(qos: .utility).async {
                defer { readers.leave() }
                while true {
                    let data = handle.availableData
                    if data.isEmpty { break }
                    deliveryLock.lock()
                    onOutput(event(data))
                    deliveryLock.unlock()
                }
            }
        }
        drain(stdout.fileHandleForReading, event: EngineOutput.stdout)
        drain(stderr.fileHandleForReading, event: EngineOutput.stderr)
        process.waitUntilExit()
        processChanged(nil)
        readers.wait()
        return process.terminationReason == .exit ? process.terminationStatus : 128 + process.terminationStatus
    }

    static func explicitEnvironment(_ environment: [String: String], launch: Bool, allowUnsigned: Bool) -> [String: String] {
        var result = environment
        // The shell applies environment overrides after parsing arguments.
        result["CONTROL_INSTALL_ALLOW_UNSIGNED"] = allowUnsigned ? "1" : "0"
        result["CONTROL_INSTALL_LAUNCH"] = launch ? "1" : "0"
        return result
    }
}
