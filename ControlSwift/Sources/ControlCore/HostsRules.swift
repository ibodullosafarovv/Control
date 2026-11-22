import Foundation

public enum HostsRules {
    public static let begin = "# --- BEGIN CONTROL SWIFT MANAGED BLOCKLIST ---"
    public static let end = "# --- END CONTROL SWIFT MANAGED BLOCKLIST ---"

    public static func normalize(_ raw: String) -> String? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let range = text.range(of: #"^[a-z][a-z0-9+.-]*://"#, options: .regularExpression) {
            text.removeSubrange(range)
        }
        if text.hasPrefix("//") { text = String(text.dropFirst(2)) }
        text = String(text.prefix { !"/?#".contains($0) })
        text = text.replacingOccurrences(of: #":\d+$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard !text.contains("@"),
              let host = URL(string: "https://" + text)?.host,
              host.count <= 253 else { return nil }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count >= 2, parts.allSatisfy({ part in
            !part.isEmpty && part.count <= 63 && part.first != "-" && part.last != "-" &&
            part.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
        }) else { return nil }
        return host
    }

    public static func domains(_ values: [String]) -> [String] {
        Array(Set(values.prefix(500).compactMap(normalize))).sorted()
    }

    public static func expanded(_ values: [String]) -> [String] {
        var result = Set<String>()
        for domain in domains(values) {
            result.insert(domain)
            let labels = domain.split(separator: ".")
            if labels.count == 2 {
                for prefix in ["www", "m", "mobile"] { result.insert("\(prefix).\(domain)") }
            } else if ["www", "m", "mobile"].contains(String(labels[0])) {
                result.insert(labels.dropFirst().joined(separator: "."))
            }
        }
        return result.sorted()
    }

    public static func section(_ domains: [String]) -> String {
        ([begin] + expanded(domains).flatMap { ["127.0.0.1 \($0)", "::1 \($0)"] } + [end]).joined(separator: "\n") + "\n"
    }

    public static func replacing(_ original: String, domains: [String]) throws -> String {
        var result = original
        while let start = result.range(of: begin) {
            guard (start.lowerBound == result.startIndex || result[result.index(before: start.lowerBound)] == "\n"),
                  let finish = result.range(of: end, range: start.upperBound..<result.endIndex),
                  !result[start.upperBound..<finish.lowerBound].contains(begin) else {
                throw ControlError.invalid("Malformed native hosts section; refusing to change it.")
            }
            var upper = finish.upperBound
            if upper < result.endIndex, result[upper] == "\r" { upper = result.index(after: upper) }
            if upper < result.endIndex, result[upper] == "\n" { upper = result.index(after: upper) }
            result.removeSubrange(start.lowerBound..<upper)
        }
        guard !result.contains(end) else {
            throw ControlError.invalid("Unmatched native hosts marker; original preserved.")
        }
        if domains.isEmpty { return result }
        if !result.isEmpty, !result.hasSuffix("\n") { result += "\n" }
        return result + section(domains)
    }
}

public struct HostsLease: Codable {
    public var domains: [String]
    public var expires: Date
    public init(domains: [String], expires: Date) { self.domains = domains; self.expires = expires }
    public func validated(now: Date) throws -> HostsLease {
        guard domains.count <= 500,
              domains.allSatisfy({ HostsRules.normalize($0) == $0 }),
              expires > now,
              expires.timeIntervalSince(now) <= 120 else {
            throw ControlError.invalid("Invalid hosts lease (maximum 500 hostnames / 120 seconds).")
        }
        return self
    }
}

public enum SnapshotFiles {
    public static func replace(_ data: Data, at url: URL, backup: Bool) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if backup, fm.fileExists(atPath: url.path) {
            let stamp = Int(Date().timeIntervalSince1970)
            let backupURL = url.deletingLastPathComponent()
                .appendingPathComponent(url.lastPathComponent + ".backup-\(stamp)")
            try? fm.removeItem(at: backupURL)
            try fm.copyItem(at: url, to: backupURL)
        }
        try data.write(to: url, options: .atomic)
    }
}
