import Foundation

/// Errors with stable, meaningful exit codes.
///
/// | code | meaning                                             |
/// |------|-----------------------------------------------------|
/// | 0    | success                                             |
/// | 1    | generic failure                                     |
/// | 3    | network failure (could not reach GitHub)            |
/// | 4    | verification failure (digest/signature/Gatekeeper)  |
/// | 5    | cancelled by the user                               |
/// | 6    | another install/update/uninstall is in progress     |
/// | 7    | refused: active focus session or running Control    |
/// | 8    | Control is not installed                            |
/// | 130  | interrupted (SIGINT)                                |
///
/// (ArgumentParser usage errors exit with its own `EX_USAGE` = 64.)
public enum IBError: Error {
    case network(String)
    case verification(String)
    case cancelled
    case busy(String)
    case protectedOperation(String)
    case notInstalled(String)
    case interrupted
    case generic(String)

    public var exitCode: Int32 {
        switch self {
        case .network: return 3
        case .verification: return 4
        case .cancelled: return 5
        case .busy: return 6
        case .protectedOperation: return 7
        case .notInstalled: return 8
        case .interrupted: return 130
        case .generic: return 1
        }
    }

    public var message: String {
        switch self {
        case let .network(detail): return detail
        case let .verification(detail): return detail
        case .cancelled: return "Cancelled. Nothing was changed."
        case let .busy(detail): return detail
        case let .protectedOperation(detail): return detail
        case let .notInstalled(detail): return detail
        case .interrupted: return "Interrupted. Nothing was changed."
        case let .generic(detail): return detail
        }
    }
}
