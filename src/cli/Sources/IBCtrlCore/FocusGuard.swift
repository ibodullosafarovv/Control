import Foundation

/// What the saved workspace says about a focus session, per
/// `~/.control-app/data.json` (`activeSession`), the file Control itself
/// persists and recovers from. `CONTROL_DATA_DIR` is honoured exactly as
/// the app honours it, which also makes the guard testable in isolation.
public enum PersistedSessionState: Equatable {
    case none
    case active
    case unknown // file exists but cannot be read/parsed
}

public protocol FocusGuarding {
    func assessment() -> FocusAssessment
}

public struct FocusAssessment: Equatable {
    public let persisted: PersistedSessionState
    public let dataFile: String
    public let running: [RunningControl]

    public init(persisted: PersistedSessionState, dataFile: String, running: [RunningControl]) {
        self.persisted = persisted
        self.dataFile = dataFile
        self.running = running
    }
}

/// Rules shared by install, update, and uninstall. A persisted active
/// session — including one left in progress by a crash, which Control
/// recovers on next launch — always blocks. Unreadable saved state blocks
/// too: unknown is not safe to interrupt.
public enum FocusRules {
    public static func requireClear(_ assessment: FocusAssessment) throws {
        switch assessment.persisted {
        case .active:
            throw IBError.protectedOperation(
                "A Control focus session is active (or was left in progress in \(assessment.dataFile)). Finish or cancel it in Control, quit Control, then try again. Nothing was changed."
            )
        case .unknown:
            throw IBError.protectedOperation(
                "Could not read Control's saved session state (\(assessment.dataFile)), so an active focus session cannot be ruled out. Open Control once to repair its saved state, quit it, then try again. Nothing was changed."
            )
        case .none:
            break
        }
    }

    /// Running copies whose bundles are among `targets` (exact exe-path
    /// match, like the engine's path-exact graceful quit).
    public static func runningTargets(_ assessment: FocusAssessment, in targets: [InstalledApp]) -> [RunningControl] {
        let targetExes = Set(targets.map(\.executablePath))
        return assessment.running.filter { targetExes.contains($0.executablePath) }
    }
}

public struct SystemFocusGuard: FocusGuarding {
    private let runningProvider: RunningControlProviding
    public let dataDirectory: String

    public init(
        runningProvider: RunningControlProviding = SystemRunningControls(),
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) {
        self.runningProvider = runningProvider
        if let override = environment["CONTROL_DATA_DIR"], !override.isEmpty {
            self.dataDirectory = override
        } else {
            self.dataDirectory = "\(NSHomeDirectory())/.control-app"
        }
    }

    public var dataFile: String { "\(dataDirectory)/data.json" }

    public func assessment() -> FocusAssessment {
        FocusAssessment(
            persisted: Self.persistedState(dataFile: dataFile),
            dataFile: dataFile,
            running: runningProvider.runningControls()
        )
    }

    public static func persistedState(dataFile: String) -> PersistedSessionState {
        let manager = FileManager.default
        guard manager.fileExists(atPath: dataFile) else { return .none }
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: dataFile)),
              let object = try? JSONSerialization.jsonObject(with: data),
              let root = object as? [String: Any],
              let value = root["activeSession"]
        else { return .unknown }
        return value is NSNull ? .none : .active
    }
}
