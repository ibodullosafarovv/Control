import Foundation

// MARK: - Folders

public struct ModeFolder: Codable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var createdAt: Date
    public var color: String?
    public var icon: String?

    public init(id: String = ControlID.make("mode-folder"), name: String, createdAt: Date = Date(), color: String? = nil, icon: String? = nil) {
        self.id = id; self.name = name; self.createdAt = createdAt; self.color = color; self.icon = icon
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("mode-folder"))
        name = c.string(.name, "Folder")
        createdAt = c.value(.createdAt, Date())
        color = c.optional(.color)
        icon = c.optional(.icon)
    }
}

public struct NoteFolder: Codable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var modeId: String?
    public var createdAt: Date
    public var color: String?
    public var icon: String?

    public init(id: String = ControlID.make("note-folder"), name: String, modeId: String? = nil, createdAt: Date = Date(), color: String? = nil, icon: String? = nil) {
        self.id = id; self.name = name; self.modeId = modeId; self.createdAt = createdAt; self.color = color; self.icon = icon
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("note-folder"))
        name = c.string(.name, "Folder")
        modeId = c.optional(.modeId)
        createdAt = c.value(.createdAt, Date())
        color = c.optional(.color)
        icon = c.optional(.icon)
    }
}

// MARK: - Notes

public struct Note: Codable, Identifiable, Hashable {
    public var id: String
    public var content: String
    public var taskId: String?
    public var taskTitle: String?
    public var modeId: String?
    public var modeName: String?
    public var folderId: String?
    public var createdAt: Date
    public var updatedAt: Date

    public init(id: String = ControlID.make("note"), content: String, taskId: String? = nil, taskTitle: String? = nil,
                modeId: String? = nil, modeName: String? = nil, folderId: String? = nil,
                createdAt: Date = Date(), updatedAt: Date = Date()) {
        self.id = id; self.content = content; self.taskId = taskId; self.taskTitle = taskTitle
        self.modeId = modeId; self.modeName = modeName; self.folderId = folderId
        self.createdAt = createdAt; self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("note"))
        content = c.string(.content)
        taskId = c.optional(.taskId)
        taskTitle = c.optional(.taskTitle)
        modeId = c.optional(.modeId)
        modeName = c.optional(.modeName)
        folderId = c.optional(.folderId)
        createdAt = c.value(.createdAt, Date())
        updatedAt = c.value(.updatedAt, createdAt)
    }
}

// MARK: - Tasks

public struct TaskReviewState: Codable, Hashable {
    public var intervalDays: Int
    public var dueDay: String
    public var reps: Int

    public init(intervalDays: Int = 1, dueDay: String = ControlJSON.localDayKey(), reps: Int = 0) {
        self.intervalDays = intervalDays; self.dueDay = dueDay; self.reps = reps
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        intervalDays = c.value(.intervalDays, 1)
        dueDay = c.string(.dueDay, ControlJSON.localDayKey())
        reps = c.value(.reps, 0)
    }
}

public struct TaskItem: Codable, Identifiable, Hashable {
    public var id: String
    public var title: String
    public var completed: Bool
    public var order: Int
    public var modeId: String?
    public var sessionId: String?
    public var createdAt: Date
    public var completedAt: Date?
    public var cycles: Int?
    public var cyclesCompleted: Int?
    public var estimateMinutes: Int?
    public var workMinutes: Int?
    public var breakMinutes: Int?
    public var controlMinutes: Int?
    public var targetCount: Int?
    public var targetCountLabel: String?
    public var doneCount: Int?
    public var review: TaskReviewState?
    public var source: String?
    public var sourceId: String?

    public init(id: String = ControlID.make("task"), title: String, completed: Bool = false, order: Int = 0,
                modeId: String? = nil, sessionId: String? = nil, createdAt: Date = Date(),
                completedAt: Date? = nil, cycles: Int? = nil, cyclesCompleted: Int? = nil,
                estimateMinutes: Int? = nil, workMinutes: Int? = nil, breakMinutes: Int? = nil,
                controlMinutes: Int? = nil, targetCount: Int? = nil, targetCountLabel: String? = nil,
                doneCount: Int? = nil, review: TaskReviewState? = nil, source: String? = nil,
                sourceId: String? = nil) {
        self.id = id; self.title = title; self.completed = completed; self.order = order
        self.modeId = modeId; self.sessionId = sessionId; self.createdAt = createdAt
        self.completedAt = completedAt; self.cycles = cycles; self.cyclesCompleted = cyclesCompleted
        self.estimateMinutes = estimateMinutes; self.workMinutes = workMinutes; self.breakMinutes = breakMinutes
        self.controlMinutes = controlMinutes; self.targetCount = targetCount; self.targetCountLabel = targetCountLabel
        self.doneCount = doneCount; self.review = review; self.source = source; self.sourceId = sourceId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("task"))
        title = c.string(.title, "Untitled task")
        completed = c.value(.completed, false)
        order = c.value(.order, 0)
        modeId = c.optional(.modeId)
        sessionId = c.optional(.sessionId)
        createdAt = c.value(.createdAt, Date())
        completedAt = c.optional(.completedAt)
        cycles = c.optional(.cycles)
        cyclesCompleted = c.optional(.cyclesCompleted)
        estimateMinutes = c.optional(.estimateMinutes)
        workMinutes = c.optional(.workMinutes)
        breakMinutes = c.optional(.breakMinutes)
        controlMinutes = c.optional(.controlMinutes)
        targetCount = c.optional(.targetCount)
        targetCountLabel = c.optional(.targetCountLabel)
        doneCount = c.optional(.doneCount)
        review = c.optional(.review)
        source = c.optional(.source)
        sourceId = c.optional(.sourceId)
    }

    public var remainingCycles: Int { SessionRules.remainingTaskCycles(self) }
    public var totalCycles: Int { max(1, cycles ?? 1) }
    public var isReviewDue: Bool {
        guard let review else { return false }
        return review.dueDay <= ControlJSON.localDayKey()
    }
    public var targetProgress: String? {
        guard let targetCount, targetCount > 0 else { return nil }
        return "\(doneCount ?? 0)/\(targetCount) \(targetCountLabel ?? "items")"
    }
}

// MARK: - Modes

public struct StudyMode: Codable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var blocklist: [String]
    public var blockedApps: [String]
    public var allowlist: [String]
    public var allowedApps: [String]?
    public var websiteRestrictionMode: String
    public var appRestrictionMode: String
    public var blockingStrategy: String
    public var folderId: String?
    public var isDefault: Bool?
    public var order: Int
    public var createdAt: Date
    public var icon: String?
    public var color: String?

    // Legacy timing fallbacks.
    public var description: String?
    public var workDuration: Int?
    public var breakDuration: Int?
    public var cycles: Int?
    public var longBreakDuration: Int?
    public var longBreakInterval: Int?
    public var allowBreakWebsites: Bool?
    public var countTowardStats: Bool?
    public var isChillMode: Bool?

    public init(id: String = ControlID.make("mode"), name: String, blocklist: [String] = [], blockedApps: [String] = [],
                allowlist: [String] = [], allowedApps: [String]? = nil,
                websiteRestrictionMode: String = "blocklist", appRestrictionMode: String = "blocklist",
                blockingStrategy: String = "dynamic_hosts", folderId: String? = nil, isDefault: Bool? = nil,
                order: Int = 0, createdAt: Date = Date(), icon: String? = nil, color: String? = nil,
                description: String? = nil, workDuration: Int? = nil, breakDuration: Int? = nil,
                cycles: Int? = nil, longBreakDuration: Int? = nil, longBreakInterval: Int? = nil,
                allowBreakWebsites: Bool? = nil, countTowardStats: Bool? = nil, isChillMode: Bool? = nil) {
        self.id = id; self.name = name; self.blocklist = blocklist; self.blockedApps = blockedApps
        self.allowlist = allowlist; self.allowedApps = allowedApps
        self.websiteRestrictionMode = websiteRestrictionMode; self.appRestrictionMode = appRestrictionMode
        self.blockingStrategy = blockingStrategy; self.folderId = folderId; self.isDefault = isDefault
        self.order = order; self.createdAt = createdAt; self.icon = icon; self.color = color
        self.description = description; self.workDuration = workDuration; self.breakDuration = breakDuration
        self.cycles = cycles; self.longBreakDuration = longBreakDuration; self.longBreakInterval = longBreakInterval
        self.allowBreakWebsites = allowBreakWebsites; self.countTowardStats = countTowardStats; self.isChillMode = isChillMode
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("mode"))
        name = c.string(.name, "Focus")
        blocklist = c.value(.blocklist, [])
        blockedApps = c.value(.blockedApps, [])
        allowlist = c.value(.allowlist, [])
        allowedApps = c.optional(.allowedApps)
        websiteRestrictionMode = c.string(.websiteRestrictionMode, "blocklist")
        appRestrictionMode = c.string(.appRestrictionMode, "blocklist")
        blockingStrategy = c.string(.blockingStrategy, "dynamic_hosts")
        folderId = c.optional(.folderId)
        isDefault = c.optional(.isDefault)
        order = c.value(.order, 0)
        createdAt = c.value(.createdAt, Date())
        icon = c.optional(.icon)
        color = c.optional(.color)
        description = c.optional(.description)
        workDuration = c.optional(.workDuration)
        breakDuration = c.optional(.breakDuration)
        cycles = c.optional(.cycles)
        longBreakDuration = c.optional(.longBreakDuration)
        longBreakInterval = c.optional(.longBreakInterval)
        allowBreakWebsites = c.optional(.allowBreakWebsites)
        countTowardStats = c.optional(.countTowardStats)
        isChillMode = c.optional(.isChillMode)
    }

    public var allowedAppsList: [String] { allowedApps ?? [] }
    public var isChill: Bool { isChillMode == true || blockingStrategy == "none" && blocklist.isEmpty && blockedApps.isEmpty }
}

// MARK: - Activity

public struct ActivitySample: Codable, Hashable {
    public var t: Double
    public var app: String
    public init(t: Double, app: String) { self.t = t; self.app = app }
}

public struct DistractionEvent: Codable, Hashable {
    public var t: Double
    public var kind: String
    public var name: String
    public var modeId: String?
    public var modeName: String?
    public init(t: Double, kind: String, name: String, modeId: String? = nil, modeName: String? = nil) {
        self.t = t; self.kind = kind; self.name = name; self.modeId = modeId; self.modeName = modeName
    }
}

// MARK: - Sessions

public struct ControlSession: Codable, Identifiable, Hashable {
    public var id: String
    public var modeId: String
    public var modeName: String
    public var modeIcon: String
    public var isChillMode: Bool
    public var startTime: Date
    public var endTime: Date
    public var plannedWorkMinutes: Int
    public var actualWorkMinutes: Int
    public var plannedCycles: Int
    public var completedCycles: Int
    public var status: String
    public var notes: String?
    public var countTowardStats: Bool
    public var tasksTotal: Int?
    public var tasksCompleted: Int?
    public var taskTitles: [String]?
    public var completedTaskTitles: [String]?
    public var taskIds: [String]?
    public var wallMinutes: Int?
    public var pauseMinutes: Int?
    public var skippedPhases: Int?
    public var finishedEarly: Bool?
    public var skipReason: String?

    public init(id: String = ControlID.make("session"), modeId: String, modeName: String, modeIcon: String = "shield",
                isChillMode: Bool = false, startTime: Date, endTime: Date = Date(), plannedWorkMinutes: Int,
                actualWorkMinutes: Int, plannedCycles: Int, completedCycles: Int, status: String = "completed",
                notes: String? = nil, countTowardStats: Bool = true, tasksTotal: Int? = nil,
                tasksCompleted: Int? = nil, taskTitles: [String]? = nil, completedTaskTitles: [String]? = nil,
                taskIds: [String]? = nil, wallMinutes: Int? = nil, pauseMinutes: Int? = nil,
                skippedPhases: Int? = nil, finishedEarly: Bool? = nil, skipReason: String? = nil) {
        self.id = id; self.modeId = modeId; self.modeName = modeName; self.modeIcon = modeIcon
        self.isChillMode = isChillMode; self.startTime = startTime; self.endTime = endTime
        self.plannedWorkMinutes = plannedWorkMinutes; self.actualWorkMinutes = actualWorkMinutes
        self.plannedCycles = plannedCycles; self.completedCycles = completedCycles; self.status = status
        self.notes = notes; self.countTowardStats = countTowardStats; self.tasksTotal = tasksTotal
        self.tasksCompleted = tasksCompleted; self.taskTitles = taskTitles
        self.completedTaskTitles = completedTaskTitles; self.taskIds = taskIds
        self.wallMinutes = wallMinutes; self.pauseMinutes = pauseMinutes; self.skippedPhases = skippedPhases
        self.finishedEarly = finishedEarly; self.skipReason = skipReason
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("session"))
        modeId = c.string(.modeId, "")
        modeName = c.string(.modeName, "Session")
        modeIcon = c.string(.modeIcon, "shield")
        isChillMode = c.value(.isChillMode, false)
        startTime = c.value(.startTime, Date())
        endTime = c.value(.endTime, startTime)
        plannedWorkMinutes = c.value(.plannedWorkMinutes, 0)
        actualWorkMinutes = c.value(.actualWorkMinutes, 0)
        plannedCycles = c.value(.plannedCycles, 1)
        completedCycles = c.value(.completedCycles, 0)
        status = c.string(.status, "completed")
        notes = c.optional(.notes)
        countTowardStats = c.value(.countTowardStats, true)
        tasksTotal = c.optional(.tasksTotal)
        tasksCompleted = c.optional(.tasksCompleted)
        taskTitles = c.optional(.taskTitles)
        completedTaskTitles = c.optional(.completedTaskTitles)
        taskIds = c.optional(.taskIds)
        wallMinutes = c.optional(.wallMinutes)
        pauseMinutes = c.optional(.pauseMinutes)
        skippedPhases = c.optional(.skippedPhases)
        finishedEarly = c.optional(.finishedEarly)
        skipReason = c.optional(.skipReason)
    }

    public var isCompleted: Bool { status == "completed" }
}

// MARK: - Planner

public struct PlanGoal: Codable, Hashable {
    public var modeId: String
    public var targetMinutes: Int
    public init(modeId: String, targetMinutes: Int) { self.modeId = modeId; self.targetMinutes = targetMinutes }
}

public struct TimeWindow: Codable, Hashable {
    public var start: String
    public var end: String
    public init(start: String, end: String) { self.start = start; self.end = end }
}

public struct ScheduleBlock: Codable, Identifiable, Hashable {
    public var id: String
    public var date: String
    public var startTime: String
    public var endTime: String
    public var kind: String
    public var modeId: String
    public var modeName: String
    public var modeIcon: String
    public var modeColor: String
    public var workDuration: Int
    public var breakDuration: Int
    public var cycles: Int
    public var status: String
    public var googleCalendarEventId: String?
    public var googleCalendarSyncedAt: String?
    public var allDay: Bool?
    public var location: String?
    public var description: String?
    public var source: String?
    public var googleCalendarId: String?
    public var googleEventETag: String?
    public var googleRecurringEventId: String?
    public var googleStart: String?
    public var googleEnd: String?
    public var googleStatus: String?
    public var googleRaw: String?
    public var recurrence: [String]?
    public var originTemplate: String?
    public var originTemplateAppliedAt: String?
    public var timerEnabled: Bool?
    public var controlMode: Bool?
    public var taskId: String?
    public var taskTitle: String?
    public var cycleIndex: Int?
    public var cyclesTotal: Int?
    public var importWarning: String?
    public var createdAt: String?
    public var updatedAt: String?

    public init(id: String = ControlID.make("block"), date: String, startTime: String, endTime: String,
                kind: String = "task", modeId: String = "", modeName: String = "", modeIcon: String = "shield",
                modeColor: String = "#38bdf8", workDuration: Int = 25, breakDuration: Int = 5,
                cycles: Int = 1, status: String = "proposed", taskId: String? = nil, taskTitle: String? = nil) {
        self.id = id; self.date = date; self.startTime = startTime; self.endTime = endTime
        self.kind = kind; self.modeId = modeId; self.modeName = modeName; self.modeIcon = modeIcon
        self.modeColor = modeColor; self.workDuration = workDuration; self.breakDuration = breakDuration
        self.cycles = cycles; self.status = status; self.taskId = taskId; self.taskTitle = taskTitle
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("block"))
        date = c.string(.date, ControlJSON.localDayKey())
        startTime = c.string(.startTime, "09:00")
        endTime = c.string(.endTime, "10:00")
        kind = c.string(.kind, "task")
        modeId = c.string(.modeId, "")
        modeName = c.string(.modeName, "")
        modeIcon = c.string(.modeIcon, "shield")
        modeColor = c.string(.modeColor, "#38bdf8")
        workDuration = c.value(.workDuration, 25)
        breakDuration = c.value(.breakDuration, 5)
        cycles = c.value(.cycles, 1)
        status = c.string(.status, "proposed")
        googleCalendarEventId = c.optional(.googleCalendarEventId)
        googleCalendarSyncedAt = c.optional(.googleCalendarSyncedAt)
        allDay = c.optional(.allDay)
        location = c.optional(.location)
        description = c.optional(.description)
        source = c.optional(.source)
        googleCalendarId = c.optional(.googleCalendarId)
        googleEventETag = c.optional(.googleEventETag)
        googleRecurringEventId = c.optional(.googleRecurringEventId)
        googleStart = c.optional(.googleStart)
        googleEnd = c.optional(.googleEnd)
        googleStatus = c.optional(.googleStatus)
        googleRaw = c.optional(.googleRaw)
        recurrence = c.optional(.recurrence)
        originTemplate = c.optional(.originTemplate)
        originTemplateAppliedAt = c.optional(.originTemplateAppliedAt)
        timerEnabled = c.optional(.timerEnabled)
        controlMode = c.optional(.controlMode)
        taskId = c.optional(.taskId)
        taskTitle = c.optional(.taskTitle)
        cycleIndex = c.optional(.cycleIndex)
        cyclesTotal = c.optional(.cyclesTotal)
        importWarning = c.optional(.importWarning)
        createdAt = c.optional(.createdAt)
        updatedAt = c.optional(.updatedAt)
    }

    public var isTask: Bool { kind == "task" || kind.isEmpty }
    public var isEvent: Bool { kind == "event" }
    public var isReminder: Bool { kind == "reminder" }
    public var startDate: Date? { ControlJSON.parseLocal(day: date, time: startTime) }
    public var endDate: Date? { ControlJSON.parseLocal(day: date, time: endTime) }
    public var wallMinutes: Int {
        guard let s = startDate, let e = endDate else { return workDuration * max(1, cycles) }
        return max(0, Int(e.timeIntervalSince(s) / 60))
    }
}

public struct DayPlan: Codable, Hashable {
    public var date: String
    public var goals: [PlanGoal]
    public var timeWindows: [TimeWindow]
    public var blocks: [ScheduleBlock]
    public var isApproved: Bool
    public var updatedAt: Date

    public init(date: String, goals: [PlanGoal] = [], timeWindows: [TimeWindow] = [],
                blocks: [ScheduleBlock] = [], isApproved: Bool = false, updatedAt: Date = Date()) {
        self.date = date; self.goals = goals; self.timeWindows = timeWindows; self.blocks = blocks
        self.isApproved = isApproved; self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        date = c.string(.date, ControlJSON.localDayKey())
        goals = c.value(.goals, [])
        timeWindows = c.value(.timeWindows, [])
        blocks = c.value(.blocks, [])
        isApproved = c.value(.isApproved, false)
        updatedAt = c.value(.updatedAt, Date())
    }
}

// MARK: - Settings

public struct GoogleCalendarConfig: Codable, Hashable {
    public var connected: Bool
    public var calendarId: String
    public var clientId: String?
    public var clientSecret: String?
    public var userEmail: String?
    public var autoColorEvents: Bool
    public var defaultReminderMinutes: Int
    public var lastSyncedAt: Date?
    public var autoSync: Bool?

    public init(connected: Bool = false, calendarId: String = "primary", clientId: String? = nil,
                clientSecret: String? = nil, userEmail: String? = nil, autoColorEvents: Bool = true,
                defaultReminderMinutes: Int = 10, lastSyncedAt: Date? = nil, autoSync: Bool = true) {
        self.connected = connected; self.calendarId = calendarId; self.clientId = clientId
        self.clientSecret = clientSecret; self.userEmail = userEmail; self.autoColorEvents = autoColorEvents
        self.defaultReminderMinutes = defaultReminderMinutes; self.lastSyncedAt = lastSyncedAt; self.autoSync = autoSync
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        connected = c.value(.connected, false)
        calendarId = c.string(.calendarId, "primary")
        clientId = c.optional(.clientId)
        clientSecret = c.optional(.clientSecret)
        userEmail = c.optional(.userEmail)
        autoColorEvents = c.value(.autoColorEvents, true)
        defaultReminderMinutes = c.value(.defaultReminderMinutes, 10)
        lastSyncedAt = c.optional(.lastSyncedAt)
        autoSync = c.optional(.autoSync)
    }
}

public struct ObsidianConfig: Codable, Hashable {
    public var enabled: Bool
    public var vaultPath: String
    public var folderName: String
    public var syncFormat: String
    public var autoSync: Bool
    public var includeCompleted: Bool
    public var lastSyncedAt: Date?

    public init(enabled: Bool = false, vaultPath: String = "", folderName: String = "Tasks",
                syncFormat: String = "both", autoSync: Bool = true, includeCompleted: Bool = true,
                lastSyncedAt: Date? = nil) {
        self.enabled = enabled; self.vaultPath = vaultPath; self.folderName = folderName
        self.syncFormat = syncFormat; self.autoSync = autoSync; self.includeCompleted = includeCompleted
        self.lastSyncedAt = lastSyncedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = c.value(.enabled, false)
        vaultPath = c.string(.vaultPath)
        folderName = c.string(.folderName, "Tasks")
        syncFormat = c.string(.syncFormat, "both")
        autoSync = c.value(.autoSync, true)
        includeCompleted = c.value(.includeCompleted, true)
        lastSyncedAt = c.optional(.lastSyncedAt)
    }
}

public struct AutoExecuteConfig: Codable, Hashable {
    public var enabled: Bool
    public var notifyLeadMinutes: Int
    public init(enabled: Bool = true, notifyLeadMinutes: Int = 5) {
        self.enabled = enabled; self.notifyLeadMinutes = notifyLeadMinutes
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = c.value(.enabled, true)
        notifyLeadMinutes = c.value(.notifyLeadMinutes, 5)
    }
}

public struct ActivityTrackingConfig: Codable, Hashable {
    public var enabled: Bool
    public init(enabled: Bool = true) { self.enabled = enabled }
}

public struct TodayPriority: Codable, Hashable {
    public var date: String
    public var taskId: String
    public init(date: String, taskId: String) { self.date = date; self.taskId = taskId }
}

public struct UserSettings: Codable, Hashable {
    public var todayPriority: TodayPriority?
    public var userName: String
    public var setupCompleted: Bool
    public var theme: String
    public var soundEnabled: Bool
    public var soundVolume: Double
    public var launchAtLogin: Bool
    public var autoStartBreaks: Bool
    public var autoStartWork: Bool
    public var defaultModeId: String
    public var quickFocusMinutes: Int?
    public var quickFocusBlocking: Bool?
    public var blockingEnabled: Bool
    public var blockingStrategy: String
    public var dailyGoalMinutes: Int
    public var activityTracking: ActivityTrackingConfig?
    public var googleCalendar: GoogleCalendarConfig
    public var obsidian: ObsidianConfig?
    public var minimalModeOnControl: Bool
    public var reducedMotion: Bool
    public var dyslexicFont: Bool
    public var autoExecute: AutoExecuteConfig?

    public init(todayPriority: TodayPriority? = nil, userName: String = "", setupCompleted: Bool = false,
                theme: String = "dark", soundEnabled: Bool = true, soundVolume: Double = 0.7,
                launchAtLogin: Bool = true, autoStartBreaks: Bool = true, autoStartWork: Bool = false,
                defaultModeId: String = "mode-deep-work", blockingEnabled: Bool = true,
                quickFocusMinutes: Int? = nil, quickFocusBlocking: Bool? = nil,
                blockingStrategy: String = "dynamic_hosts", dailyGoalMinutes: Int = 120,
                activityTracking: ActivityTrackingConfig? = nil, googleCalendar: GoogleCalendarConfig = GoogleCalendarConfig(),
                obsidian: ObsidianConfig? = nil, minimalModeOnControl: Bool = true,
                reducedMotion: Bool = false, dyslexicFont: Bool = false, autoExecute: AutoExecuteConfig? = nil) {
        self.todayPriority = todayPriority; self.userName = userName; self.setupCompleted = setupCompleted
        self.theme = Self.canonicalTheme(theme); self.soundEnabled = soundEnabled; self.soundVolume = soundVolume
        self.launchAtLogin = launchAtLogin; self.autoStartBreaks = autoStartBreaks; self.autoStartWork = autoStartWork
        self.defaultModeId = defaultModeId; self.blockingEnabled = blockingEnabled
        self.quickFocusMinutes = quickFocusMinutes; self.quickFocusBlocking = quickFocusBlocking
        self.blockingStrategy = blockingStrategy; self.dailyGoalMinutes = dailyGoalMinutes
        self.activityTracking = activityTracking; self.googleCalendar = googleCalendar; self.obsidian = obsidian
        self.minimalModeOnControl = minimalModeOnControl; self.reducedMotion = reducedMotion
        self.dyslexicFont = dyslexicFont; self.autoExecute = autoExecute
    }

    private static func canonicalTheme(_ value: String) -> String {
        switch value {
        case "light", "moder", "soft_paper", "lavender", "matcha", "paper": return "light"
        default: return "dark"
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        todayPriority = c.optional(.todayPriority)
        userName = c.string(.userName)
        setupCompleted = c.value(.setupCompleted, false)
        theme = Self.canonicalTheme(c.string(.theme))
        soundEnabled = c.value(.soundEnabled, true)
        soundVolume = c.value(.soundVolume, 0.7)
        launchAtLogin = c.value(.launchAtLogin, true)
        autoStartBreaks = c.value(.autoStartBreaks, true)
        autoStartWork = c.value(.autoStartWork, false)
        defaultModeId = c.string(.defaultModeId, "mode-deep-work")
        quickFocusMinutes = c.optional(.quickFocusMinutes)
        quickFocusBlocking = c.optional(.quickFocusBlocking)
        blockingEnabled = c.value(.blockingEnabled, true)
        blockingStrategy = c.string(.blockingStrategy, "dynamic_hosts")
        dailyGoalMinutes = c.value(.dailyGoalMinutes, 120)
        activityTracking = c.optional(.activityTracking)
        googleCalendar = c.value(.googleCalendar, GoogleCalendarConfig())
        obsidian = c.optional(.obsidian)
        minimalModeOnControl = c.value(.minimalModeOnControl, true)
        reducedMotion = c.value(.reducedMotion, false)
        dyslexicFont = c.value(.dyslexicFont, false)
        autoExecute = c.optional(.autoExecute)
    }
}

// MARK: - Active session

public struct ActiveSessionState: Codable, Identifiable, Hashable {
    public var id: String
    public var modeId: String
    public var modeName: String
    public var modeIcon: String
    public var modeColor: String
    public var isChillMode: Bool
    public var workDurationMins: Int
    public var breakDurationMins: Int
    public var totalCycles: Int
    public var currentCycle: Int
    public var phase: String
    public var phaseStartTime: Double
    public var phaseDurationSeconds: Int
    public var accumulatedWorkSeconds: Int
    public var completedCyclesCount: Int
    public var isPaused: Bool
    public var pauseStartedAt: Double?
    public var totalPauseSecondsThisPhase: Int
    public var totalPauseSecondsAllPhases: Int
    public var transitioning: Bool?
    public var taskIds: [String]
    public var activeTaskId: String?
    public var completedTaskIds: [String]
    public var blocklist: [String]
    public var blockedApps: [String]
    public var allowlist: [String]?
    public var allowedApps: [String]?
    public var websiteRestrictionMode: String?
    public var appRestrictionMode: String?
    public var blockingStrategy: String
    public var blockingOverride: Bool?
    public var countTowardStats: Bool
    public var allowBreakWebsites: Bool?
    public var startedAt: Date
    public var longBreakDurationMins: Int?
    public var longBreakInterval: Int?
    public var taskDwellSeconds: [String: Int]?
    public var taskCycleOffsets: [String: Int]?
    public var sourceBlockId: String?
    public var sourceBlockDate: String?
    public var skippedPhases: Int?

    public init(id: String = ControlID.make("session"), modeId: String, modeName: String, modeIcon: String = "shield",
                modeColor: String = "#38bdf8", isChillMode: Bool = false, workDurationMins: Int = 25,
                breakDurationMins: Int = 5, totalCycles: Int = 1, currentCycle: Int = 1, phase: String = "work",
                phaseStartTime: Double = Date().timeIntervalSince1970 * 1000, phaseDurationSeconds: Int = 1500,
                accumulatedWorkSeconds: Int = 0, completedCyclesCount: Int = 0, isPaused: Bool = false,
                pauseStartedAt: Double? = nil, totalPauseSecondsThisPhase: Int = 0,
                totalPauseSecondsAllPhases: Int = 0, taskIds: [String] = [], activeTaskId: String? = nil,
                completedTaskIds: [String] = [], blocklist: [String] = [], blockedApps: [String] = [],
                allowlist: [String]? = nil, allowedApps: [String]? = nil,
                websiteRestrictionMode: String? = "blocklist", appRestrictionMode: String? = "blocklist",
                blockingStrategy: String = "dynamic_hosts", blockingOverride: Bool? = nil,
                countTowardStats: Bool = true, allowBreakWebsites: Bool? = true, startedAt: Date = Date(),
                longBreakDurationMins: Int? = 0, longBreakInterval: Int? = 0,
                taskDwellSeconds: [String: Int]? = [:], taskCycleOffsets: [String: Int]? = [:],
                sourceBlockId: String? = nil, sourceBlockDate: String? = nil, skippedPhases: Int? = 0) {
        self.id = id; self.modeId = modeId; self.modeName = modeName; self.modeIcon = modeIcon
        self.modeColor = modeColor; self.isChillMode = isChillMode; self.workDurationMins = workDurationMins
        self.breakDurationMins = breakDurationMins; self.totalCycles = totalCycles
        self.currentCycle = currentCycle; self.phase = phase; self.phaseStartTime = phaseStartTime
        self.phaseDurationSeconds = phaseDurationSeconds; self.accumulatedWorkSeconds = accumulatedWorkSeconds
        self.completedCyclesCount = completedCyclesCount; self.isPaused = isPaused
        self.pauseStartedAt = pauseStartedAt; self.totalPauseSecondsThisPhase = totalPauseSecondsThisPhase
        self.totalPauseSecondsAllPhases = totalPauseSecondsAllPhases; self.taskIds = taskIds
        self.activeTaskId = activeTaskId; self.completedTaskIds = completedTaskIds
        self.blocklist = blocklist; self.blockedApps = blockedApps; self.allowlist = allowlist
        self.allowedApps = allowedApps; self.websiteRestrictionMode = websiteRestrictionMode
        self.appRestrictionMode = appRestrictionMode; self.blockingStrategy = blockingStrategy
        self.blockingOverride = blockingOverride; self.countTowardStats = countTowardStats
        self.allowBreakWebsites = allowBreakWebsites; self.startedAt = startedAt
        self.longBreakDurationMins = longBreakDurationMins; self.longBreakInterval = longBreakInterval
        self.taskDwellSeconds = taskDwellSeconds; self.taskCycleOffsets = taskCycleOffsets
        self.sourceBlockId = sourceBlockId; self.sourceBlockDate = sourceBlockDate; self.skippedPhases = skippedPhases
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.string(.id, ControlID.make("session"))
        modeId = c.string(.modeId, "")
        modeName = c.string(.modeName, "Focus")
        modeIcon = c.string(.modeIcon, "shield")
        modeColor = c.string(.modeColor, "#38bdf8")
        isChillMode = c.value(.isChillMode, false)
        workDurationMins = c.value(.workDurationMins, 25)
        breakDurationMins = c.value(.breakDurationMins, 5)
        totalCycles = c.value(.totalCycles, 1)
        currentCycle = c.value(.currentCycle, 1)
        phase = c.string(.phase, "work")
        phaseStartTime = c.value(.phaseStartTime, Date().timeIntervalSince1970 * 1000)
        phaseDurationSeconds = c.value(.phaseDurationSeconds, workDurationMins * 60)
        accumulatedWorkSeconds = c.value(.accumulatedWorkSeconds, 0)
        completedCyclesCount = c.value(.completedCyclesCount, 0)
        isPaused = c.value(.isPaused, false)
        pauseStartedAt = c.optional(.pauseStartedAt)
        totalPauseSecondsThisPhase = c.value(.totalPauseSecondsThisPhase, 0)
        totalPauseSecondsAllPhases = c.value(.totalPauseSecondsAllPhases, 0)
        transitioning = c.optional(.transitioning)
        taskIds = c.value(.taskIds, [])
        activeTaskId = c.optional(.activeTaskId)
        completedTaskIds = c.value(.completedTaskIds, [])
        blocklist = c.value(.blocklist, [])
        blockedApps = c.value(.blockedApps, [])
        allowlist = c.optional(.allowlist)
        allowedApps = c.optional(.allowedApps)
        websiteRestrictionMode = c.optional(.websiteRestrictionMode)
        appRestrictionMode = c.optional(.appRestrictionMode)
        blockingStrategy = c.string(.blockingStrategy, "dynamic_hosts")
        blockingOverride = c.optional(.blockingOverride)
        countTowardStats = c.value(.countTowardStats, true)
        allowBreakWebsites = c.optional(.allowBreakWebsites)
        startedAt = c.value(.startedAt, Date())
        longBreakDurationMins = c.optional(.longBreakDurationMins)
        longBreakInterval = c.optional(.longBreakInterval)
        taskDwellSeconds = c.optional(.taskDwellSeconds)
        taskCycleOffsets = c.optional(.taskCycleOffsets)
        sourceBlockId = c.optional(.sourceBlockId)
        sourceBlockDate = c.optional(.sourceBlockDate)
        skippedPhases = c.optional(.skippedPhases)
    }

    public var isWork: Bool { phase == "work" }
    public var isBreak: Bool { phase == "short_break" || phase == "long_break" }
    public var isChill: Bool { phase == "chill" }
    public var isCompleted: Bool { phase == "completed" }

    public func elapsedSeconds(at now: Date = Date()) -> Int {
        let end = isPaused ? (pauseStartedAt ?? now.timeIntervalSince1970 * 1000) : now.timeIntervalSince1970 * 1000
        let raw = Int((end - phaseStartTime) / 1000) - totalPauseSecondsThisPhase
        return max(0, min(phaseDurationSeconds, raw))
    }

    public func remainingSeconds(at now: Date = Date()) -> Int {
        max(0, phaseDurationSeconds - elapsedSeconds(at: now))
    }

    public func remainingWholeMinutes(at now: Date = Date()) -> Int {
        max(0, Int(ceil(Double(remainingSeconds(at: now)) / 60)))
    }

    public var canLeave: Bool { isChillMode || phase != "work" }
}

// MARK: - Root

public struct ControlData: Codable {
    public var modes: [StudyMode]
    public var modeFolders: [ModeFolder]
    public var activitySamples: [ActivitySample]
    public var distractions: [DistractionEvent]
    public var notes: [Note]
    public var noteFolders: [NoteFolder]
    public var sessions: [ControlSession]
    public var tasks: [TaskItem]
    public var activeSession: ActiveSessionState?
    public var settings: UserSettings
    public var plans: [String: DayPlan]

    public init(modes: [StudyMode] = DefaultData.modes, modeFolders: [ModeFolder] = [],
                activitySamples: [ActivitySample] = [], distractions: [DistractionEvent] = [],
                notes: [Note] = [], noteFolders: [NoteFolder] = [],
                sessions: [ControlSession] = [], tasks: [TaskItem] = DefaultData.tasks,
                activeSession: ActiveSessionState? = nil, settings: UserSettings = UserSettings(),
                plans: [String: DayPlan] = [:]) {
        self.modes = modes; self.modeFolders = modeFolders; self.activitySamples = activitySamples
        self.distractions = distractions; self.notes = notes; self.noteFolders = noteFolders
        self.sessions = sessions; self.tasks = tasks; self.activeSession = activeSession
        self.settings = settings; self.plans = plans
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        modes = c.value(.modes, DefaultData.modes)
        if modes.isEmpty { modes = DefaultData.modes }
        modeFolders = c.value(.modeFolders, [])
        activitySamples = c.value(.activitySamples, [])
        distractions = c.value(.distractions, [])
        notes = c.value(.notes, [])
        noteFolders = c.value(.noteFolders, [])
        sessions = c.value(.sessions, [])
        tasks = c.value(.tasks, DefaultData.tasks)
        activeSession = c.optional(.activeSession)
        settings = c.value(.settings, UserSettings())
        plans = c.value(.plans, [:])
    }

    public func mode(id: String?) -> StudyMode? {
        guard let id else { return nil }
        return modes.first { $0.id == id }
    }

    public var defaultMode: StudyMode {
        mode(id: settings.defaultModeId) ?? modes.first ?? DefaultData.modes[0]
    }

    public func task(id: String?) -> TaskItem? {
        guard let id else { return nil }
        return tasks.first { $0.id == id }
    }

    public func plan(for day: String) -> DayPlan {
        plans[day] ?? DayPlan(date: day)
    }

    public mutating func updatePlan(_ day: String, _ update: (inout DayPlan) -> Void) {
        var plan = plans[day] ?? DayPlan(date: day)
        update(&plan)
        plan.updatedAt = Date()
        plans[day] = plan
    }
}

public enum DefaultData {
    public static let blocklist = [
        "youtube.com", "twitter.com", "x.com", "reddit.com", "instagram.com", "tiktok.com",
        "twitch.tv", "netflix.com", "facebook.com", "news.ycombinator.com", "discord.com"
    ]
    public static let blockedApps = ["Discord", "Slack", "Telegram", "WhatsApp", "Spotify", "Steam"]

    public static var modes: [StudyMode] {
        [
            StudyMode(id: "mode-deep-work", name: "Deep Work", blocklist: blocklist, blockedApps: blockedApps,
                      blockingStrategy: "dynamic_hosts", isDefault: true, order: 0, icon: "brain", color: "#38bdf8"),
            StudyMode(id: "mode-study", name: "Study", blocklist: blocklist, blockedApps: blockedApps,
                      blockingStrategy: "dynamic_hosts", isDefault: false, order: 1, icon: "book", color: "#10b981"),
            StudyMode(id: "mode-chess", name: "Chess", blocklist: blocklist, blockedApps: blockedApps,
                      blockingStrategy: "dynamic_hosts", isDefault: false, order: 2, icon: "trophy", color: "#f59e0b"),
            StudyMode(id: "mode-chill", name: "Chill / Free Time", blocklist: [], blockedApps: [],
                      blockingStrategy: "none", isDefault: false, order: 3, icon: "coffee", color: "#f43f5e",
                      isChillMode: true)
        ]
    }

    public static var tasks: [TaskItem] {
        [
            TaskItem(id: "task-1", title: "Complete SAT Reading Module", order: 0),
            TaskItem(id: "task-2", title: "Review mistake analysis & notes", order: 1),
            TaskItem(id: "task-3", title: "Vocabulary & formula review", order: 2)
        ]
    }

    public static var settings: UserSettings {
        UserSettings(userName: "", setupCompleted: false, theme: "dark", soundEnabled: true,
                     soundVolume: 0.7, launchAtLogin: true, autoStartBreaks: true, autoStartWork: false,
                     defaultModeId: "mode-deep-work", blockingEnabled: true,
                     blockingStrategy: "dynamic_hosts", dailyGoalMinutes: 120,
                     googleCalendar: GoogleCalendarConfig(),
                     obsidian: ObsidianConfig(), minimalModeOnControl: true,
                     reducedMotion: false, dyslexicFont: false,
                     autoExecute: AutoExecuteConfig(enabled: true, notifyLeadMinutes: 5))
    }
}
