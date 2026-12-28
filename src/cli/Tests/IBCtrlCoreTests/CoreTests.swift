import XCTest
@testable import IBCtrlCore
@testable import ibctrl

final class EngineProcessTests: XCTestCase {
    func testProcessLifetimeIsReportedAtStartAndExit() throws {
        var lifetimes: [Int32?] = []
        let code = try BundledInstallerEngine.run(
            executable: "/bin/sh", arguments: ["-c", "printf ready"],
            environment: ProcessInfo.processInfo.environment,
            onOutput: { _ in },
            processChanged: { lifetimes.append($0) }
        )
        XCTAssertEqual(code, 0)
        XCTAssertEqual(lifetimes.count, 2)
        XCTAssertNotNil(lifetimes.first ?? nil)
        XCTAssertNil(lifetimes.last ?? nil)
    }

    func testOutputIsDeliveredBeforeProcessExits() {
        let outputReceived = expectation(description: "output received while child is running")
        let finished = expectation(description: "child finished")
        DispatchQueue.global().async {
            defer { finished.fulfill() }
            _ = try? BundledInstallerEngine.run(
                executable: "/bin/sh", arguments: ["-c", "printf ready; sleep 3"],
                environment: ProcessInfo.processInfo.environment
            ) { event in
                if case .stdout(let data) = event, String(decoding: data, as: UTF8.self).contains("ready") {
                    outputReceived.fulfill()
                }
            }
        }
        XCTAssertEqual(XCTWaiter.wait(for: [outputReceived], timeout: 1.5), .completed)
        XCTAssertEqual(XCTWaiter.wait(for: [finished], timeout: 5), .completed)
    }

    func testApprovedReleaseReachesInstallerWithoutMetadataFetch() throws {
        let root = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("ibctrl-approved-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        var environment = ProcessInfo.processInfo.environment
        environment["HOME"] = root.path
        environment["CONTROL_DATA_DIR"] = root.appendingPathComponent("data").path
        environment["CONTROL_INSTALL_API_URL"] = "file:///nonexistent-ibctrl-release.json"
        environment["CONTROL_INSTALL_DMG_FILE"] = root.appendingPathComponent("missing.dmg").path
        environment["CONTROL_INSTALL_REPO"] = "ibodullosafarovv/Control"
        let tag = "v1.2.3"
        let assetURL = "https://github.com/ibodullosafarovv/Control/releases/download/\(tag)/Control-arm64.dmg"
        let metadata: [String: Any] = ["tag_name": tag, "assets": [["name": ReleaseAsset.name,
            "browser_download_url": assetURL, "digest": "sha256:" + String(repeating: "a", count: 64), "size": 42]]]
        let release = try GitHubReleaseFetcher.parse(JSONSerialization.data(withJSONObject: metadata))
        let token = try InstallLock(environment: environment).acquire()
        defer { token.release() }
        var output = Data()
        let result = try BundledInstallerEngine(environment: environment).install(
            release: release, launch: false, destDir: root.path, allowUnsigned: false
        ) { event in
            switch event {
            case .stdout(let data), .stderr(let data): output.append(data)
            }
        }
        let text = String(decoding: output, as: UTF8.self)
        XCTAssertNotEqual(result, 0) // The fixture deliberately has no disk image.
        XCTAssertTrue(text.contains("Using the approved Control release"), text)
        XCTAssertTrue(text.contains("Could not read"), text)
        XCTAssertFalse(text.contains("Could not fetch release information"), text)
    }

    func testDrainsBothStreamsAndRunsWithoutTerminalInput() throws {
        var output = Data()
        var errors = Data()
        let code = try BundledInstallerEngine.run(
            executable: "/bin/sh",
            arguments: ["-c", "if [ -t 0 ] || read ignored; then exit 9; fi; (head -c 262144 /dev/zero) & (head -c 262144 /dev/zero >&2) & wait; exit 7"],
            environment: ProcessInfo.processInfo.environment
        ) { event in
            switch event {
            case .stdout(let data): output.append(data)
            case .stderr(let data): errors.append(data)
            }
        }
        XCTAssertEqual(code, 7)
        XCTAssertEqual(output.count, 262144)
        XCTAssertEqual(errors.count, 262144)
    }

    func testReportsSignalExitAndPreservesFinalOutput() throws {
        var errorOutput = Data()
        let code = try BundledInstallerEngine.run(
            executable: "/bin/bash",
            arguments: ["-c", "trap 'printf interrupted >&2; exit 130' INT; kill -s INT $$"],
            environment: ProcessInfo.processInfo.environment
        ) { event in
            if case .stderr(let data) = event { errorOutput.append(data) }
        }
        XCTAssertEqual(code, 130)
        XCTAssertEqual(String(decoding: errorOutput, as: UTF8.self), "interrupted")
    }

    func testReportsSignalTermination() throws {
        let code = try BundledInstallerEngine.run(
            executable: "/bin/sh", arguments: ["-c", "kill -TERM $$"],
            environment: ProcessInfo.processInfo.environment, onOutput: { _ in }
        )
        XCTAssertEqual(code, 143)
    }
}

final class EngineEnvironmentTests: XCTestCase {
    func testExplicitOptionsOverrideInheritedInstallerSettings() {
        let inherited = ["CONTROL_INSTALL_ALLOW_UNSIGNED": "1", "CONTROL_INSTALL_LAUNCH": "1", "OTHER": "kept"]
        let result = BundledInstallerEngine.explicitEnvironment(inherited, launch: false, allowUnsigned: false)
        XCTAssertEqual(result["CONTROL_INSTALL_ALLOW_UNSIGNED"], "0")
        XCTAssertEqual(result["CONTROL_INSTALL_LAUNCH"], "0")
        XCTAssertEqual(result["OTHER"], "kept")
        let enabled = BundledInstallerEngine.explicitEnvironment([:], launch: true, allowUnsigned: true)
        XCTAssertEqual(enabled["CONTROL_INSTALL_ALLOW_UNSIGNED"], "1")
        XCTAssertEqual(enabled["CONTROL_INSTALL_LAUNCH"], "1")
    }
}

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
        assertVerification(json(tag: "1.2.3"))
        let prerelease = String(decoding: json(), as: UTF8.self)
            .replacingOccurrences(of: "\"tag_name\"", with: "\"prerelease\":true,\"tag_name\"")
        assertVerification(Data(prerelease.utf8))
    }

    func testUnexpectedURLRejected() {
        assertVerification(json(url: "https://evil.example.com/Control-arm64.dmg"))
        assertVerification(json(url: "https://github.com/someone-else/Control/releases/download/v1.2.3/Control-arm64.dmg"))
        assertVerification(json(url: "https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-arm64.dmg"))
        assertVerification(json(url: "https://github.com/ibodullosafarovv/Control/releases/download/v1.2.3/other.dmg"))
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

    func testStaleLockRequiresManualRecovery() throws {
        // A short-lived process that has definitely exited by now.
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/true")
        try process.run()
        process.waitUntilExit()
        let deadPID = process.processIdentifier

        try FileManager.default.createSymbolicLink(atPath: lockDir, withDestinationPath: String(deadPID))
        let lock = InstallLock(directory: lockDir)
        XCTAssertEqual(lock.state(), .stale(pid: deadPID))
        XCTAssertThrowsError(try lock.acquire())
        XCTAssertEqual(try FileManager.default.destinationOfSymbolicLink(atPath: lockDir), String(deadPID))
        // This fixture's process has been reaped and had no installer child.
        try FileManager.default.removeItem(atPath: lockDir)
        let token = try lock.acquire()
        token.release()
        XCTAssertEqual(lock.state(), .none)
    }

    func testUnknownOwnerIsNeverRemoved() throws {
        try FileManager.default.createDirectory(atPath: lockDir, withIntermediateDirectories: true)
        let lock = InstallLock(directory: lockDir)
        XCTAssertEqual(lock.state(), .stale(pid: nil))
        XCTAssertThrowsError(try lock.acquire())
        XCTAssertTrue(FileManager.default.fileExists(atPath: lockDir))
    }

    func testInterruptedRecoveryNeverRemovesStaleOwner() throws {
        let deadPID = Int32.max
        try FileManager.default.createSymbolicLink(atPath: lockDir, withDestinationPath: String(deadPID))
        try FileManager.default.createDirectory(atPath: lockDir + ".recovery", withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(atPath: lockDir + ".recovery") }
        let lock = InstallLock(directory: lockDir)
        XCTAssertThrowsError(try lock.acquire())
        XCTAssertEqual(try FileManager.default.destinationOfSymbolicLink(atPath: lockDir), String(deadPID))
    }

    func testDeadCLIOwnerIsNotReclaimedWhileChildMayRun() throws {
        try FileManager.default.createSymbolicLink(atPath: lockDir, withDestinationPath: "\(Int32.max):cli")
        let lock = InstallLock(directory: lockDir)
        XCTAssertThrowsError(try lock.acquire())
        XCTAssertEqual(try FileManager.default.destinationOfSymbolicLink(atPath: lockDir), "\(Int32.max):cli")
    }

    func testShellCannotAcquireWhileCLIHasLock() throws {
        let home = (NSTemporaryDirectory() as NSString).appendingPathComponent("ibctrl-home-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(atPath: home) }
        let directory = (home as NSString).appendingPathComponent("Library/Application Support/Control/installation.lock")
        let token = try InstallLock(directory: directory).acquire()
        defer { token.release() }
        let source = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("website/v1/public/install.sh").path
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/bash")
        process.arguments = ["-c", "source \"$1\"; acquire_install_lock", "test", source]
        var env = ProcessInfo.processInfo.environment
        env["HOME"] = home
        env["CONTROL_INSTALL_LOCK_HELD"] = "0"
        process.environment = env
        process.standardOutput = Pipe()
        process.standardError = Pipe()
        try process.run()
        process.waitUntilExit()
        XCTAssertNotEqual(process.terminationStatus, 0)
        XCTAssertEqual(try FileManager.default.destinationOfSymbolicLink(atPath: directory), "\(ProcessInfo.processInfo.processIdentifier):cli")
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
        XCTAssertTrue(text.contains("installation.lock"))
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
