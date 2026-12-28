import Foundation
#if canImport(Darwin)
import Darwin
#endif

public enum InstallLockState: Equatable {
    case none
    case heldByLiveProcess(pid: Int32)
    case stale(pid: Int32?)
}

/// The installer protocol atomically publishes its owner as a symlink target.
/// Dead or unreadable owners are retained for manual recovery: an installer
/// child may still be mutating files after its parent is killed.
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
            let home = environment["HOME"] ?? NSHomeDirectory()
            self.directory = (home as NSString).appendingPathComponent("Library/Application Support/Control/installation.lock")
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
            let owner = try? fileManager.destinationOfSymbolicLink(atPath: directory)
            if owner == "\(pid):cli" {
                try? fileManager.removeItem(atPath: directory)
            }
        }

        deinit { release() }
    }

    public func acquire() throws -> Token {
        let pid = ProcessInfo.processInfo.processIdentifier
        let parent = (directory as NSString).deletingLastPathComponent
        do {
            try fileManager.createDirectory(atPath: parent, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
        } catch {
            throw IBError.busy("Could not create the installation lock directory at \(parent).")
        }
        do {
            try fileManager.createSymbolicLink(atPath: directory, withDestinationPath: "\(pid):cli")
            return Token(directory: directory, pid: pid, fileManager: fileManager)
        } catch {
            if case let .heldByLiveProcess(owner) = state() {
                throw IBError.busy("Another Control installation is already in progress (pid \(owner)). Wait for it to finish, then try again.")
            }
        }
        throw IBError.busy("Could not acquire the installation lock at \(directory). Inspect the lock and installer processes before manual recovery.")
    }

    public func state() -> InstallLockState {
        let raw = try? fileManager.destinationOfSymbolicLink(atPath: directory)
        if raw == nil && !fileManager.fileExists(atPath: directory) { return .none }
        let owner = raw.map { $0.hasSuffix(":cli") ? String($0.dropLast(4)) : $0 }
        guard let pid = owner.flatMap(Int32.init), pid > 0 else { return .stale(pid: nil) }
        return Self.processIsAlive(pid) ? .heldByLiveProcess(pid: pid) : .stale(pid: pid)
    }

    static func processIsAlive(_ pid: Int32) -> Bool {
        #if canImport(Darwin)
        if pid <= 0 { return false }
        return Darwin.kill(pid, 0) == 0 || errno != ESRCH
        #else
        return false
        #endif
    }
}

public protocol Locking {
    func acquire() throws -> InstallLock.Token
}

extension InstallLock: Locking {}
