import XCTest
@testable import IBCtrlCore

final class SemVerTests: XCTestCase {
    func testOrdering() {
        XCTAssertLessThan(SemVer("1.9.9")!, SemVer("1.10.0")!)
        XCTAssertLessThan(SemVer("v1.2.3")!, SemVer("2.0.0")!)
        XCTAssertEqual(SemVer("v1.2.3"), SemVer("1.2.3"))
        XCTAssertLessThan(SemVer("1.2.3-beta.1")!, SemVer("1.2.3")!)
        XCTAssertGreaterThan(SemVer("1.2.4")!, SemVer("1.2.3")!)
    }

    func testInvalid() {
        XCTAssertNil(SemVer("1.2"))
        XCTAssertNil(SemVer("a.b.c"))
        XCTAssertNil(SemVer(""))
        XCTAssertNil(SemVer("1.2.3.4"))
        XCTAssertNil(SemVer("v1..3"))
    }

    func testStableTag() {
        XCTAssertNotNil(SemVer.stableTag("v1.2.3"))
        XCTAssertNotNil(SemVer.stableTag("1.2.3"))
        XCTAssertNil(SemVer.stableTag("v1.2.3-beta"))
        XCTAssertNil(SemVer.stableTag("ibctrl-v0.1.0"))
        XCTAssertNil(SemVer.stableTag("v1.2"))
    }
}

final class ReleaseParseTests: XCTestCase {
    private func json(tag: String = "v1.2.3",
                      name: String = "Control-arm64.dmg",
                      url: String = "https://github.com/ibodullosafarovv/Control/releases/download/v1.2.3/Control-arm64.dmg",
                      digest: String = "sha256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
                      size: Int = 12345) -> Data {
        let text = """
        {"tag_name":"\(tag)","assets":[{"name":"\(name)","browser_download_url":"\(url)","digest":"\(digest)","size":\(size)}]}
        """
        return Data(text.utf8)
    }

    private func assertVerification(_ data: Data, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try GitHubReleaseFetcher.parse(data), file: file, line: line) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 4, file: file, line: line)
        }
    }

    func testValidReleaseNormalizesDigest() throws {
        let release = try GitHubReleaseFetcher.parse(json())
        XCTAssertEqual(release.tag, "v1.2.3")
        XCTAssertEqual(release.version, SemVer("1.2.3"))
        XCTAssertEqual(release.sha256, String(repeating: "a", count: 64))
        XCTAssertEqual(release.size, 12345)
        XCTAssertEqual(release.assetURL.absoluteString,
                       "https://github.com/ibodullosafarovv/Control/releases/download/v1.2.3/Control-arm64.dmg")
    }

    func testMissingAssetRejected() {
        assertVerification(json(name: "Control-x64.zip"))
    }

    func testNonStableTagRejected() {
        assertVerification(json(tag: "ibctrl-v0.1.0",
                                url: "https://github.com/ibodullosafarovv/Control/releases/download/ibctrl-v0.1.0/Control-arm64.dmg"))
        assertVerification(json(tag: "v1.2.3-beta",
                                url: "https://github.com/ibodullosafarovv/Control/releases/download/v1.2.3-beta/Control-arm64.dmg"))
    }

    func testUnexpectedURLRejected() {
        assertVerification(json(url: "https://evil.example.com/Control-arm64.dmg"))
        assertVerification(json(url: "https://github.com/someone-else/Control/releases/download/v1.2.3/Control-arm64.dmg"))
        assertVerification(json(url: "https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-arm64.dmg"))
    }

    func testMalformedDigestRejected() {
        assertVerification(json(digest: "sha256:XYZ"))
        assertVerification(json(digest: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"))
        assertVerification(json(digest: "sha256:\(String(repeating: "a", count: 63))"))
    }

    func testZeroSizeRejected() {
        assertVerification(json(size: 0))
    }

    func testMalformedJSONRejected() {
        assertVerification(Data("not json".utf8))
        assertVerification(Data("{}".utf8))
    }
}

final class FocusGuardTests: XCTestCase {
    private var tempDir: String!

    override func setUpWithError() throws {
        tempDir = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("ibctrl-focus-\(UUID().uuidString)")
        try FileManager.default.createDirectory(atPath: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(atPath: tempDir)
    }

    private func state(json: String?) -> PersistedSessionState {
        let file = (tempDir as NSString).appendingPathComponent("data.json")
        if let json {
            try! Data(json.utf8).write(to: URL(fileURLWithPath: file))
        }
        return SystemFocusGuard.persistedState(dataFile: file)
    }

    func testMissingFileIsNone() {
        XCTAssertEqual(state(json: nil), .none)
    }

    func testNullSessionIsNone() {
        XCTAssertEqual(state(json: #"{"activeSession":null,"tasks":[]}"#), .none)
    }

    func testObjectSessionIsActive() {
        XCTAssertEqual(state(json: #"{"activeSession":{"id":"abc"}}"#), .active)
    }

    func testMalformedIsUnknown() {
        XCTAssertEqual(state(json: "{not json"), .unknown)
        XCTAssertEqual(state(json: #"{"tasks":[]}"#), .unknown) // key absent entirely
    }

    func testRequireClear() {
        let clear = FocusAssessment(persisted: .none, dataFile: "/tmp/data.json", running: [])
        XCTAssertNoThrow(try FocusRules.requireClear(clear))
        for state in [PersistedSessionState.active, .unknown] {
            let blocked = FocusAssessment(persisted: state, dataFile: "/tmp/data.json", running: [])
            XCTAssertThrowsError(try FocusRules.requireClear(blocked)) { error in
                XCTAssertEqual((error as? IBError)?.exitCode, 7)
            }
        }
    }
}

final class InstallLockTests: XCTestCase {
    private var lockDir: String!

    override func setUpWithError() throws {
        lockDir = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("ibctrl-lock-\(UUID().uuidString)")
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(atPath: lockDir)
    }

    func testAcquireBlocksSecondAndReleases() throws {
        let lock = InstallLock(directory: lockDir)
        let token = try lock.acquire()
        XCTAssertEqual(lock.state(), .heldByLiveProcess(pid: ProcessInfo.processInfo.processIdentifier))
        XCTAssertThrowsError(try InstallLock(directory: lockDir).acquire()) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 6)
        }
        token.release()
        XCTAssertEqual(lock.state(), .none)
        let again = try lock.acquire()
        again.release()
        XCTAssertEqual(lock.state(), .none)
    }

    func testStaleLockIsBroken() throws {
        // A short-lived process that has definitely exited by now.
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/true")
        try process.run()
        process.waitUntilExit()
        let deadPID = process.processIdentifier

        try FileManager.default.createDirectory(atPath: lockDir, withIntermediateDirectories: true)
        try "\(deadPID)\n".write(toFile: (lockDir as NSString).appendingPathComponent("pid"),
                                  atomically: false, encoding: .utf8)
        let lock = InstallLock(directory: lockDir)
        XCTAssertEqual(lock.state(), .stale(pid: deadPID))
        let token = try lock.acquire()
        token.release()
        XCTAssertEqual(lock.state(), .none)
    }
}

final class MenuParseTests: XCTestCase {
    func testNumberedParsing() {
        XCTAssertEqual(InteractiveMenu.parseNumbered("3", count: 5), .index(2))
        XCTAssertEqual(InteractiveMenu.parseNumbered(" 1 ", count: 5), .index(0))
        XCTAssertEqual(InteractiveMenu.parseNumbered("q", count: 5), .cancelled)
        XCTAssertEqual(InteractiveMenu.parseNumbered("", count: 5), .cancelled)
        XCTAssertEqual(InteractiveMenu.parseNumbered(nil, count: 5), .cancelled)
        XCTAssertEqual(InteractiveMenu.parseNumbered("6", count: 5), .cancelled)
        XCTAssertEqual(InteractiveMenu.parseNumbered("0", count: 5), .cancelled)
        XCTAssertEqual(InteractiveMenu.parseNumbered("abc", count: 5), .cancelled)
    }
}

final class EmbeddedScriptTests: XCTestCase {
    func testEmbeddedScriptDecodesAndMatchesChecksum() throws {
        let data = try EmbeddedInstallScript.decoded()
        XCTAssertEqual(SHA256Hex.digest(of: data), EmbeddedInstallScript.sha256)
        let text = String(decoding: data, as: UTF8.self)
        // The embedded copy must be the patched canonical engine: shared
        // lock protocol, focus guard, no force-kill path.
        XCTAssertTrue(text.contains("ibctrl-install.lockdir"))
        XCTAssertTrue(text.contains("focus session is active"))
        XCTAssertTrue(text.contains("CONTROL_INSTALL_LOCK_HELD"))
        XCTAssertFalse(text.contains("pkill"))
        XCTAssertTrue(text.hasPrefix("#!/usr/bin/env bash"))
    }

    func testSHA256KnownVector() {
        XCTAssertEqual(
            SHA256Hex.digest(of: Data("abc".utf8)),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
    }
}

final class DoctorEvaluatorTests: XCTestCase {
    private func baseInputs() -> DoctorInputs {
        DoctorInputs(
            machineArch: "arm64",
            isTranslated: false,
            installed: [DoctorInstalledApp(
                path: "/Applications/Control.app", version: "1.2.3",
                bundleIdentifier: "com.control.studyapp",
                codesignOK: true, gatekeeperOK: true, quarantined: false)],
            systemAppsWritable: true,
            userAppsWritable: true,
            diskAvailableBytes: 10_000_000_000,
            missingTools: [],
            latest: .ok(version: SemVer("1.2.3")!, tag: "v1.2.3"),
            focus: FocusAssessment(persisted: .none, dataFile: "/tmp/data.json", running: []),
            lockState: .none,
            staleArtifacts: [],
            dataDirectoryExists: true,
            launchAgentStale: false
        )
    }

    private func levels(_ inputs: DoctorInputs) -> [DoctorLevel] {
        DoctorEvaluator.evaluate(inputs).map(\.level)
    }

    func testHealthyHasNoFailures() {
        XCTAssertFalse(levels(baseInputs()).contains(.fail))
    }

    func testGatekeeperRejectionIsFailureWithExplanation() {
        var inputs = baseInputs()
        inputs.installed[0] = DoctorInstalledApp(
            path: "/Applications/Control.app", version: "1.1.0",
            bundleIdentifier: "com.control.studyapp",
            codesignOK: true, gatekeeperOK: false, quarantined: true)
        let checks = DoctorEvaluator.evaluate(inputs)
        let gk = checks.first { $0.name.contains("Gatekeeper") }
        XCTAssertEqual(gk?.level, .fail)
        XCTAssertTrue(gk?.detail.contains("never bypassed") ?? false)
    }

    func testBadSignatureIsFailure() {
        var inputs = baseInputs()
        inputs.installed[0] = DoctorInstalledApp(
            path: "/Applications/Control.app", version: "1.2.3",
            bundleIdentifier: "com.control.studyapp",
            codesignOK: false, gatekeeperOK: false, quarantined: false)
        XCTAssertTrue(levels(inputs).contains(.fail))
    }

    func testDuplicatesStaleAndLockWarn() {
        var inputs = baseInputs()
        inputs.installed.append(DoctorInstalledApp(
            path: "/Users/x/Applications/Control.app", version: "1.2.3",
            bundleIdentifier: "com.control.studyapp",
            codesignOK: true, gatekeeperOK: true, quarantined: false))
        inputs.staleArtifacts = ["/Applications/.Control.app.backup.123"]
        inputs.lockState = .stale(pid: 4242)
        let checks = DoctorEvaluator.evaluate(inputs)
        XCTAssertTrue(checks.contains { $0.name == "Duplicate installs" && $0.level == .warn })
        XCTAssertTrue(checks.contains { $0.name == "Interrupted installs" && $0.level == .warn })
        XCTAssertTrue(checks.contains { $0.name == "Install lock" && $0.level == .warn })
    }

    func testLowDiskAndMissingToolsFail() {
        var inputs = baseInputs()
        inputs.diskAvailableBytes = 100_000_000
        inputs.missingTools = ["hdiutil"]
        XCTAssertTrue(levels(inputs).contains(.fail))
    }

    func testOfflineLatestWarnsNotFails() {
        var inputs = baseInputs()
        inputs.latest = .skippedOffline
        XCTAssertFalse(levels(inputs).contains(.fail))
        XCTAssertTrue(DoctorEvaluator.evaluate(inputs).contains { $0.name == "Latest release" && $0.level == .warn })
    }

    func testNotInstalledWarns() {
        var inputs = baseInputs()
        inputs.installed = []
        XCTAssertFalse(levels(inputs).contains(.fail))
        XCTAssertTrue(DoctorEvaluator.evaluate(inputs).contains { $0.name == "Installed app" && $0.level == .warn })
    }
}

final class RunningParseTests: XCTestCase {
    func testParseKeepsMainBinaryOnly() {
        let sample = """
              101 /Applications/Control.app/Contents/MacOS/Control
              102 /Applications/Control.app/Contents/Frameworks/Control Helper (Renderer).app/Contents/MacOS/Control Helper (Renderer)
              103 /usr/bin/true
          """
        let parsed = SystemRunningControls.parse(sample)
        XCTAssertEqual(parsed.count, 1)
        XCTAssertEqual(parsed.first?.pid, 101)
        XCTAssertEqual(parsed.first?.appPath, "/Applications/Control.app")
    }
}

final class ConsoleTests: XCTestCase {
    func testNoColorDisablesColor() {
        let console = Console(useColor: nil, environment: ["NO_COLOR": "1", "TERM": "xterm-256color"])
        XCTAssertFalse(console.useColor)
        XCTAssertEqual(console.bold("x"), "x")
    }

    func testForcedColorStyles() {
        let console = Console(useColor: true, environment: [:])
        XCTAssertTrue(console.bold("x").contains("\u{1B}[1m"))
    }
}
