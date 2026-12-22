import Foundation
#if canImport(Darwin)
import Darwin
#endif

public enum InstallLockState: Equatable {
    case none
    case heldByLiveProcess(pid: Int32)
    case stale(pid: Int32?)
}

/// The canonical installation lock, shared byte-for-byte with the bundled
/// installer's protocol: an atomic `mkdir` lock directory in $TMPDIR
/// (`ibctrl-install.lockdir`) containing the owner's pid. `mkdir` is the
/// atomic test-and-set; there is no `flock` executable on macOS.
///
/// A lock whose owner pid is gone (SIGKILL, power loss) is stale and is
/// broken by the next acquirer. Documented limitation: pid reuse by an
/// unrelated long-lived process can make a stale lock look live until that
/// process exits; `ibctrl doctor` reports the holding pid.
public final class InstallLock {
    public let directory: String
    private let fileManager: FileManager

    public init(
        directory: String? = nil,
        fileManager: FileManager = .default,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) {
        if let directory {
            self.directory = directory
        } else {
            let tmp = environment["TMPDIR"] ?? NSTemporaryDirectory()
            self.directory = (tmp as NSString).appendingPathComponent("ibctrl-install.lockdir")
        }
        self.fileManager = fileManager
    }

    public final class Token {
        private let directory: String
        private let pid: Int32
        private let fileManager: FileManager
        private var released = false

        init(directory: String, pid: Int32, fileManager: FileManager) {
            self.directory = directory
            self.pid = pid
            self.fileManager = fileManager
        }

        public func release() {
            guard !released else { return }
            released = true
            // Remove only our own lock.
            let pidPath = (directory as NSString).appendingPathComponent("pid")
            let owner = (try? String(contentsOfFile: pidPath, encoding: .utf8))?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if owner == String(pid) {
                try? fileManager.removeItem(atPath: directory)
            }
        }

        deinit { release() }
    }

    public func acquire() throws -> Token {
        let pid = ProcessInfo.processInfo.processIdentifier
        for _ in 0..<3 {
            do {
                try fileManager.createDirectory(atPath: directory, withIntermediateDirectories: false)
                let pidPath = (directory as NSString).appendingPathComponent("pid")
                try? "\(pid)\n".write(toFile: pidPath, atomically: false, encoding: .utf8)
                return Token(directory: directory, pid: pid, fileManager: fileManager)
            } catch {
                if case let .heldByLiveProcess(owner) = state() {
                    throw IBError.busy("Another Control installation is already in progress (pid \(owner)). Wait for it to finish, then try again.")
                }
                // Stale or unreadable owner: break the lock and retry.
                try? fileManager.removeItem(atPath: directory)
            }
        }
        throw IBError.busy("Could not acquire the installation lock at \(directory). Another installer may be running.")
    }

    public func state() -> InstallLockState {
        guard fileManager.fileExists(atPath: directory) else { return .none }
        let pidPath = (directory as NSString).appendingPathComponent("pid")
        let raw = (try? String(contentsOfFile: pidPath, encoding: .utf8))?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard let pid = raw.flatMap(Int32.init) else { return .stale(pid: nil) }
        return Self.processIsAlive(pid) ? .heldByLiveProcess(pid: pid) : .stale(pid: pid)
    }

    static func processIsAlive(_ pid: Int32) -> Bool {
        #if canImport(Darwin)
        if pid <= 0 { return false }
        return Darwin.kill(pid, 0) == 0
        #else
        return false
        #endif
    }
}

public protocol Locking {
    func acquire() throws -> InstallLock.Token
}

extension InstallLock: Locking {}
