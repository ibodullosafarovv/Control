import Foundation

/// Single source of truth for the CLI version. Packaging scripts extract
/// this value; `ibctrl version` and ArgumentParser's `--version` use it.
public enum CLIVersion {
    public static let value = "0.2.1"
}

/// A three-part semantic version (optionally `v`-prefixed, optionally with a
/// `-prerelease` suffix). Used for Control app tags (`v1.1.0`) and ordering.
public struct SemVer: Comparable, Equatable, CustomStringConvertible {
    public let major: Int
    public let minor: Int
    public let patch: Int
    public let prerelease: String?

    public init(major: Int, minor: Int, patch: Int, prerelease: String? = nil) {
        self.major = major
        self.minor = minor
        self.patch = patch
        self.prerelease = prerelease
    }

    /// Parses `1.2.3`, `v1.2.3`, `1.2.3-beta.1`. Returns nil for anything
    /// that is not exactly three numeric core components.
    public init?(_ raw: String) {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("v") || text.hasPrefix("V") {
            text.removeFirst()
        }
        guard !text.isEmpty else { return nil }
        var prerelease: String? = nil
        if let dash = text.firstIndex(of: "-") {
            prerelease = String(text[text.index(after: dash)...])
            text = String(text[..<dash])
            guard let pr = prerelease, !pr.isEmpty else { return nil }
        }
        // Build metadata (`+...`) does not affect ordering; accept and drop.
        if let plus = text.firstIndex(of: "+") {
            text = String(text[..<plus])
        }
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return nil }
        var numbers: [Int] = []
        for part in parts {
            guard !part.isEmpty,
                  part.allSatisfy({ $0.isNumber }),
                  let value = Int(part)
            else { return nil }
            numbers.append(value)
        }
        self.init(major: numbers[0], minor: numbers[1], patch: numbers[2], prerelease: prerelease)
    }

    /// Stable release tags only: `v1.2.3` with no prerelease/build suffix.
    /// This matches what the website installer accepts as "latest stable"
    /// and deliberately rejects tags like `ibctrl-v0.1.0`.
    public static func stableTag(_ raw: String) -> SemVer? {
        guard let version = SemVer(raw), version.prerelease == nil else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = (trimmed.hasPrefix("v") || trimmed.hasPrefix("V")) ? String(trimmed.dropFirst()) : trimmed
        return body.allSatisfy { $0.isNumber || $0 == "." } ? version : nil
    }

    public var description: String {
        var text = "\(major).\(minor).\(patch)"
        if let prerelease { text += "-\(prerelease)" }
        return text
    }

    public static func < (lhs: SemVer, rhs: SemVer) -> Bool {
        if lhs.major != rhs.major { return lhs.major < rhs.major }
        if lhs.minor != rhs.minor { return lhs.minor < rhs.minor }
        if lhs.patch != rhs.patch { return lhs.patch < rhs.patch }
        switch (lhs.prerelease, rhs.prerelease) {
        case (nil, nil): return false
        case (nil, _): return false // a release outranks its prereleases
        case (_, nil): return true
        case let (a?, b?): return a < b
        }
    }
}
