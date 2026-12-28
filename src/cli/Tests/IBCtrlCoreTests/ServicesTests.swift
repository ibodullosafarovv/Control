import XCTest
@testable import IBCtrlCore

// MARK: - Fakes

private final class FakeLatest: LatestReleasing {
    var result: Result<Release, IBError>
    init(_ result: Result<Release, IBError>) { self.result = result }
    func latestRelease() throws -> Release { try result.get() }
}

private final class FakeApps: InstalledAppListing {
    var apps: [InstalledApp]
    init(apps: [InstalledApp]) { self.apps = apps }
    func installedApps() -> [InstalledApp] { apps }
}

/// Records process invocations (used to assert xattr behavior) without
/// running anything. `-p` (read) reports quarantine present only when
/// `quarantinePresentAfterDelete` is set.
private final class FakeRunner: ProcessRunning {
    var quarantinePresentAfterDelete = false
    private(set) var calls: [(executable: String, arguments: [String])] = []

    func capture(_ executable: String, arguments: [String], environment: [String: String]?) -> ProcessResult? {
        calls.append((executable, arguments))
        if arguments.contains("-p") {
            return ProcessResult(exitCode: quarantinePresentAfterDelete ? 0 : 1, stdout: "", stderr: "")
        }
        return ProcessResult(exitCode: 0, stdout: "", stderr: "")
    }

    var deleteCalls: [[String]] {
        calls.filter { $0.arguments.contains("-dr") }.map(\.arguments)
    }
}

private struct FakeFocus: FocusGuarding {
    let value: FocusAssessment
    func assessment() -> FocusAssessment { value }
}

private final class FakePrompter {
    var answer: Bool
    private(set) var asked = 0
    init(answer: Bool) { self.answer = answer }
    func confirm(_ question: String) -> Bool {
        asked += 1
        return answer
    }
}

private final class FakeEngine: EngineRunning {
    var code: Int32 = 0
    private(set) var calls = 0
    private(set) var launched: Bool?
    private(set) var lastAllowUnsigned: Bool?
    private(set) var approvedRelease: Release?
    var onInstall: (() -> Void)?
    var output: EngineOutput?
    func install(release: Release, launch: Bool, destDir: String?, allowUnsigned: Bool,
                 onOutput: @escaping (EngineOutput) -> Void) throws -> Int32 {
        calls += 1
        approvedRelease = release
        if let output { onOutput(output) }
        launched = launch
        lastAllowUnsigned = allowUnsigned
        onInstall?()
        return code
    }
}

private final class FakeFiles: FileOperating {
    let real = SystemFileOperator()
    var failOnMoveNumber: Int? // 1-based move attempt that throws
    private(set) var moves = 0

    func moveItem(atPath: String, toPath: String) throws {
        moves += 1
        if moves == failOnMoveNumber {
            throw IBError.generic("injected move failure")
        }
        try real.moveItem(atPath: atPath, toPath: toPath)
    }

    func removeItem(atPath: String) throws {
        try real.removeItem(atPath: atPath)
    }
}

private func makeRelease(_ version: String = "1.2.0") -> Release {
    Release(
        tag: "v\(version)",
        version: SemVer(version)!,
        assetURL: URL(string: "https://github.com/ibodullosafarovv/Control/releases/download/v\(version)/Control-arm64.dmg")!,
        sha256: String(repeating: "a", count: 64),
        size: 12345
    )
}

private func clearFocus() -> FocusAssessment {
    FocusAssessment(persisted: .none, dataFile: "/tmp/data.json", running: [])
}

private final class ServicesHarness {
    let engine = FakeEngine()
    let prompter: FakePrompter
    let latest: FakeLatest
    let lock: InstallLock
    let files = FakeFiles()
    let fakeApps: FakeApps
    let runner: ProcessRunning
    let tempDir: String

    init(
        latestResult: Result<Release, IBError> = .success(makeRelease()),
        installed: [InstalledApp] = [],
        focus: FocusAssessment = clearFocus(),
        promptAnswer: Bool = true,
        runner: ProcessRunning = SystemProcessRunner()
    ) {
        tempDir = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("ibctrl-services-\(UUID().uuidString)")
        try! FileManager.default.createDirectory(atPath: tempDir, withIntermediateDirectories: true)
        latest = FakeLatest(latestResult)
        let prompt = FakePrompter(answer: promptAnswer)
        prompter = prompt
        lock = InstallLock(directory: (tempDir as NSString).appendingPathComponent("lockdir"))
        fakeApps = FakeApps(apps: installed)
        self.runner = runner
        services = MutatingServices(
            latest: latest,
            apps: fakeApps,
            focus: FakeFocus(value: focus),
            report: { _ in },
            confirm: { _ in prompt.confirm("") },
            engine: engine,
            lock: lock,
            files: files,
            runner: runner
        )
    }

    let services: MutatingServices

    func cleanup() {
        try? FileManager.default.removeItem(atPath: tempDir)
    }

    func makeBundle(name: String) throws -> InstalledApp {
        let path = (tempDir as NSString).appendingPathComponent("\(name)/Control.app")
        try FileManager.default.createDirectory(
            atPath: (path as NSString).appendingPathComponent("Contents/MacOS"),
            withIntermediateDirectories: true
        )
        return InstalledApp(path: path, version: "1.0.0", bundleIdentifier: "com.control.studyapp", modified: nil)
    }
}

// MARK: - Install / update flows

final class InstallServiceTests: XCTestCase {
    func testEngineOutputIsForwardedToConsumer() throws {
        let harness = ServicesHarness()
        defer { harness.cleanup() }
        harness.engine.output = .stderr(Data("diagnostic".utf8))
        var received = Data()
        let services = MutatingServices(
            latest: harness.latest, apps: harness.fakeApps, focus: FakeFocus(value: clearFocus()),
            report: { event in
                if case .engineOutput(.stderr(let data)) = event { received.append(data) }
            },
            confirm: { _ in true }, engine: harness.engine, lock: harness.lock
        )
        try services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(String(decoding: received, as: UTF8.self), "diagnostic")
    }

    func testPlanAndApprovalAreDeliveredWhileLockIsHeld() throws {
        let harness = ServicesHarness()
        defer { harness.cleanup() }
        var events: [String] = []
        let services = MutatingServices(
            latest: harness.latest,
            apps: harness.fakeApps,
            focus: FakeFocus(value: clearFocus()),
            report: { event in
                if case .installPlan(let release, _, _, _, _) = event {
                    events.append("plan \(release.tag)")
                }
            },
            confirm: { confirmation in
                if case .install(let release) = confirmation {
                    events.append("approval \(release.tag)")
                }
                if case .heldByLiveProcess = harness.lock.state() {
                    events.append("locked")
                }
                return false
            },
            engine: harness.engine,
            lock: harness.lock
        )
        XCTAssertThrowsError(try services.install(assumeYes: false, launch: false, destDir: nil, allowUnsigned: false))
        XCTAssertEqual(events, ["plan v1.2.0", "approval v1.2.0", "locked"])
        XCTAssertEqual(harness.engine.calls, 0)
        XCTAssertEqual(harness.lock.state(), .none)
    }

    func testInstallHappyPathRunsEngineOnce() throws {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(harness.engine.calls, 1)
        XCTAssertEqual(harness.engine.launched, false)
        XCTAssertEqual(harness.engine.lastAllowUnsigned, false)
        XCTAssertEqual(harness.prompter.asked, 0)
    }

    func testInstallAllowUnsignedForwardsToEngine() throws {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: true)
        XCTAssertEqual(harness.engine.calls, 1)
        XCTAssertEqual(harness.engine.lastAllowUnsigned, true)
    }

    func testAllowUnsignedInstallClearsQuarantine() throws {
        let runner = FakeRunner()
        let app = InstalledApp(path: "/Applications/Control.app", version: "1.2.0",
                               bundleIdentifier: "com.control.studyapp", modified: nil)
        let harness = ServicesHarness(installed: [app], promptAnswer: false, runner: runner)
        defer { harness.cleanup() }
        try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: true)
        XCTAssertEqual(runner.deleteCalls, [["-dr", "com.apple.quarantine", "/Applications/Control.app"]])
        // Read-back verification ran too.
        XCTAssertTrue(runner.calls.contains { $0.arguments.contains("-p") })
    }

    func testSignedInstallDoesNotTouchXattr() throws {
        let runner = FakeRunner()
        let app = InstalledApp(path: "/Applications/Control.app", version: "1.2.0",
                               bundleIdentifier: "com.control.studyapp", modified: nil)
        let harness = ServicesHarness(installed: [app], promptAnswer: false, runner: runner)
        defer { harness.cleanup() }
        try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertTrue(runner.calls.isEmpty)
    }

    func testAllowUnsignedInstallSucceedsEvenIfQuarantineClearFails() throws {
        let runner = FakeRunner()
        runner.quarantinePresentAfterDelete = true
        let app = InstalledApp(path: "/Applications/Control.app", version: "1.2.0",
                               bundleIdentifier: "com.control.studyapp", modified: nil)
        let harness = ServicesHarness(installed: [app], promptAnswer: false, runner: runner)
        defer { harness.cleanup() }
        // Install itself succeeded; failing to clear quarantine warns only.
        XCTAssertNoThrow(try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: true))
        XCTAssertEqual(runner.deleteCalls.count, 1)
    }

    func testAllowUnsignedUpdateClearsQuarantineOnNewCopy() throws {
        let runner = FakeRunner()
        let old = InstalledApp(path: "/Applications/Control.app", version: "1.0.0",
                               bundleIdentifier: "com.control.studyapp", modified: nil)
        let new = InstalledApp(path: "/Applications/Control.app", version: "1.2.0",
                               bundleIdentifier: "com.control.studyapp", modified: nil)
        let harness = ServicesHarness(installed: [old], promptAnswer: false, runner: runner)
        defer { harness.cleanup() }
        harness.engine.onInstall = { harness.fakeApps.apps = [new] }
        try harness.services.update(assumeYes: true, launch: false, destDir: nil, allowUnsigned: true)
        XCTAssertEqual(runner.deleteCalls, [["-dr", "com.apple.quarantine", "/Applications/Control.app"]])
    }

    func testInstallDeclinedRunsNothing() {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        XCTAssertThrowsError(try harness.services.install(assumeYes: false, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 5)
        }
        XCTAssertEqual(harness.engine.calls, 0)
    }

    func testInstallAcceptedAfterPrompt() throws {
        let harness = ServicesHarness(promptAnswer: true)
        defer { harness.cleanup() }
        try harness.services.install(assumeYes: false, launch: true, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(harness.engine.calls, 1)
        XCTAssertEqual(harness.engine.launched, true)
        XCTAssertEqual(harness.prompter.asked, 1)
    }

    func testActiveFocusBlocksBeforePromptOrEngine() {
        let harness = ServicesHarness(
            focus: FocusAssessment(persisted: .active, dataFile: "/tmp/data.json", running: []),
            promptAnswer: true
        )
        defer { harness.cleanup() }
        XCTAssertThrowsError(try harness.services.install(assumeYes: false, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 7)
        }
        XCTAssertEqual(harness.engine.calls, 0)
        XCTAssertEqual(harness.prompter.asked, 0)
    }

    func testUnknownSessionStateBlocks() {
        let harness = ServicesHarness(
            focus: FocusAssessment(persisted: .unknown, dataFile: "/tmp/data.json", running: []),
            promptAnswer: true
        )
        defer { harness.cleanup() }
        XCTAssertThrowsError(try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 7)
        }
        XCTAssertEqual(harness.engine.calls, 0)
    }

    func testNetworkFailurePropagatesWithoutEngine() {
        let harness = ServicesHarness(latestResult: .failure(.network("offline")))
        defer { harness.cleanup() }
        XCTAssertThrowsError(try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 3)
        }
        XCTAssertEqual(harness.engine.calls, 0)
    }

    func testEngineInterruptionMapsTo130() {
        let harness = ServicesHarness()
        defer { harness.cleanup() }
        harness.engine.code = 130
        XCTAssertThrowsError(try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 130)
        }
    }

    func testEngineFailureMapsToGeneric() {
        let harness = ServicesHarness()
        defer { harness.cleanup() }
        harness.engine.code = 1
        XCTAssertThrowsError(try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 1)
        }
        XCTAssertEqual(harness.engine.calls, 1)
    }

    func testBusyLockBlocksEverything() throws {
        let harness = ServicesHarness()
        defer { harness.cleanup() }
        let held = try harness.lock.acquire()
        defer { held.release() }
        XCTAssertThrowsError(try harness.services.install(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 6)
        }
        XCTAssertEqual(harness.engine.calls, 0)
        XCTAssertEqual(harness.prompter.asked, 0)
    }
}

final class UpdateServiceTests: XCTestCase {
    private func installedApp(version: String) -> InstalledApp {
        InstalledApp(path: "/Applications/Control.app", version: version,
                     bundleIdentifier: "com.control.studyapp", modified: nil)
    }

    func testUpToDateIsNoOp() throws {
        let harness = ServicesHarness(
            latestResult: .success(makeRelease("1.2.0")),
            installed: [installedApp(version: "1.2.0")]
        )
        defer { harness.cleanup() }
        try harness.services.update(assumeYes: false, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(harness.engine.calls, 0)
        XCTAssertEqual(harness.prompter.asked, 0)
    }

    func testNewerInstalledIsNoOp() throws {
        let harness = ServicesHarness(
            latestResult: .success(makeRelease("1.2.0")),
            installed: [installedApp(version: "2.0.0")]
        )
        defer { harness.cleanup() }
        try harness.services.update(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(harness.engine.calls, 0)
    }

    func testAvailableUpdateRunsEngine() throws {
        let harness = ServicesHarness(
            latestResult: .success(makeRelease("1.2.0")),
            installed: [installedApp(version: "1.0.0")]
        )
        defer { harness.cleanup() }
        try harness.services.update(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(harness.engine.calls, 1)
        XCTAssertEqual(harness.engine.approvedRelease, makeRelease("1.2.0"))
    }

    func testUpdateWhenNotInstalledInstalls() throws {
        let harness = ServicesHarness(installed: [])
        defer { harness.cleanup() }
        try harness.services.update(assumeYes: true, launch: false, destDir: nil, allowUnsigned: false)
        XCTAssertEqual(harness.engine.calls, 1)
    }
}

// MARK: - Uninstall flows

final class UninstallServiceTests: XCTestCase {
    func testUninstallRemovesBundlesPreservesDataNoLeftovers() throws {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        let first = try harness.makeBundle(name: "one")
        let second = try harness.makeBundle(name: "two")
        let services = MutatingServices(
            latest: harness.latest,
            apps: FakeApps(apps: [first, second]),
            focus: FakeFocus(value: clearFocus()),
            report: { _ in },
            confirm: { _ in harness.prompter.confirm("") },
            engine: harness.engine,
            lock: harness.lock,
            files: harness.files
        )
        let sentinel = (harness.tempDir as NSString).appendingPathComponent("data-sentinel.txt")
        try "keep me\n".write(toFile: sentinel, atomically: true, encoding: .utf8)

        try services.uninstall(assumeYes: true)

        XCTAssertFalse(FileManager.default.fileExists(atPath: first.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: second.path))
        XCTAssertEqual(try String(contentsOfFile: sentinel, encoding: .utf8), "keep me\n")
        let leftovers = (try? FileManager.default.contentsOfDirectory(atPath: harness.tempDir)) ?? []
        XCTAssertFalse(leftovers.contains { $0.contains("ibctrl-backup") }, "backups cleaned: \(leftovers)")
    }

    func testUninstallRollsBackWhenSecondMoveFails() throws {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        let first = try harness.makeBundle(name: "one")
        let second = try harness.makeBundle(name: "two")
        harness.files.failOnMoveNumber = 2
        let services = MutatingServices(
            latest: harness.latest,
            apps: FakeApps(apps: [first, second]),
            focus: FakeFocus(value: clearFocus()),
            report: { _ in },
            confirm: { _ in harness.prompter.confirm("") },
            engine: harness.engine,
            lock: harness.lock,
            files: harness.files
        )
        XCTAssertThrowsError(try services.uninstall(assumeYes: true)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 1)
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath: first.path), "first copy restored")
        XCTAssertTrue(FileManager.default.fileExists(atPath: second.path), "second copy untouched")
    }

    func testUninstallRefusesWhileTargetRunning() throws {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        let app = try harness.makeBundle(name: "one")
        let running = RunningControl(pid: 99, executablePath: app.executablePath)
        let services = MutatingServices(
            latest: harness.latest,
            apps: FakeApps(apps: [app]),
            focus: FakeFocus(value: FocusAssessment(persisted: .none, dataFile: "/tmp/data.json", running: [running])),
            report: { _ in },
            confirm: { _ in harness.prompter.confirm("") },
            engine: harness.engine,
            lock: harness.lock,
            files: harness.files
        )
        XCTAssertThrowsError(try services.uninstall(assumeYes: true)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 7)
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath: app.path))
    }

    func testUninstallWhenNotInstalled() {
        let harness = ServicesHarness()
        defer { harness.cleanup() }
        XCTAssertThrowsError(try harness.services.uninstall(assumeYes: true)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 8)
        }
    }

    func testUninstallDeclinedKeepsApp() throws {
        let harness = ServicesHarness(promptAnswer: false)
        defer { harness.cleanup() }
        let app = try harness.makeBundle(name: "one")
        let services = MutatingServices(
            latest: harness.latest,
            apps: FakeApps(apps: [app]),
            focus: FakeFocus(value: clearFocus()),
            report: { _ in },
            confirm: { _ in harness.prompter.confirm("") },
            engine: harness.engine,
            lock: harness.lock,
            files: harness.files
        )
        XCTAssertThrowsError(try services.uninstall(assumeYes: false)) { error in
            XCTAssertEqual((error as? IBError)?.exitCode, 5)
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath: app.path))
    }
}

// MARK: - Discovery

final class AppDiscoveryTests: XCTestCase {
    func testDestOverrideReadsPlistVersion() throws {
        let temp = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("ibctrl-discovery-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(atPath: temp) }
        let appPath = (temp as NSString).appendingPathComponent("Control.app")
        try FileManager.default.createDirectory(
            atPath: (appPath as NSString).appendingPathComponent("Contents"),
            withIntermediateDirectories: true
        )
        let plist: [String: Any] = [
            "CFBundleIdentifier": "com.control.studyapp",
            "CFBundleShortVersionString": "3.2.1",
            "CFBundleExecutable": "Control",
        ]
        let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
        try data.write(to: URL(fileURLWithPath: (appPath as NSString).appendingPathComponent("Contents/Info.plist")))

        let discovery = AppDiscovery(destDirOverride: temp)
        let found = discovery.installedApps()
        XCTAssertEqual(found.count, 1)
        XCTAssertEqual(found.first?.version, "3.2.1")
        XCTAssertEqual(found.first?.bundleIdentifier, "com.control.studyapp")
        XCTAssertEqual(found.first?.semVer, SemVer("3.2.1"))
    }
}
