import SwiftUI
import AppKit
import Combine
import ControlCore
import Darwin

enum AppTab: String, CaseIterable, Identifiable {
    case tasks, timer, planner, modes, history, notes
    var id: String { rawValue }
    var title: String {
        switch self {
        case .tasks: return "Tasks"
        case .timer: return "Focus"
        case .planner: return "Planner"
        case .modes: return "Modes"
        case .history: return "History"
        case .notes: return "Notes"
        }
    }
    var icon: String {
        switch self {
        case .tasks: return "checkmark.circle"
        case .timer: return "timer"
        case .planner: return "calendar"
        case .modes: return "shield.lefthalf.filled"
        case .history: return "chart.bar.xaxis"
        case .notes: return "note.text"
        }
    }
}

@MainActor
final class ControlStore: ObservableObject {
    @Published var data: ControlData {
        didSet {
            guard !loading else { return }
            scheduleSave()
            scheduleObsidianSync()
        }
    }
    @Published var selectedTab: AppTab = .timer
    @Published var showIntroduction = false
    @Published var sessionAudioMuted = false
    @Published var showSettings = false
    @Published var showCommandPalette = false
    @Published var showLeaveLock = false
    @Published var showQuickCapture = false
    @Published var completedSession: ControlSession?
    @Published var errorMessage: String?
    @Published var toast: String?
    @Published var now = Date()
    @Published var blockingStatus = ShieldStatus()
    @Published var helperInstalled = false
    @Published var googleBusy = false
    @Published var googleMessage: String?
    @Published var googleNeedsReauth = false
    @Published var googleState: SyncState?
    @Published var googleCalendars: [GoogleCalendarChoice] = []
    @Published var obsidianMessage: String?
    @Published var lastSavedAt: Date?
    @Published var setupStep = 0
    @Published var plannerTaskID: String?

    let path: URL
    private let root: URL
    private let shield: ShieldDriving?
    private var clock: Timer?
    private var autoTimer: Timer?
    private var saveWork: DispatchWorkItem?
    private var googleSyncWork: DispatchWorkItem?
    private var lastGoogleAutoSync = Date.distantPast
    private var obsidianWork: DispatchWorkItem?
    private var loading = true
    private(set) var writesBlocked = false
    private var lockFD: Int32 = -1
    private var lastTick: Date?
    private var lastSave = Date.distantPast
    private var lastObsidianSignature = ""
    private var lastObsidianRead = Date.distantPast
    private var lastAutoTick = Date.distantPast
    private var phaseNotificationID: String?
    private var lastActivityPoll = Date.distantPast
    private var lastActivityApp: String?
    private var lastWidgetPublish = Date.distantPast
    private var lastCompanionFingerprint: String?
    private var lastPurposeFingerprint: String?
    private var companionTimer: Timer?
    private var quickNoteHotkey: GlobalHotkey?
    private var focusObserver: NSObjectProtocol?
    private let notifiedKey = "control.swift.autoexec.notified"

    init(root: URL? = nil, runClock: Bool = true, shield: ShieldDriving? = nil) {
        let base = root
            ?? ProcessInfo.processInfo.environment["CONTROL_SWIFT_DATA_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("ControlSwift", isDirectory: true)
        self.root = base
        self.path = base.appendingPathComponent("data.json")
        self.shield = shield ?? (runClock ? NativeShield() : nil)
        self.data = ControlData()
        load(runClock: runClock)
        loadGoogleStatus()
        if runClock {
            clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.tick() }
            }
            RunLoop.main.add(clock!, forMode: .common)
            autoTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.autoExecTick() }
            }
            RunLoop.main.add(autoTimer!, forMode: .common)
            companionTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.checkCompanionFiles() }
            }
            RunLoop.main.add(companionTimer!, forMode: .common)
        }
        helperInstalled = FileManager.default.isExecutableFile(atPath: MacShieldSystem.helper)
        lastTick = Date()
        lastObsidianSignature = taskSignature
        shield?.onDistraction = { [weak self] name in
            self?.recordDistraction(app: name)
        }
        WidgetBridge.publish(data, force: true)
        if runClock {
            let hotkey = GlobalHotkey { [weak self] in
                self?.showQuickCapture = true
                WindowActions.showMainWindow()
            }
            if hotkey.register() { quickNoteHotkey = hotkey }
            focusObserver = NotificationCenter.default.addObserver(
                forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in self?.scheduleGoogleSync(delay: 3) }
            }
        }
    }

    deinit {
        clock?.invalidate()
        autoTimer?.invalidate()
        companionTimer?.invalidate()
        googleSyncWork?.cancel()
        if let focusObserver { NotificationCenter.default.removeObserver(focusObserver) }
        if lockFD >= 0 { close(lockFD) }
    }

    // MARK: - Loading & persistence

    private func load(runClock: Bool) {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: root, withIntermediateDirectories: true)
            if runClock {
                lockFD = open(root.appendingPathComponent("store.lock").path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
                if lockFD < 0 || flock(lockFD, LOCK_EX | LOCK_NB) != 0 {
                    throw ControlError.invalid("Another Control window is already using this data. Close it before continuing.")
                }
            }
        } catch {
            writesBlocked = true
            errorMessage = error.localizedDescription
        }

        if fm.fileExists(atPath: path.path) {
            do {
                let bytes = try Data(contentsOf: path)
                data = try ControlJSON.decoder().decode(ControlData.self, from: bytes)
                normalize()
                loading = false
                recoverSession()
                return
            } catch {
                writesBlocked = true
                loading = false
                errorMessage = "Your native data file could not be read. It has been left untouched at \(path.path). \(error.localizedDescription)"
                return
            }
        }

        // First launch: adopt an existing React store without modifying it.
        if let legacyURL = legacyStoreURL(), fm.fileExists(atPath: legacyURL.path) {
            do {
                let bytes = try Data(contentsOf: legacyURL)
                data = try ControlJSON.decoder().decode(ControlData.self, from: bytes)
                normalize()
                loading = false
                saveNow(backup: false)
                toast = "Imported your existing Control data."
                recoverSession()
                return
            } catch {
                errorMessage = "Found \(legacyURL.path) but could not import it: \(error.localizedDescription)"
            }
        }

        data = ControlData()
        normalize()
        loading = false
        saveNow(backup: false)
    }

    /// Restore the last sync summary so Settings can show status before the
    /// next run, and re-present an expired authorization.
    private func loadGoogleStatus() {
        guard data.settings.googleCalendar.connected else { return }
        let state = GoogleSyncStateFile(url: GoogleCalendarService.syncStateURL).load()
        googleState = state
        googleNeedsReauth = state.lastErrorCode == "auth_required"
    }

    private func legacyStoreURL() -> URL? {
        if let custom = ProcessInfo.processInfo.environment["CONTROL_DATA_DIR"] {
            return URL(fileURLWithPath: custom, isDirectory: true).appendingPathComponent("data.json")
        }
        let home = FileManager.default.homeDirectoryForCurrentUser
        let url = home.appendingPathComponent(".control-app/data.json")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    private func normalize() {
        if data.modes.isEmpty { data.modes = DefaultData.modes }
        data.modes.sort { $0.order < $1.order }
        if !data.modes.contains(where: { $0.id == data.settings.defaultModeId }) {
            data.settings.defaultModeId = data.modes.first?.id ?? DefaultData.modeID
        }
        for index in data.modes.indices {
            if data.modes[index].websiteRestrictionMode != "allowlist" { data.modes[index].websiteRestrictionMode = "blocklist" }
            if data.modes[index].appRestrictionMode != "allowlist" { data.modes[index].appRestrictionMode = "blocklist" }
        }
        data.tasks.sort { $0.order < $1.order }
        for index in data.tasks.indices {
            if data.tasks[index].title.isEmpty { data.tasks[index].title = "Untitled task" }
        }
        data.sessions.sort { $0.startTime > $1.startTime }
        for index in data.sessions.indices {
            if data.sessions[index].actualWorkMinutes > 0 {
                let duration = data.sessions[index].endTime.timeIntervalSince(data.sessions[index].startTime)
                if duration >= 0 && duration < 30 { data.sessions[index].actualWorkMinutes = 0 }
            }
        }
        data.notes.sort { $0.createdAt > $1.createdAt }
        let activityCutoff = Date().addingTimeInterval(-14 * 24 * 3600).timeIntervalSince1970 * 1000
        data.activitySamples = data.activitySamples
            .filter { $0.t >= activityCutoff && !$0.app.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .suffix(3000)
            .map { ActivitySample(t: $0.t, app: String($0.app.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))) }
        data.distractions = Array(data.distractions.filter {
            !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && ($0.kind == "app" || $0.kind == "site")
        }.suffix(1000)).map {
            DistractionEvent(t: $0.t, kind: $0.kind, name: String($0.name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160)),
                             modeId: $0.modeId, modeName: $0.modeName)
        }
        data.modeFolders = data.modeFolders.filter { folder in data.modes.contains { $0.folderId == folder.id } || folder.name.isEmpty == false }
        let modeFolderIDs = Set(data.modeFolders.map(\.id))
        for index in data.modes.indices where data.modes[index].folderId != nil {
            if !modeFolderIDs.contains(data.modes[index].folderId!) { data.modes[index].folderId = nil }
        }
        if data.settings.dailyGoalMinutes < 1 { data.settings.dailyGoalMinutes = 120 }
        if data.settings.dailyGoalMinutes > 1440 { data.settings.dailyGoalMinutes = 1440 }
        if !data.settings.setupCompleted {
            if data.sessions.isEmpty, data.settings.userName.isEmpty, data.activeSession == nil {
                data.settings.quickFocusBlocking = data.settings.quickFocusBlocking ?? false
            }
            data.settings.setupCompleted = true
        }
    }

    private func recoverSession() {
        guard let session = data.activeSession else {
            reconcileShield()
            return
        }
        selectedTab = .timer
        let remaining = session.remainingSeconds(at: Date())
        if session.isPaused || remaining > 0 {
            lastTick = Date()
            reconcileShield()
            schedulePhaseNotification()
            return
        }
        // The phase expired while the app was closed. Preserve real work.
        finishSession(cancelled: true, reason: "app-restarted", force: true)
    }

    var taskSignature: String {
        data.tasks.map { "\($0.id)|\($0.title)|\($0.completed)|\($0.order)|\($0.modeId ?? "")" }.joined(separator: "\n")
    }

    private func scheduleSave() {
        guard !writesBlocked else { return }
        saveWork?.cancel()
        let interval: TimeInterval = data.activeSession != nil ? 4.0 : 0.35
        let elapsed = Date().timeIntervalSince(lastSave)
        let delay = max(0.05, interval - elapsed)
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor in self?.saveNow(backup: false) }
        }
        saveWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    func saveNow(backup: Bool = false) {
        guard !writesBlocked else { return }
        saveWork?.cancel()
        do {
            let encoder = ControlJSON.encoder(pretty: true)
            let bytes = try encoder.encode(data)
            try SnapshotFiles.replace(bytes, at: path, backup: backup)
            lastSave = Date()
            lastSavedAt = lastSave
        } catch {
            errorMessage = "Could not save Control data: \(error.localizedDescription)"
        }
    }

    // MARK: - Clock

    private func tick() {
        now = Date()
        pollActivity(at: now)
        if now.timeIntervalSince(lastWidgetPublish) >= 15 {
            lastWidgetPublish = now
            WidgetBridge.publish(data)
        }
        guard var session = data.activeSession else {
            if now.timeIntervalSince(lastAutoTick) >= 20 { autoExecTick() }
            reconcileShield()
            return
        }
        let current = Date()
        if !session.isPaused {
            let delta = max(0, min(2.0, current.timeIntervalSince(lastTick ?? current)))
            if session.isWork || session.isChill {
                session.accumulatedWorkSeconds += Int(delta)
                if session.isWork, let taskID = currentTaskID(for: session) {
                    var dwell = session.taskDwellSeconds ?? [:]
                    dwell[taskID, default: 0] += Int(delta)
                    session.taskDwellSeconds = dwell
                }
            }
            if session.remainingSeconds(at: current) <= 0 {
                data.activeSession = session
                handlePhaseEnd(at: current)
                lastTick = current
                return
            }
            data.activeSession = session
        }
        lastTick = current
        if current.timeIntervalSince(lastAutoTick) >= 20 { autoExecTick() }
        reconcileShield()
    }

    private func currentTaskID(for session: ActiveSessionState) -> String? {
        let tasks = session.taskIds.compactMap { data.task(id: $0) }
        let remaining = tasks.filter { !$0.completed && !session.completedTaskIds.contains($0.id) }
        if let active = session.activeTaskId, remaining.contains(where: { $0.id == active }) { return active }
        return remaining.first?.id
    }

    // MARK: - Activity tracking & distraction autopsy

    /// Mirrors React's ActivityTracker: one frontmost-app sample every 30 s,
    /// emitted only when the frontmost application changes. Sample timestamps
    /// are epoch milliseconds. Retention and caps match storage.ts
    /// (14 days / 3 000 samples; 1 000 distraction events).
    private func pollActivity(at date: Date) {
        guard data.settings.activityTracking?.enabled ?? true else {
            lastActivityApp = nil
            return
        }
        guard date.timeIntervalSince(lastActivityPoll) >= 30 else { return }
        lastActivityPoll = date
        guard let raw = NSWorkspace.shared.frontmostApplication?.localizedName else { return }
        let app = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        guard !app.isEmpty, app != lastActivityApp else { return }
        lastActivityApp = app
        var samples = data.activitySamples
        samples.append(ActivitySample(t: (date.timeIntervalSince1970 * 1000).rounded(), app: app))
        if samples.count > 3000 { samples.removeFirst(samples.count - 3000) }
        data.activitySamples = samples
    }

    private func recordDistraction(app: String) {
        let name = String(app.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160))
        guard !name.isEmpty else { return }
        let session = data.activeSession
        var events = data.distractions
        events.append(DistractionEvent(t: (Date().timeIntervalSince1970 * 1000).rounded(),
                                       kind: "app", name: name,
                                       modeId: session?.modeId, modeName: session?.modeName))
        if events.count > 1000 { events.removeFirst(events.count - 1000) }
        data.distractions = events
    }

    var activeSession: ActiveSessionState? { data.activeSession }

    var currentTask: TaskItem? {
        guard let session = data.activeSession else { return nil }
        if let id = currentTaskID(for: session) { return data.task(id: id) }
        return nil
    }

    var currentMode: StudyMode? {
        guard let session = data.activeSession else { return nil }
        return data.mode(id: session.modeId)
    }

    var remainingSeconds: Int { data.activeSession?.remainingSeconds(at: now) ?? 0 }

    var phaseTitle: String {
        switch data.activeSession?.phase {
        case "work": return "Control"
        case "short_break": return "Break"
        case "long_break": return "Long break"
        case "chill": return "Chill"
        default: return "Idle"
        }
    }

    var menuBarTitle: String {
        guard let session = data.activeSession else { return "Control" }
        let seconds = session.remainingSeconds(at: now)
        let prefix = session.isPaused ? "⏸ " : ""
        return prefix + String(format: "%02d:%02d", seconds / 60, seconds % 60)
    }

    var menuBarIcon: String {
        guard let session = data.activeSession else { return "timer" }
        return session.isPaused ? "pause.circle" : (session.isWork ? "timer" : "cup.and.saucer")
    }

    var sessionCycleLabel: String {
        guard let session = data.activeSession else { return "" }
        if session.isChillMode { return "Free time" }
        let offset = session.taskCycleOffsets?[session.activeTaskId ?? ""] ?? 0
        let total = data.task(id: session.activeTaskId)?.cycles ?? session.totalCycles
        return "Cycle \(min(total, session.currentCycle + offset)) of \(total)"
    }

    // MARK: - Setup

    func completeSetup(name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        data.settings.userName = String(trimmed.prefix(40))
        data.settings.setupCompleted = true
        if data.settings.defaultModeId.isEmpty || data.mode(id: data.settings.defaultModeId) == nil {
            data.settings.defaultModeId = data.defaultMode.id
        }
        saveNow(backup: false)
        applyLaunchAtLogin()
        showIntroduction = false
        selectedTab = .timer
        toast = trimmed.isEmpty ? "Welcome to Control." : "Welcome to Control, \(displayName)."
    }

    // MARK: - Session lifecycle

    var quickFocusMinutes: Int {
        SessionRules.resolveTaskWorkMinutes(task: nil, override: data.settings.quickFocusMinutes,
                                            legacyModeWorkMinutes: data.defaultMode.workDuration)
    }

    var quickFocusBlocking: Bool { data.settings.quickFocusBlocking ?? data.settings.blockingEnabled }

    var quickFocusCanBlock: Bool {
        data.settings.blockingEnabled && data.defaultMode.blockingStrategy != "none" && data.defaultMode.isChillMode != true
    }

    func startQuickFocus() {
        _ = startSession(mode: data.defaultMode, workMins: quickFocusMinutes,
                         cycles: 1, blockingOverride: quickFocusBlocking, skipLongConfirmation: true)
    }

    func startTask(_ task: TaskItem, silent: Bool = false) {
        let preset = data.mode(id: task.modeId)
        _ = startSession(mode: preset ?? data.defaultMode, taskIDs: [task.id],
                         workMins: preset == nil ? task.workMinutes ?? quickFocusMinutes : nil,
                         blockingOverride: preset == nil ? quickFocusBlocking : nil, silent: silent)
    }

    var activeBlockingRequested: Bool {
        guard let session = data.activeSession else { return false }
        return data.settings.blockingEnabled && session.blockingOverride != false &&
            !session.isChillMode && session.blockingStrategy != "none"
    }

    var canAdjustActiveBlocking: Bool {
        guard let session = data.activeSession else { return false }
        return data.settings.blockingEnabled && !session.isChillMode &&
            session.blockingStrategy != "none" && session.blockingStrategy != "selfcontrol" &&
            !blockingStatus.irreversible
    }

    var canAdjustActiveDuration: Bool {
        !blockingStatus.irreversible &&
            !(data.activeSession?.blockingStrategy == "selfcontrol" && activeBlockingRequested)
    }

    func toggleActiveBlocking() {
        guard canAdjustActiveBlocking, var session = data.activeSession else { return }
        session.blockingOverride = !activeBlockingRequested
        data.activeSession = session
        reconcileShield(force: true)
        saveNow()
    }

    func adjustActivePhase(by seconds: Int) {
        guard canAdjustActiveDuration, var session = data.activeSession,
              session.remainingSeconds() + seconds > 0,
              session.phaseDurationSeconds + seconds <= 1440 * 60 else { return }
        session.phaseDurationSeconds += seconds
        now = Date()
        data.activeSession = session
        saveNow()
        schedulePhaseNotification()
    }

    @discardableResult
    func startSession(mode: StudyMode, taskIDs: [String] = [], taskTitle: String? = nil,
                      workMins: Int? = nil, breakMins: Int? = nil, cycles: Int? = nil,
                      blockingOverride: Bool? = nil, sourceBlock: ScheduleBlock? = nil,
                      silent: Bool = false, chill: Bool = false, skipLongConfirmation: Bool = false) -> Bool {
        guard data.activeSession == nil, !writesBlocked else { return false }

        var ids = taskIDs
        var newTask: TaskItem?
        if let title = taskTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty {
            let task = TaskItem(title: title, order: data.tasks.count, modeId: mode.id)
            ids.insert(task.id, at: 0)
            newTask = task
        }
        let tasks = ids.compactMap { data.task(id: $0) }
        let first = tasks.first
        let work = SessionRules.resolveTaskWorkMinutes(task: first, override: workMins, legacyModeWorkMinutes: mode.workDuration)
        let rest = SessionRules.resolveTaskBreakMinutes(task: first, override: breakMins, legacyModeBreakMinutes: mode.breakDuration)

        var totalCycles = chill ? 1 : SessionRules.resolveSessionCycles(tasks: data.tasks, taskIds: ids, modeCycles: mode.cycles, overrideCycles: cycles)
        if !chill, cycles == nil, ids.count > totalCycles {
            let countable = ids.filter { id in
                guard let task = data.task(id: id) else { return true }
                return task.source != "calendar"
            }
            if countable.count > totalCycles { totalCycles = min(12, countable.count) }
        }

        let wall = SessionRules.sessionWallMinutesFull(workMins: work, breakMins: rest, cycles: totalCycles,
                                                       longBreakMins: mode.longBreakDuration ?? 0,
                                                       longBreakInterval: mode.longBreakInterval ?? 0)
        if !silent, !skipLongConfirmation, wall > SessionRules.longSessionConfirmWallMinutes {
            let hours = wall / 60
            let minutes = wall % 60
            let wallText = hours > 0 ? "\(hours)h \(minutes)m" : "\(minutes)m"
            let names = tasks.prefix(3).map(\.title).joined(separator: ", ")
            guard confirm("Start \(totalCycles) block\(totalCycles == 1 ? "" : "s") in \(mode.name)?",
                          "\(work)m work / \(rest)m break · about \(wallText) total\(names.isEmpty ? "" : "\n\(names)")") else {
                return false
            }
        }

        var offsets: [String: Int] = [:]
        for id in ids {
            if let task = data.task(id: id), let done = task.cyclesCompleted, done > 0 { offsets[id] = done }
        }

        let stamp = Date().timeIntervalSince1970 * 1000
        var session = ActiveSessionState(
            modeId: mode.id, modeName: mode.name, modeIcon: mode.icon ?? "shield", modeColor: mode.color ?? "#38bdf8",
            isChillMode: chill || mode.isChillMode == true,
            workDurationMins: work, breakDurationMins: rest, totalCycles: totalCycles,
            currentCycle: 1, phase: chill ? "chill" : "work", phaseStartTime: stamp,
            phaseDurationSeconds: chill ? work * 60 : work * 60, accumulatedWorkSeconds: 0,
            completedCyclesCount: 0, isPaused: false, pauseStartedAt: nil,
            totalPauseSecondsThisPhase: 0, totalPauseSecondsAllPhases: 0,
            taskIds: ids, activeTaskId: ids.first, completedTaskIds: [],
            blocklist: mode.blocklist, blockedApps: mode.blockedApps,
            allowlist: mode.allowlist, allowedApps: mode.allowedApps,
            websiteRestrictionMode: mode.websiteRestrictionMode,
            appRestrictionMode: mode.appRestrictionMode,
            blockingStrategy: chill ? "none" : mode.blockingStrategy,
            blockingOverride: blockingOverride, countTowardStats: mode.countTowardStats ?? true,
            allowBreakWebsites: mode.allowBreakWebsites ?? true, startedAt: Date(),
            longBreakDurationMins: mode.longBreakDuration ?? 0, longBreakInterval: mode.longBreakInterval ?? 0,
            taskDwellSeconds: [:], taskCycleOffsets: offsets,
            sourceBlockId: sourceBlock?.id, sourceBlockDate: sourceBlock?.date, skippedPhases: 0
        )
        if !chill {
            blockingStatus = shield?.sync(session: session, enabled: data.settings.blockingEnabled, now: Date()) ?? ShieldStatus()
        } else {
            blockingStatus = ShieldStatus()
        }
        if let error = blockingStatus.error, !silent {
            let coverage = blockingStatus.active ? "Only partial blocking is active." : "No blocking is active."
            guard confirm("Control could not fully enable your Shield", "\(coverage)\n\n\(error)\n\nStart the timer anyway?") else {
                _ = shield?.sync(session: nil, enabled: false, now: Date())
                blockingStatus = ShieldStatus()
                return false
            }
        }
        // Authorization time should not consume the first work block.
        let start = Date()
        session.phaseStartTime = start.timeIntervalSince1970 * 1000
        session.startedAt = start

        if let newTask { data.tasks.append(newTask) }
        data.activeSession = session
        completedSession = nil
        selectedTab = .timer
        lastTick = start
        saveNow()
        schedulePhaseNotification()
        return true
    }

    private func handlePhaseEnd(at date: Date) {
        guard var session = data.activeSession else { return }
        session.transitioning = true
        if session.isChill {
            session.phase = "completed"
            data.activeSession = session
            finishSession(cancelled: false, force: true)
            return
        }
        if session.isWork {
            let previousCompleted = session.completedCyclesCount
            let taskID = session.taskIds.indices.contains(session.currentCycle - 1)
                ? session.taskIds[session.currentCycle - 1]
                : session.activeTaskId
            session.completedCyclesCount = previousCompleted + 1
            if let taskID { creditCycle(taskID) }
            let finished = SessionRules.resolveWorkCompletion(completedCyclesCount: previousCompleted, totalCycles: session.totalCycles)
            if finished {
                session.phase = "completed"
                session.phaseStartTime = date.timeIntervalSince1970 * 1000
                data.activeSession = session
                finishSession(cancelled: false, force: true)
                return
            }
            let cycleNumber = session.completedCyclesCount
            let longBreak = (session.longBreakInterval ?? 0) > 0
                && (session.longBreakDurationMins ?? 0) > 0
                && cycleNumber % (session.longBreakInterval ?? 1) == 0
            let seconds = SessionRules.breakSeconds(afterCycle: cycleNumber, session: session)
            session.phase = longBreak ? "long_break" : "short_break"
            session.phaseDurationSeconds = seconds
            session.phaseStartTime = date.timeIntervalSince1970 * 1000
            session.totalPauseSecondsThisPhase = 0
            session.isPaused = !(data.settings.autoStartBreaks)
            session.pauseStartedAt = session.isPaused ? date.timeIntervalSince1970 * 1000 : nil
            session.transitioning = false
            data.activeSession = session
            playSound(complete: false)
            Notifications.send(title: longBreak ? "Long break" : "Break time",
                               body: "You completed control block \(cycleNumber). Step away for \(max(1, seconds / 60)) minutes.")
            schedulePhaseNotification()
        } else {
            session.currentCycle += 1
            let slot = session.taskIds.indices.contains(session.currentCycle - 1) ? data.task(id: session.taskIds[session.currentCycle - 1]) : nil
            if let slot, !slot.completed, !session.completedTaskIds.contains(slot.id) {
                session.activeTaskId = slot.id
            } else if let next = currentTaskID(for: session) {
                session.activeTaskId = next
            }
            let task = data.task(id: session.activeTaskId)
            session.workDurationMins = SessionRules.resolveTaskWorkMinutes(task: task, legacyModeWorkMinutes: data.mode(id: session.modeId)?.workDuration)
            session.phase = "work"
            session.phaseDurationSeconds = session.workDurationMins * 60
            session.phaseStartTime = date.timeIntervalSince1970 * 1000
            session.totalPauseSecondsThisPhase = 0
            session.isPaused = !(data.settings.autoStartWork)
            session.pauseStartedAt = session.isPaused ? date.timeIntervalSince1970 * 1000 : nil
            session.transitioning = false
            data.activeSession = session
            playSound(complete: false)
            Notifications.send(title: "Back to Control", body: session.currentTaskTitle(in: data) ?? session.modeName)
            schedulePhaseNotification()
        }
        saveNow()
    }

    private func creditCycle(_ taskID: String) {
        guard let index = data.tasks.firstIndex(where: { $0.id == taskID }) else { return }
        let total = data.tasks[index].cycles ?? 1
        let done = data.tasks[index].cyclesCompleted ?? 0
        data.tasks[index].cyclesCompleted = min(total, done + 1)
        if let session = data.activeSession, session.completedCyclesCount >= session.totalCycles {
            if let blockID = session.sourceBlockId, let day = session.sourceBlockDate,
               var plan = data.plans[day], let blockIndex = plan.blocks.firstIndex(where: { $0.id == blockID }) {
                plan.blocks[blockIndex].status = "completed"
                plan.updatedAt = Date()
                data.plans[day] = plan
            }
        }
    }

    func pause() {
        guard var session = data.activeSession, !session.isPaused else { return }
        session.isPaused = true
        session.pauseStartedAt = Date().timeIntervalSince1970 * 1000
        data.activeSession = session
        lastTick = Date()
        Notifications.cancelPhase()
        saveNow()
    }

    func resume() {
        guard var session = data.activeSession, session.isPaused else { return }
        let stamp = Date().timeIntervalSince1970 * 1000
        if let pausedAt = session.pauseStartedAt {
            let seconds = max(0, Int((stamp - pausedAt) / 1000))
            session.totalPauseSecondsThisPhase += seconds
            session.totalPauseSecondsAllPhases += seconds
        }
        session.isPaused = false
        session.pauseStartedAt = nil
        data.activeSession = session
        lastTick = Date()
        schedulePhaseNotification()
        saveNow()
    }

    func togglePause() {
        if data.activeSession?.isPaused == true { resume() } else { pause() }
    }

    func skipPhase() {
        guard var session = data.activeSession, !session.isCompleted else { return }
        session.skippedPhases = (session.skippedPhases ?? 0) + 1
        data.activeSession = session
        handlePhaseEnd(at: Date())
    }

    @discardableResult
    func stopSession(cancelled: Bool = true, force: Bool = false) -> Bool {
        guard let session = data.activeSession else { return true }
        if !force, !session.canLeave {
            errorMessage = "Finish or skip the current work block before leaving. Pausing keeps your Shield active."
            return false
        }
        if force, !cancelled {
            // "Finish" from the menu is an early completion, not a cancel.
        }
        if force && session.isWork && cancelled {
            guard confirm("End this session?", "Accumulated work of at least one minute will be saved. Website and app restrictions will be released.") else { return false }
        }
        finishSession(cancelled: cancelled, force: true)
        return data.activeSession == nil
    }

    /// Ends the current session without any confirmation. Used by the quit
    /// handler and the leave-lock screen once the person has already decided.
    func endSessionImmediately(cancelled: Bool = true) {
        finishSession(cancelled: cancelled, force: true)
    }

    private func finishSession(cancelled: Bool, reason: String? = nil, force: Bool = false) {
        guard let session = data.activeSession else { return }
        let tasks = session.taskIds.compactMap { data.task(id: $0) }
        let completedTasks = tasks.filter { $0.completed || session.completedTaskIds.contains($0.id) }
        let seconds = session.accumulatedWorkSeconds
        let minutes = seconds < 30 ? 0 : max(1, Int((Double(seconds) / 60).rounded()))
        let record = !cancelled || seconds >= 60
        var summary: ControlSession?
        if record {
            let livePause = session.isPaused ? max(0, Int((Date().timeIntervalSince1970 * 1000 - (session.pauseStartedAt ?? 0)) / 1000)) : 0
            let pause = session.totalPauseSecondsAllPhases + session.totalPauseSecondsThisPhase + livePause
            let wall = max(0, Int(Date().timeIntervalSince(session.startedAt)))
            var item = ControlSession(
                id: session.id, modeId: session.modeId, modeName: session.modeName, modeIcon: session.modeIcon,
                isChillMode: session.isChillMode, startTime: session.startedAt, endTime: Date(),
                plannedWorkMinutes: session.isChillMode ? session.workDurationMins : session.totalCycles * session.workDurationMins,
                actualWorkMinutes: minutes,
                plannedCycles: session.totalCycles, completedCycles: session.completedCyclesCount,
                status: cancelled ? "cancelled" : "completed",
                countTowardStats: session.countTowardStats,
                tasksTotal: tasks.count, tasksCompleted: completedTasks.count,
                taskTitles: tasks.map(\.title), completedTaskTitles: completedTasks.map(\.title),
                taskIds: session.taskIds, wallMinutes: wall / 60, pauseMinutes: pause / 60,
                skippedPhases: session.skippedPhases ?? 0,
                finishedEarly: session.completedCyclesCount < session.totalCycles,
                skipReason: reason
            )
            item.notes = nil
            data.sessions.insert(item, at: 0)
            if !cancelled && item.countTowardStats {
                data.tasks = Progress.allocateSessionMinutes(item, tasks: data.tasks, dwellSeconds: session.taskDwellSeconds)
            }
            if !cancelled, let blockID = session.sourceBlockId, let day = session.sourceBlockDate,
               var plan = data.plans[day], let index = plan.blocks.firstIndex(where: { $0.id == blockID }) {
                plan.blocks[index].status = "completed"
                plan.updatedAt = Date()
                data.plans[day] = plan
            }
            summary = item
        }
        data.activeSession = nil
        completedSession = summary
        lastTick = nil
        Notifications.cancelPhase()
        _ = shield?.sync(session: nil, enabled: false, now: Date())
        blockingStatus = ShieldStatus()
        if !cancelled {
            playSound(complete: true)
            Notifications.send(title: "Session complete", body: "\(minutes) focused minutes. Nicely done.")
        }
        saveNow(backup: false)
    }

    func completeCurrentTask() {
        guard data.activeSession != nil, let task = currentTask else { return }
        if let target = task.targetCount, target > 0, (task.doneCount ?? 0) < target {
            guard confirm("Mark task complete?", "\(task.doneCount ?? 0)/\(target) \(task.targetCountLabel ?? "items") completed.") else { return }
        }
        completeTask(task.id)
    }

    func completeTask(_ id: String) {
        guard let index = data.tasks.firstIndex(where: { $0.id == id }) else { return }
        data.tasks[index].completed = true
        data.tasks[index].completedAt = Date()
        if let session = data.activeSession {
            data.tasks[index].sessionId = session.id
            if !session.completedTaskIds.contains(id) {
                var updated = session
                updated.completedTaskIds.append(id)
                if let next = updated.taskIds.first(where: { candidate in
                    candidate != id && !updated.completedTaskIds.contains(candidate) && data.task(id: candidate)?.completed == false
                }) {
                    updated.activeTaskId = next
                }
                data.activeSession = updated
            }
        }
        saveNow()
    }

    func toggleTask(_ id: String) {
        guard let index = data.tasks.firstIndex(where: { $0.id == id }) else { return }
        data.tasks[index].completed.toggle()
        data.tasks[index].completedAt = data.tasks[index].completed ? Date() : nil
        if data.tasks[index].completed { data.tasks[index].sessionId = data.activeSession?.id }
        if data.activeSession != nil {
            if data.tasks[index].completed { completeTask(id) }
        }
        saveNow()
    }

    func enqueue(_ task: TaskItem) {
        guard var session = data.activeSession, !session.taskIds.contains(task.id) else { return }
        session.taskIds.append(task.id)
        if session.activeTaskId == nil { session.activeTaskId = task.id }
        data.activeSession = session
        saveNow()
    }

    func switchMode(_ mode: StudyMode) {
        guard var session = data.activeSession else { return }
        session.modeId = mode.id
        session.modeName = mode.name
        session.modeIcon = mode.icon ?? session.modeIcon
        session.modeColor = mode.color ?? session.modeColor
        session.blocklist = mode.blocklist
        session.blockedApps = mode.blockedApps
        session.allowlist = mode.allowlist
        session.allowedApps = mode.allowedApps
        session.websiteRestrictionMode = mode.websiteRestrictionMode
        session.appRestrictionMode = mode.appRestrictionMode
        session.blockingStrategy = mode.blockingStrategy
        session.allowBreakWebsites = mode.allowBreakWebsites ?? true
        data.activeSession = session
        saveNow()
        reconcileShield(force: true)
    }

    // MARK: - Tasks & modes

    @discardableResult
    func addTask(_ title: String, modeId: String? = nil, cycles: Int? = nil,
                 workMinutes: Int? = nil, breakMinutes: Int? = nil,
                 targetCount: Int? = nil, targetLabel: String? = nil) -> TaskItem {
        let task = TaskItem(title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                            order: data.tasks.count, modeId: modeId,
                            cycles: cycles.map { SessionRules.clampCycles($0) },
                            workMinutes: workMinutes, breakMinutes: breakMinutes,
                            targetCount: targetCount, targetCountLabel: targetLabel)
        data.tasks.append(task)
        return task
    }

    func updateTask(_ task: TaskItem) {
        guard let index = data.tasks.firstIndex(where: { $0.id == task.id }) else { return }
        data.tasks[index] = task
    }

    func deleteTask(_ id: String) {
        data.tasks.removeAll { $0.id == id }
        if var session = data.activeSession {
            session.taskIds.removeAll { $0 == id }
            session.completedTaskIds.removeAll { $0 == id }
            if session.activeTaskId == id { session.activeTaskId = session.taskIds.first }
            data.activeSession = session
        }
    }

    func reorderTasks(_ tasks: [TaskItem]) {
        data.tasks = tasks.enumerated().map { index, task in
            var copy = task; copy.order = index; return copy
        }
    }

    func clearCompletedTasks() {
        data.tasks.removeAll { $0.completed }
    }

    func incrementTaskTarget(_ id: String, by amount: Int = 1) {
        guard let index = data.tasks.firstIndex(where: { $0.id == id }) else { return }
        let target = data.tasks[index].targetCount ?? 0
        let next = max(0, (data.tasks[index].doneCount ?? 0) + amount)
        data.tasks[index].doneCount = target > 0 ? min(target, next) : next
    }

    func startReview(_ taskID: String) {
        guard let index = data.tasks.firstIndex(where: { $0.id == taskID }) else { return }
        data.tasks[index] = ReviewRules.start(data.tasks[index])
    }

    func gradeReview(_ taskID: String, quality: Int) {
        guard let index = data.tasks.firstIndex(where: { $0.id == taskID }) else { return }
        data.tasks[index].review = ReviewRules.grade(data.tasks[index].review, quality: quality)
    }

    func clearReview(_ taskID: String) {
        guard let index = data.tasks.firstIndex(where: { $0.id == taskID }) else { return }
        data.tasks[index].review = nil
    }

    @discardableResult
    func addMode(_ name: String) -> StudyMode {
        let mode = StudyMode(name: name, order: data.modes.count)
        data.modes.append(mode)
        return mode
    }

    func updateMode(_ mode: StudyMode) {
        guard let index = data.modes.firstIndex(where: { $0.id == mode.id }) else { return }
        data.modes[index] = mode
        if data.activeSession?.modeId == mode.id { switchMode(mode) }
    }

    func updateDefaultMode(_ mode: StudyMode) {
        if let existing = data.mode(id: mode.id) {
            var updated = mode
            updated.folderId = existing.folderId
            updateMode(updated)
        } else {
            data.modes.append(mode)
        }
        if data.settings.defaultModeId != mode.id { data.settings.defaultModeId = mode.id }
        saveNow()
    }

    func deleteMode(_ id: String) {
        guard data.modes.count > 1 else { return }
        data.modes.removeAll { $0.id == id }
        if data.settings.defaultModeId == id { data.settings.defaultModeId = data.modes.first?.id ?? DefaultData.modeID }
        for index in data.modes.indices where data.modes[index].folderId != nil {
            if !data.modeFolders.contains(where: { $0.id == data.modes[index].folderId }) { data.modes[index].folderId = nil }
        }
    }

    func addModeFolder(_ name: String) -> ModeFolder {
        let folder = ModeFolder(name: name)
        data.modeFolders.append(folder)
        return folder
    }

    func deleteModeFolder(_ id: String) {
        data.modeFolders.removeAll { $0.id == id }
        for index in data.modes.indices where data.modes[index].folderId == id { data.modes[index].folderId = nil }
    }

    // MARK: - Notes

    @discardableResult
    func addNote(_ content: String, folderId: String? = nil) -> Note? {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let session = data.activeSession
        let note = Note(content: String(trimmed.prefix(20_000)),
                        taskId: currentTask?.id, taskTitle: currentTask?.title,
                        modeId: session?.modeId, modeName: session?.modeName,
                        folderId: folderId)
        data.notes.insert(note, at: 0)
        return note
    }

    func updateNote(_ note: Note) {
        guard let index = data.notes.firstIndex(where: { $0.id == note.id }) else { return }
        var updated = note
        updated.updatedAt = Date()
        data.notes[index] = updated
    }

    func deleteNote(_ id: String) {
        data.notes.removeAll { $0.id == id }
    }

    @discardableResult
    func addNoteFolder(_ name: String, modeId: String? = nil) -> NoteFolder {
        let folder = NoteFolder(name: name, modeId: modeId)
        data.noteFolders.append(folder)
        return folder
    }

    func updateNoteFolder(_ folder: NoteFolder) {
        guard let index = data.noteFolders.firstIndex(where: { $0.id == folder.id }) else { return }
        data.noteFolders[index] = folder
    }

    func deleteNoteFolder(_ id: String) {
        data.noteFolders.removeAll { $0.id == id }
        for index in data.notes.indices where data.notes[index].folderId == id {
            data.notes[index].folderId = nil
        }
    }

    func moveNote(_ noteID: String, to folderID: String?) {
        guard let index = data.notes.firstIndex(where: { $0.id == noteID }),
              data.notes[index].folderId != folderID else { return }
        data.notes[index].folderId = folderID
        data.notes[index].updatedAt = Date()
    }

    func updateModeFolder(_ folder: ModeFolder) {
        guard let index = data.modeFolders.firstIndex(where: { $0.id == folder.id }) else { return }
        data.modeFolders[index] = folder
    }

    func moveMode(_ modeID: String, toFolder folderID: String?) {
        guard let index = data.modes.firstIndex(where: { $0.id == modeID }) else { return }
        data.modes[index].folderId = folderID
    }

    // MARK: - Planner

    func blocks(on day: String) -> [ScheduleBlock] {
        (data.plans[day]?.blocks ?? []).sorted { $0.startTime < $1.startTime }
    }

    func saveBlock(_ block: ScheduleBlock, original: ScheduleBlock? = nil) {
        var plan = data.plans[block.date] ?? DayPlan(date: block.date)
        if let original, original.date != block.date, var oldPlan = data.plans[original.date] {
            oldPlan.blocks.removeAll { $0.id == original.id }
            data.plans[original.date] = oldPlan
        }
        var stored = block
        stored.updatedAt = ControlJSON.isoString(Date())
        if stored.createdAt == nil { stored.createdAt = stored.updatedAt }
        if let index = plan.blocks.firstIndex(where: { $0.id == stored.id }) {
            plan.blocks[index] = stored
        } else {
            plan.blocks.append(stored)
        }
        plan.updatedAt = Date()
        data.plans[block.date] = plan
        mirrorTask(for: stored)
        // A block that stopped being a task must not leave a mirrored task.
        if !stored.isTask, let taskId = stored.taskId, let task = data.task(id: taskId), task.source == "calendar", task.sourceId == stored.id {
            data.tasks.removeAll { $0.id == taskId }
        }
        scheduleGoogleSync(delay: 1.5)
    }

    private func mirrorTask(for block: ScheduleBlock) {
        guard block.isTask else { return }
        let title = block.taskTitle?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            ? block.taskTitle!
            : (block.modeName.isEmpty ? "Planned focus" : block.modeName)
        if let taskId = block.taskId, let index = data.tasks.firstIndex(where: { $0.id == taskId }) {
            data.tasks[index].title = title
            data.tasks[index].modeId = block.modeId.isEmpty ? nil : block.modeId
            data.tasks[index].cycles = max(1, block.cycles)
            data.tasks[index].workMinutes = max(1, block.workDuration)
            data.tasks[index].breakMinutes = max(0, block.breakDuration)
            data.tasks[index].source = "calendar"
            data.tasks[index].sourceId = block.id
            if let plan = data.plans[block.date], let index = plan.blocks.firstIndex(where: { $0.id == block.id }) {
                _ = index
            }
            return
        }
        if let index = data.tasks.firstIndex(where: { $0.source == "calendar" && $0.sourceId == block.id }) {
            data.tasks[index].title = title
            data.tasks[index].modeId = block.modeId.isEmpty ? nil : block.modeId
            data.tasks[index].cycles = max(1, block.cycles)
            data.tasks[index].workMinutes = max(1, block.workDuration)
            data.tasks[index].breakMinutes = max(0, block.breakDuration)
            return
        }
        var task = TaskItem(title: title, order: data.tasks.count,
                            modeId: block.modeId.isEmpty ? nil : block.modeId,
                            cycles: max(1, block.cycles),
                            workMinutes: max(1, block.workDuration),
                            breakMinutes: max(0, block.breakDuration),
                            source: "calendar", sourceId: block.id)
        task.cyclesCompleted = 0
        data.tasks.append(task)
        if let plan = data.plans[block.date], let index = plan.blocks.firstIndex(where: { $0.id == block.id }) {
            data.plans[block.date]?.blocks[index].taskId = task.id
            data.plans[block.date]?.blocks[index].taskTitle = task.title
        }
    }

    func deleteBlock(_ block: ScheduleBlock) {
        if let taskId = block.taskId, let task = data.task(id: taskId), task.source == "calendar", task.sourceId == block.id {
            data.tasks.removeAll { $0.id == taskId }
        } else {
            data.tasks.removeAll { $0.source == "calendar" && $0.sourceId == block.id }
        }
        data.plans[block.date]?.blocks.removeAll { $0.id == block.id }
        scheduleGoogleSync(delay: 1.5)
    }

    func toggleBlockComplete(_ block: ScheduleBlock) {
        guard var plan = data.plans[block.date], let index = plan.blocks.firstIndex(where: { $0.id == block.id }) else { return }
        plan.blocks[index].status = plan.blocks[index].status == "completed" ? "approved" : "completed"
        plan.updatedAt = Date()
        data.plans[block.date] = plan
        if let taskId = plan.blocks[index].taskId, let taskIndex = data.tasks.firstIndex(where: { $0.id == taskId }) {
            data.tasks[taskIndex].completed = plan.blocks[index].status == "completed"
            data.tasks[taskIndex].completedAt = data.tasks[taskIndex].completed ? Date() : nil
        }
    }

    func startBlock(_ block: ScheduleBlock) {
        guard block.isTask, block.timerEnabled != false else { return }
        let task = data.task(id: block.taskId)
        let preset = data.mode(id: block.modeId) ?? data.mode(id: task?.modeId)
        let mode = preset ?? data.defaultMode
        let taskIDs = task.map { [$0.id] } ?? []
        _ = startSession(mode: mode, taskIDs: taskIDs,
                         workMins: block.workDuration, breakMins: block.breakDuration,
                         cycles: block.cycleIndex == nil ? block.cycles : 1,
                         blockingOverride: block.controlMode ?? (preset == nil ? quickFocusBlocking : nil),
                         sourceBlock: block, silent: true)
    }

    func addPlanGoal(day: String, modeId: String, minutes: Int) {
        data.updatePlan(day) { plan in
            if let index = plan.goals.firstIndex(where: { $0.modeId == modeId }) {
                plan.goals[index].targetMinutes = minutes
            } else {
                plan.goals.append(PlanGoal(modeId: modeId, targetMinutes: minutes))
            }
        }
    }

    func togglePlanApproval(day: String) {
        data.updatePlan(day) { $0.isApproved.toggle() }
    }

    func savePlan(_ plan: DayPlan) {
        var updated = plan
        updated.updatedAt = Date()
        data.plans[updated.date] = updated
        scheduleGoogleSync(delay: 1.5)
    }

    // MARK: - Stats

    func deleteSession(_ id: String) {
        data.sessions.removeAll { $0.id == id }
    }

    func clearSessions() {
        data.sessions.removeAll()
    }

    func setDailyGoal(_ minutes: Int) {
        data.settings.dailyGoalMinutes = min(1440, max(15, minutes))
    }

    var todayMinutes: Int {
        Progress.minutesOnDay(data.sessions, dayKey: ControlJSON.localDayKey())
    }

    var streak: Int {
        Progress.computeStreak(data.sessions, goalMinutes: data.settings.dailyGoalMinutes)
    }

    var weeklyDigest: WeeklyDigest {
        Progress.weeklyDigest(data.sessions)
    }

    var totalMinutes: Int {
        data.sessions.filter(\.countTowardStats).reduce(0) { $0 + $1.actualWorkMinutes }
    }

    var goalProgress: Double {
        guard data.settings.dailyGoalMinutes > 0 else { return 0 }
        return min(1, Double(todayMinutes) / Double(data.settings.dailyGoalMinutes))
    }

    var greeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        if hour < 5 || hour >= 22 { return "Night Owl Mode" }
        if hour < 12 { return "Good Morning" }
        if hour < 17 { return "Good Afternoon" }
        return "Good Evening"
    }

    var displayName: String {
        let name = data.settings.userName.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? "there" : (name.components(separatedBy: " ").first ?? name)
    }

    // MARK: - Shield

    func reconcileShield(force: Bool = false) {
        guard !writesBlocked, let shield else { return }
        blockingStatus = shield.sync(session: data.activeSession,
                                     enabled: data.settings.blockingEnabled,
                                     now: Date())
        _ = force
    }

    func manageHelper(install: Bool) {
        guard data.activeSession == nil else {
            errorMessage = "End the session before changing the helper installation."
            return
        }
        let scriptName = install ? "install-helper.sh" : "remove-helper.sh"
        let resource = Bundle.module.url(forResource: "Resources/scripts/\(scriptName)", withExtension: nil)
            ?? Bundle.module.url(forResource: scriptName, withExtension: nil)
        let development = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("scripts/\(scriptName)")
        let script = resource.flatMap { FileManager.default.fileExists(atPath: $0.path) ? $0 : nil }
            ?? (FileManager.default.fileExists(atPath: development.path) ? development : nil)
        guard let script else {
            errorMessage = "Helper scripts are missing from the app bundle."
            return
        }
        let helper = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
            .appendingPathComponent("ControlHostsHelper")
        func quote(_ value: String) -> String {
            "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
        }
        let command = "/bin/sh " + quote(script.path) + (install ? " " + quote(helper.path) + " " + quote(NSUserName()) : "")
        let literal = command.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        do {
            _ = try NativeCommand.run("/usr/bin/osascript", ["-e", "do shell script \"\(literal)\" with administrator privileges"], timeout: 90)
            helperInstalled = FileManager.default.isExecutableFile(atPath: MacShieldSystem.helper)
            reconcileShield(force: true)
            toast = install ? "Website helper installed." : "Website helper removed."
        } catch {
            errorMessage = "Helper setup did not complete: \(error.localizedDescription)"
        }
    }

    // MARK: - Obsidian

    private func scheduleObsidianSync() {
        guard let config = data.settings.obsidian, config.enabled, config.autoSync, !config.vaultPath.isEmpty else { return }
        let signature = taskSignature
        guard signature != lastObsidianSignature else { return }
        obsidianWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.lastObsidianSignature = self.taskSignature
                self.syncObsidian(silent: true)
            }
        }
        obsidianWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
    }

    func syncObsidian(silent: Bool = false) {
        guard let config = data.settings.obsidian, config.enabled, !config.vaultPath.isEmpty else {
            if !silent { errorMessage = "Configure an Obsidian vault in Settings first." }
            return
        }
        do {
            let result = try ObsidianService.syncTasks(data.tasks, modes: data.modes, config: config)
            data.settings.obsidian?.lastSyncedAt = Date()
            lastObsidianSignature = taskSignature
            obsidianMessage = "Synced \(result.syncedCount) tasks to \(result.folder)"
            if !silent { toast = "Obsidian sync complete." }
        } catch {
            obsidianMessage = error.localizedDescription
            if !silent { errorMessage = "Obsidian sync failed: \(error.localizedDescription)" }
        }
    }

    func importObsidianTasks() {
        guard let config = data.settings.obsidian, config.enabled, !config.vaultPath.isEmpty else { return }
        do {
            let imported = try ObsidianService.readTasks(config)
            let result = ObsidianService.mergeImportedTasks(existing: data.tasks, imported: imported, modes: data.modes)
            if result.changed {
                data.tasks = result.tasks
                toast = "Imported \(imported.count) tasks from Obsidian."
                if result.needsIdBackfill { syncObsidian(silent: true) }
            }
        } catch {
            obsidianMessage = error.localizedDescription
        }
    }

    func exportNotesToObsidian() {
        guard let config = data.settings.obsidian, !config.vaultPath.isEmpty else {
            errorMessage = "Configure an Obsidian vault in Settings first."
            return
        }
        let folder = URL(fileURLWithPath: config.vaultPath, isDirectory: true)
            .appendingPathComponent("Control", isDirectory: true)
            .appendingPathComponent("Notes", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            for note in data.notes {
                let stamp = ControlJSON.localDayKey(note.createdAt)
                let name = "\(stamp)-\(String(note.id.suffix(6))).md"
                let body = "---\nmanaged-by: Control\nid: \(note.id)\ncreated: \(ControlJSON.isoString(note.createdAt))\n---\n\n\(note.content)\n"
                try body.write(to: folder.appendingPathComponent(name), atomically: true, encoding: .utf8)
            }
            toast = "Exported \(data.notes.count) notes to Obsidian."
        } catch {
            errorMessage = "Note export failed: \(error.localizedDescription)"
        }
    }

    // MARK: - Companion & deep links

    private var controlDirectory: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".control-app", isDirectory: true)
    }

    private var companionRequestURL: URL { controlDirectory.appendingPathComponent("companion-request.json") }
    private var purposeRequestURL: URL { controlDirectory.appendingPathComponent("purpose-session-request.json") }

    /// Handle `control://companion…`, `control://control?mode=…&task=…` and the
    /// pre-rename `control://focus…` links. Returns true when the URL was valid.
    @discardableResult
    func handleControlURL(_ raw: String) -> Bool {
        if let command = CompanionProtocol.parseCompanionURL(raw) {
            applyCompanion(command)
            return true
        }
        if let request = CompanionProtocol.parsePurposeURL(raw) {
            _ = startPurposeSession(request)
            return true
        }
        return false
    }

    /// Poll the request files Relay/Purpose use. Files are removed only after
    /// Control has applied the command, matching the React acknowledgement.
    private func checkCompanionFiles() {
        let fm = FileManager.default
        if let data = try? Data(contentsOf: companionRequestURL), !data.isEmpty {
            let fingerprint = "\(data.count)-\(data.hashValue)"
            if fingerprint != lastCompanionFingerprint {
                lastCompanionFingerprint = fingerprint
                if let command = CompanionProtocol.decodeCompanionRequest(data) {
                    applyCompanion(command)
                    try? fm.removeItem(at: companionRequestURL)
                    lastCompanionFingerprint = nil
                }
            }
        } else {
            lastCompanionFingerprint = nil
        }

        if let data = try? Data(contentsOf: purposeRequestURL), !data.isEmpty {
            let fingerprint = "\(data.count)-\(data.hashValue)"
            if fingerprint != lastPurposeFingerprint {
                lastPurposeFingerprint = fingerprint
                if let request = CompanionProtocol.decodePurposeRequest(data) {
                    if startPurposeSession(request) {
                        try? fm.removeItem(at: purposeRequestURL)
                        lastPurposeFingerprint = nil
                    }
                }
            }
        } else {
            lastPurposeFingerprint = nil
        }
    }

    private func applyCompanion(_ command: CompanionNoteCommand) {
        guard command.note.content != nil || command.note.id != nil else { return }
        if command.action == "note.delete", let id = command.note.id {
            data.notes.removeAll { $0.id == id }
            saveNow()
            return
        }
        guard let raw = command.note.content else { return }
        let content = String(raw.prefix(20_000))
        guard !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let stamp = Date()
        if let id = command.note.id, let index = data.notes.firstIndex(where: { $0.id == id }) {
            var note = data.notes[index]
            note.content = content
            note.updatedAt = stamp
            if let folder = command.note.folderId {
                note.folderId = folder.isEmpty ? nil : folder
            }
            data.notes[index] = note
        } else {
            var notes = data.notes
            notes.append(Note(id: command.note.id ?? ControlID.make("note-relay"),
                              content: content,
                              folderId: command.note.folderId?.isEmpty == true ? nil : command.note.folderId,
                              createdAt: stamp, updatedAt: stamp))
            data.notes = Array(notes.suffix(2000))
        }
        saveNow()
    }

    /// Purpose/URL session handoff. A manual session always wins, so the
    /// request stays queued until the app is idle again.
    @discardableResult
    private func startPurposeSession(_ request: PurposeSessionRequest) -> Bool {
        guard data.activeSession == nil else { return false }
        let wanted = request.modeId.trimmingCharacters(in: .whitespacesAndNewlines)
        let mode = data.mode(id: wanted)
            ?? data.modes.first { $0.name.lowercased() == wanted.lowercased() }
        guard let mode else {
            Notifications.send(title: "Purpose could not start a session",
                               body: "The selected Control Mode no longer exists.")
            return true
        }
        let title = request.purpose.trimmingCharacters(in: .whitespacesAndNewlines)
        WindowActions.showMainWindow()
        return startSession(mode: mode, taskIDs: [], taskTitle: title.isEmpty ? nil : title)
    }

    // MARK: - Google Calendar

    func connectGoogle() {
        guard !googleBusy else { return }
        guard let credentials = GoogleCalendarService.credentials(settings: data.settings.googleCalendar) else {
            errorMessage = "Add a Google OAuth client ID and secret first (or set CONTROL_GOOGLE_CLIENT_ID / CONTROL_GOOGLE_CLIENT_SECRET)."
            return
        }
        googleBusy = true
        googleMessage = "Waiting for Google authorization…"
        Task {
            do {
                let account = try await GoogleCalendarService.connect(credentials: credentials)
                await MainActor.run {
                    self.data.settings.googleCalendar.connected = true
                    self.data.settings.googleCalendar.userEmail = account
                    self.googleMessage = "Connected as \(account)"
                    self.googleNeedsReauth = false
                    self.googleBusy = false
                    self.saveNow()
                }
                self.syncGoogle(full: true)
                self.loadGoogleCalendars()
            } catch {
                await MainActor.run {
                    self.googleMessage = error.localizedDescription
                    self.googleBusy = false
                    self.errorMessage = "Google Calendar connection failed: \(error.localizedDescription)"
                }
            }
        }
    }

    func syncGoogle(full: Bool = false) {
        guard !googleBusy else { return }
        guard data.settings.googleCalendar.connected else {
            errorMessage = "Connect Google Calendar first."
            return
        }
        googleBusy = true
        googleMessage = "Syncing…"
        Task {
            do {
                let result = try await GoogleCalendarService.sync(data: self.data, full: full) { mutations in
                    await MainActor.run { self.applyGoogleMutations(mutations) }
                }
                await MainActor.run {
                    self.googleState = result.state
                    self.googleBusy = false
                    self.googleNeedsReauth = false
                    self.lastGoogleAutoSync = Date()
                    if result.run.success {
                        self.data.settings.googleCalendar.lastSyncedAt = Date()
                        self.googleMessage = Self.googleSummary(result)
                        self.toast = "Google Calendar sync complete."
                    } else {
                        let message = result.run.error ?? "Google Calendar sync failed."
                        self.googleMessage = message
                        self.errorMessage = message
                    }
                }
            } catch {
                await MainActor.run {
                    self.googleMessage = error.localizedDescription
                    self.googleBusy = false
                    self.googleNeedsReauth = error is GoogleAuthRequiredError
                    self.lastGoogleAutoSync = Date()
                    self.errorMessage = "Google sync failed: \(error.localizedDescription)"
                }
            }
        }
    }

    private static func googleSummary(_ result: GoogleSyncResult) -> String {
        var parts: [String] = []
        if result.run.imported > 0 { parts.append("imported \(result.run.imported)") }
        let pushed = result.run.created + result.run.updated
        if pushed > 0 { parts.append("pushed \(pushed)") }
        if result.run.deleted > 0 { parts.append("deleted \(result.run.deleted)") }
        if result.run.conflicts > 0 { parts.append("\(result.run.conflicts) conflict\(result.run.conflicts == 1 ? "" : "s")") }
        if result.run.resynced { parts.append("full re-sync") }
        let pending = result.state.ops.filter { $0.permanent != true }.count
        if pending > 0 { parts.append("\(pending) pending") }
        if parts.isEmpty { return "Everything is up to date." }
        return parts.joined(separator: " · ")
    }

    /// Folds changes pulled from Google into the planner and persists them
    /// synchronously. Mirrors React's `applyMutationsToData`: blocks are
    /// replaced in place, moved blocks leave their old day, and new blocks are
    /// appended in start-time order. The engine only advances its sync token
    /// after this returns success, so a crash can never skip events.
    func applyGoogleMutations(_ mutations: GoogleApplyMutations) -> GoogleApplyResult {
        guard !writesBlocked else {
            return GoogleApplyResult(success: false, error: "Control data is read-only right now.")
        }
        guard !mutations.upserts.isEmpty || !mutations.removals.isEmpty else {
            return GoogleApplyResult(success: true)
        }

        let removalIds = Set(mutations.removals.map(\.localId))
        var upsertById: [String: GoogleApplyUpsert] = [:]
        for upsert in mutations.upserts { upsertById[upsert.localId] = upsert }
        var consumed = Set<String>()
        var plans: [String: DayPlan] = [:]

        for (date, plan) in data.plans {
            var changed = false
            var kept: [ScheduleBlock] = []
            for block in plan.blocks {
                if removalIds.contains(block.id) {
                    changed = true
                    continue
                }
                if let upsert = upsertById[block.id] {
                    changed = true
                    let targetDate = upsert.date.isEmpty ? upsert.block.date : upsert.date
                    if targetDate == date {
                        var updated = upsert.block
                        updated.date = date
                        kept.append(updated)
                        consumed.insert(block.id)
                    }
                    continue
                }
                kept.append(block)
            }
            if changed {
                var updated = plan
                updated.blocks = kept
                updated.updatedAt = Date()
                plans[date] = updated
            } else {
                plans[date] = plan
            }
        }

        for upsert in mutations.upserts where !consumed.contains(upsert.localId) {
            let date = upsert.date.isEmpty ? upsert.block.date : upsert.date
            var plan = plans[date] ?? DayPlan(date: date)
            plan.blocks.removeAll { $0.id == upsert.localId }
            var block = upsert.block
            block.date = date
            plan.blocks.append(block)
            plan.blocks.sort { $0.startTime < $1.startTime }
            plan.updatedAt = Date()
            plans[date] = plan
        }

        let previous = data.plans
        data.plans = plans
        do {
            let bytes = try ControlJSON.encoder(pretty: true).encode(data)
            try SnapshotFiles.replace(bytes, at: path, backup: false)
            lastSave = Date()
            lastSavedAt = lastSave
            return GoogleApplyResult(success: true)
        } catch {
            data.plans = previous
            return GoogleApplyResult(success: false, error: error.localizedDescription)
        }
    }

    /// Debounced automatic sync after a planner edit, like React's 1.5 s
    /// local-save trigger. Skipped while disconnected or a run is active.
    private func scheduleGoogleSync(delay: TimeInterval) {
        guard data.settings.googleCalendar.connected,
              data.settings.googleCalendar.autoSync ?? true else { return }
        googleSyncWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor in
                guard let self, !self.googleBusy, self.data.settings.googleCalendar.connected else { return }
                self.syncGoogle()
            }
        }
        googleSyncWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    func loadGoogleCalendars() {
        guard data.settings.googleCalendar.connected else {
            googleCalendars = []
            return
        }
        Task {
            do {
                let calendars = try await GoogleCalendarService.calendars(settings: self.data.settings.googleCalendar)
                await MainActor.run {
                    self.googleCalendars = calendars
                    // Adopt the primary calendar when nothing was chosen yet.
                    if self.data.settings.googleCalendar.calendarId
                        .trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                       let primary = calendars.first(where: { $0.primary }) {
                        self.data.settings.googleCalendar.calendarId = primary.id
                    }
                }
            } catch {
                await MainActor.run { self.googleCalendars = [] }
            }
        }
    }

    func selectGoogleCalendar(_ id: String) {
        guard !id.isEmpty else { return }
        data.settings.googleCalendar.calendarId = id
        let name = googleCalendars.first { $0.id == id }?.summary ?? id
        googleMessage = "Target calendar: \(name)"
        saveNow()
        scheduleGoogleSync(delay: 0.5)
    }

    /// Disconnect, optionally deleting every event this Mac pushed to Google.
    /// Local planner data always stays.
    func disconnectGoogle(removeSyncedEvents: Bool) {
        guard !googleBusy else { return }
        googleBusy = true
        googleMessage = removeSyncedEvents ? "Removing synced events…" : "Disconnecting…"
        let settings = data.settings.googleCalendar
        Task {
            let outcome = await GoogleCalendarService.disconnect(
                settings: settings,
                removeSyncedEvents: removeSyncedEvents
            )
            await MainActor.run {
                self.data.settings.googleCalendar.connected = false
                self.data.settings.googleCalendar.userEmail = nil
                self.googleCalendars = []
                self.googleState = nil
                self.googleNeedsReauth = false
                self.googleBusy = false
                if let error = outcome.error {
                    self.googleMessage = error
                    self.errorMessage = "Google Calendar disconnect failed: \(error)"
                } else if removeSyncedEvents {
                    self.googleMessage = "Disconnected. Removed \(outcome.removedRemote) event\(outcome.removedRemote == 1 ? "" : "s") from Google Calendar."
                    self.toast = "Google Calendar disconnected."
                } else {
                    self.googleMessage = "Disconnected. Planner data kept; synced events stay in Google Calendar."
                    self.toast = "Google Calendar disconnected."
                }
                self.saveNow()
            }
        }
    }

    /// Sanitized snapshot (no tokens or secrets) for troubleshooting.
    func copyGoogleDiagnostics() {
        let text = GoogleDiagnostics.snapshot(
            settings: data.settings.googleCalendar,
            state: googleState
        )
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
        toast = "Diagnostics copied — paste them into chat."
    }

    // MARK: - Auto execution

    private func autoExecTick() {
        lastAutoTick = Date()
        // Five-minute background sync window, matching the Electron service.
        if data.settings.googleCalendar.connected,
           data.settings.googleCalendar.autoSync ?? true,
           !googleBusy,
           lastAutoTick.timeIntervalSince(lastGoogleAutoSync) >= 300 {
            syncGoogle()
        }
        // The planner is the source of truth: auto-execution is ON unless the
        // person explicitly turns it off, matching the React app.
        let config = data.settings.autoExecute ?? AutoExecuteConfig(enabled: true, notifyLeadMinutes: 5)
        guard config.enabled else { return }
        let lead = min(120, max(1, config.notifyLeadMinutes))
        let stamp = Date()
        let today = ControlJSON.localDayKey()
        let tomorrow = ControlJSON.localDayKey(Calendar.current.date(byAdding: .day, value: 1, to: stamp) ?? stamp)
        let blocks = self.blocks(on: today) + self.blocks(on: tomorrow)
        var notified = Set(UserDefaults.standard.stringArray(forKey: notifiedKey) ?? [])
        for block in blocks {
            guard block.allDay != true, let start = block.startDate, let end = block.endDate, end > start else { continue }
            let key = "\(block.id)|\(block.date)|\(block.startTime)"
            let notifyAt = start.addingTimeInterval(-Double(lead) * 60)
            if stamp >= notifyAt, stamp < start, !notified.contains(key) {
                let label = block.taskTitle?.isEmpty == false
                    ? block.taskTitle!
                    : (block.modeName.isEmpty ? block.kind.capitalized : block.modeName)
                Notifications.send(title: block.isReminder ? "Reminder" : "Coming up",
                                   body: "\(label) at \(block.startTime)")
                notified.insert(key)
            }
            if block.isReminder, stamp >= start, stamp < start.addingTimeInterval(60), !notified.contains("reminder-\(key)") {
                Notifications.send(title: "Reminder", body: block.taskTitle ?? "Planned reminder")
                notified.insert("reminder-\(key)")
            }
            // Events are calendar-only: never auto-start a timer for them.
            if block.isTask, data.activeSession == nil,
               block.status != "completed", block.timerEnabled != false, !block.modeId.isEmpty,
               stamp >= start, stamp < start.addingTimeInterval(600), stamp < end,
               data.mode(id: block.modeId) != nil {
                startBlock(block)
            }
            if let session = data.activeSession, session.sourceBlockId == block.id,
               session.sourceBlockDate == block.date, stamp >= end, session.isPaused == false {
                finishSession(cancelled: false, reason: "scheduled-end", force: true)
            }
        }
        let trimmed = notified.suffix(400)
        UserDefaults.standard.set(Array(trimmed), forKey: notifiedKey)
    }

    // MARK: - Import / export

    func exportBackup() {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.json]
        panel.nameFieldStringValue = "control-backup-\(ControlJSON.localDayKey()).json"
        panel.message = "Export a complete Control backup."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let bytes = try ControlJSON.encoder(pretty: true).encode(data)
            try bytes.write(to: url, options: .atomic)
            toast = "Backup exported."
        } catch {
            errorMessage = "Could not export backup: \(error.localizedDescription)"
        }
    }

    func importBackup() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".control-app")
        panel.message = "Choose a Control backup or a React Control data.json snapshot."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let bytes = try Data(contentsOf: url)
            let imported = try ControlJSON.decoder().decode(ControlData.self, from: bytes)
            guard confirm("Replace current data?", "This merges records by ID and keeps your existing entries. The current data file is backed up first.") else { return }
            saveNow(backup: true)
            let merged = SnapshotMerge.merge(imported, into: &data)
            normalize()
            toast = "Imported \(merged.addedTasks) tasks and \(merged.addedSessions) sessions."
            saveNow(backup: true)
        } catch {
            errorMessage = "Could not import that file: \(error.localizedDescription)"
        }
    }

    /// Export a React-readable `data.json`. The native store uses the same
    /// codable schema (ISO-8601 dates, epoch-ms activity samples), so the React
    /// app can open the result directly. The existing React file is backed up
    /// first and left untouched unless the person confirms.
    func exportReactData() {
        let directory = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".control-app", isDirectory: true)
        let target = directory.appendingPathComponent("data.json")
        guard confirm("Write React data file?",
                      "This replaces \(target.path) with the current native data so the React app can open it. The existing file is backed up first.") else { return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            if FileManager.default.fileExists(atPath: target.path) {
                let stamp = Int(Date().timeIntervalSince1970)
                let backup = directory.appendingPathComponent("data.react-backup-\(stamp).json")
                try? FileManager.default.copyItem(at: target, to: backup)
            }
            let bytes = try ControlJSON.encoder(pretty: false).encode(data)
            try bytes.write(to: target, options: .atomic)
            toast = "React data file written."
        } catch {
            errorMessage = "Could not write the React data file: \(error.localizedDescription)"
        }
    }

    func importReactSnapshot() {        guard data.activeSession == nil else {
            errorMessage = "End the active session before importing data."
            return
        }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".control-app")
        panel.message = "Merge a React Control data.json snapshot."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let snapshot = try ReactSnapshot(data: Data(contentsOf: url))
            let decoded = try snapshot.decode()
            saveNow(backup: true)
            let merged = SnapshotMerge.merge(decoded, into: &data)
            normalize()
            toast = "Imported \(merged.addedTasks) tasks, \(merged.addedSessions) sessions, \(merged.addedBlocks) planner blocks."
            saveNow(backup: true)
        } catch {
            errorMessage = "Snapshot import failed: \(error.localizedDescription)"
        }
    }

    func exportICS() {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.init(filenameExtension: "ics") ?? .data]
        panel.nameFieldStringValue = "control-calendar.ics"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        let blocks = data.plans.values.flatMap(\.blocks).sorted { ($0.date, $0.startTime) < ($1.date, $1.startTime) }
        do {
            try ICSService.export(blocks: blocks).write(to: url, atomically: true, encoding: .utf8)
            toast = "Exported \(blocks.count) planner entries."
        } catch {
            errorMessage = "Could not export calendar: \(error.localizedDescription)"
        }
    }

    func importICS() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.init(filenameExtension: "ics") ?? .data]
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let text = try String(contentsOf: url, encoding: .utf8)
            let events = ICSService.importEvents(text, modes: data.modes)
            for event in events { saveBlock(event) }
            toast = "Imported \(events.count) calendar events."
        } catch {
            errorMessage = "Could not import calendar: \(error.localizedDescription)"
        }
    }

    func resetData() {
        guard confirm("Reset all Control data?", "Tasks, modes, notes, history and settings will be replaced with a fresh workspace. A backup is written first.") else { return }
        saveNow(backup: true)
        data = ControlData()
        data.settings.setupCompleted = false
        normalize()
        saveNow(backup: true)
        selectedTab = .timer
        toast = "Control has been reset."
    }

    // MARK: - Settings helpers

    func setTheme(_ id: String) {
        data.settings.theme = id
    }

    func setLaunchAtLogin(_ enabled: Bool) {
        data.settings.launchAtLogin = enabled
        LaunchAtLogin.set(enabled)
    }

    func applyLaunchAtLogin() {
        LaunchAtLogin.set(data.settings.launchAtLogin)
    }

    var theme: Theme { Themes.theme(id: data.settings.theme) }

    // MARK: - Notifications & sound

    private func schedulePhaseNotification() {
        guard let session = data.activeSession, !session.isPaused else { return }
        Notifications.cancelPhase()
        let body = session.isWork ? "Your control block is complete." : "Break is over — time to focus."
        let title = session.isWork ? "Control block complete" : "Break complete"
        Notifications.schedulePhase(title: title, body: body, after: TimeInterval(session.remainingSeconds()))
    }

    private func playSound(complete: Bool) {
        guard data.settings.soundEnabled, !sessionAudioMuted else { return }
        NSSound(named: complete ? "Glass" : "Pop")?.play()
    }

    func confirm(_ title: String, _ message: String) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "Continue")
        alert.addButton(withTitle: "Cancel")
        alert.alertStyle = .warning
        return alert.runModal() == .alertFirstButtonReturn
    }

    func dismissToast(after delay: TimeInterval = 2.4) {
        let current = toast
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            if self?.toast == current { self?.toast = nil }
        }
    }
}

extension ActiveSessionState {
    func currentTaskTitle(in data: ControlData) -> String? {
        data.task(id: activeTaskId)?.title ?? taskIds.compactMap { data.task(id: $0)?.title }.first
    }
}
