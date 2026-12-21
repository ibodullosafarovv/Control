import Foundation

public struct ProcessResult {
    public let exitCode: Int32
    public let stdout: String
    public let stderr: String

    public init(exitCode: Int32, stdout: String, stderr: String) {
        self.exitCode = exitCode
        self.stdout = stdout
        self.stderr = stderr
    }
}

/// Runs short-lived system tools (ps, codesign, spctl, xattr, open) and
/// captures their output. The installer engine is run separately with
/// inherited streams so its download progress stays live.
public protocol ProcessRunning {
    func capture(_ executable: String, arguments: [String], environment: [String: String]?) -> ProcessResult?
}

extension ProcessRunning {
    public func capture(_ executable: String, arguments: [String]) -> ProcessResult? {
        capture(executable, arguments: arguments, environment: nil)
    }
}

public struct SystemProcessRunner: ProcessRunning {
    public init() {}

    public func capture(_ executable: String, arguments: [String], environment: [String: String]? = nil) -> ProcessResult? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        if let environment {
            process.environment = environment
        }
        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        process.standardOutput = stdoutPipe
        process.standardError = stderrPipe
        do {
            try process.run()
        } catch {
            return nil
        }
        let stdoutData = stdoutPipe.fileHandleForReading.readDataToEndOfFile()
        let stderrData = stderrPipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        let code: Int32 = process.terminationReason == .exit
            ? process.terminationStatus
            : 128 + process.terminationStatus
        return ProcessResult(
            exitCode: code,
            stdout: String(data: stdoutData, encoding: .utf8) ?? "",
            stderr: String(data: stderrData, encoding: .utf8) ?? ""
        )
    }
}
