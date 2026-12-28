import Foundation

/// The one asset the website installer (and therefore the engine embedded
/// in this CLI) installs. Anything else is rejected before any download.
public enum ReleaseAsset {
    public static let name = "Control-arm64.dmg"
}

/// A validated "latest stable" Control release from GitHub.
public struct Release: Equatable {
    public let tag: String
    public let version: SemVer
    public let assetURL: URL
    public let sha256: String // lowercase hex, no "sha256:" prefix
    public let size: Int64

    public init(tag: String, version: SemVer, assetURL: URL, sha256: String, size: Int64) {
        self.tag = tag
        self.version = version
        self.assetURL = assetURL
        self.sha256 = sha256
        self.size = size
    }
}

public protocol LatestReleasing {
    func latestRelease() throws -> Release
}

/// Fetches and validates `GET /repos/{repo}/releases/latest`.
///
/// Validation is deliberately as strict as the bundled installer's:
/// the tag must be a stable `vX.Y.Z`, the `Control-arm64.dmg` asset must
/// exist with a well-formed SHA-256 digest, and its download URL must live
/// under this repository's release-download path for that exact tag.
/// Unexpected or corrupted metadata is a verification failure, never a guess.
public struct GitHubReleaseFetcher: LatestReleasing {
    public let repo: String
    public let apiURL: URL
    private let transport: (URL) throws -> Data

    public init(
        repo: String? = nil,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        transport: ((URL) throws -> Data)? = nil
    ) {
        let resolvedRepo = repo ?? environment["CONTROL_INSTALL_REPO"] ?? "ibodullosafarovv/Control"
        self.repo = resolvedRepo
        if let override = environment["CONTROL_INSTALL_API_URL"], !override.isEmpty, let url = URL(string: override) {
            self.apiURL = url
        } else {
            self.apiURL = URL(string: "https://api.github.com/repos/\(resolvedRepo)/releases/latest")!
        }
        self.transport = transport ?? { url in
            try GitHubReleaseFetcher.defaultGet(url)
        }
    }

    public func latestRelease() throws -> Release {
        let data: Data
        do {
            data = try transport(apiURL)
        } catch let error as IBError {
            throw error
        } catch {
            throw IBError.network("Could not fetch release information from \(apiURL.absoluteString). Check your network connection and try again.")
        }
        return try Self.parse(data, repo: repo)
    }

    /// Parses and validates release JSON. Split from transport so tests can
    /// exercise every rejection path without a network.
    public static func parse(_ data: Data, repo: String = "ibodullosafarovv/Control") throws -> Release {
        let object: Any
        do {
            object = try JSONSerialization.jsonObject(with: data)
        } catch {
            throw IBError.verification("Release metadata is not valid JSON. Refusing to continue.")
        }
        guard let root = object as? [String: Any],
              let tag = root["tag_name"] as? String,
              tag.hasPrefix("v"),
              !tag.contains(where: { !($0.isASCII && ($0.isNumber || $0 == "." || $0 == "v")) }),
              root["prerelease"] as? Bool != true,
              root["draft"] as? Bool != true,
              let version = SemVer.stableTag(tag)
        else {
            throw IBError.verification("Latest release tag is not a stable version tag. Refusing to continue.")
        }
        guard let assets = root["assets"] as? [[String: Any]] else {
            throw IBError.verification("Release \(tag) has no assets. Refusing to continue.")
        }
        guard let asset = assets.first(where: { ($0["name"] as? String) == ReleaseAsset.name }) else {
            throw IBError.verification("Release \(tag) has no \(ReleaseAsset.name) asset. Refusing to continue.")
        }
        guard let urlString = asset["browser_download_url"] as? String, let url = URL(string: urlString) else {
            throw IBError.verification("Release \(tag) asset has no download URL. Refusing to continue.")
        }
        let expectedURL = "https://github.com/\(repo)/releases/download/\(tag)/\(ReleaseAsset.name)"
        guard urlString == expectedURL else {
            throw IBError.verification("Refusing unexpected download URL for \(ReleaseAsset.name): \(urlString)")
        }
        guard let digestRaw = asset["digest"] as? String else {
            throw IBError.verification("Release metadata has no SHA-256 digest for \(ReleaseAsset.name). Refusing to download unverified media.")
        }
        let digest = digestRaw.lowercased()
        guard digest.hasPrefix("sha256:") else {
            throw IBError.verification("Release metadata SHA-256 digest is malformed. Refusing to download unverified media.")
        }
        let hex = String(digest.dropFirst("sha256:".count))
        guard hex.count == 64, hex.allSatisfy({ $0.isNumber || ("a"..."f").contains($0) }) else {
            throw IBError.verification("Release metadata SHA-256 digest is malformed. Refusing to download unverified media.")
        }
        var size: Int64 = 0
        if let number = asset["size"] as? NSNumber {
            size = number.int64Value
        }
        guard size > 0 else {
            throw IBError.verification("Release \(tag) asset \(ReleaseAsset.name) has an unexpected size. Refusing to continue.")
        }
        return Release(tag: tag, version: version, assetURL: url, sha256: hex, size: size)
    }

    private static func defaultGet(_ url: URL) throws -> Data {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("ibctrl", forHTTPHeaderField: "User-Agent")
        var result: Result<Data, Error>?
        let semaphore = DispatchSemaphore(value: 0)
        let task = URLSession.shared.dataTask(with: request) { data, response, error in
            if let error {
                result = .failure(error)
            } else if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                result = .failure(IBError.network("GitHub returned HTTP \(http.statusCode) for \(url.absoluteString)."))
            } else if let data {
                result = .success(data)
            } else {
                result = .failure(IBError.network("Empty response from \(url.absoluteString)."))
            }
            semaphore.signal()
        }
        task.resume()
        semaphore.wait()
        switch result {
        case let .success(data): return data
        case let .failure(error): throw error
        case nil: throw IBError.network("No response from \(url.absoluteString).")
        }
    }
}
