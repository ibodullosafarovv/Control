import Foundation

// MARK: - Google Calendar event resources

/// One side of a Google date/time pair. `date` is used for all-day events,
/// `dateTime` (RFC 3339) for timed events.
public struct GoogleEventDateTime: Codable, Hashable {
    public var date: String?
    public var dateTime: String?
    public var timeZone: String?

    public init(date: String? = nil, dateTime: String? = nil, timeZone: String? = nil) {
        self.date = date
        self.dateTime = dateTime
        self.timeZone = timeZone
    }
}

public struct GoogleExtendedProperties: Codable, Hashable {
    public var `private`: [String: String]?
    public var shared: [String: String]?

    public init(private properties: [String: String]? = nil, shared: [String: String]? = nil) {
        self.private = properties
        self.shared = shared
    }
}

/// Loose shape of a Google Calendar API event resource (only known fields
/// typed). Unknown fields are ignored; the raw payload is preserved verbatim
/// on the imported block for lossless round trips.
public struct GoogleEventResource: Codable, Hashable {
    public var id: String
    public var status: String?
    public var etag: String?
    public var htmlLink: String?
    public var summary: String?
    public var description: String?
    public var location: String?
    public var created: String?
    public var updated: String?
    public var start: GoogleEventDateTime?
    public var end: GoogleEventDateTime?
    public var recurrence: [String]?
    public var recurringEventId: String?
    public var originalStartTime: GoogleEventDateTime?
    public var extendedProperties: GoogleExtendedProperties?
    /// Original JSON object, serialized by the API adapter (best effort).
    public var rawJSON: String?

    public init(id: String, status: String? = nil, etag: String? = nil,
                summary: String? = nil, description: String? = nil, location: String? = nil,
                created: String? = nil, updated: String? = nil,
                start: GoogleEventDateTime? = nil, end: GoogleEventDateTime? = nil,
                recurrence: [String]? = nil, recurringEventId: String? = nil,
                originalStartTime: GoogleEventDateTime? = nil,
                extendedProperties: GoogleExtendedProperties? = nil,
                rawJSON: String? = nil) {
        self.id = id
        self.status = status
        self.etag = etag
        self.summary = summary
        self.description = description
        self.location = location
        self.created = created
        self.updated = updated
        self.start = start
        self.end = end
        self.recurrence = recurrence
        self.recurringEventId = recurringEventId
        self.originalStartTime = originalStartTime
        self.extendedProperties = extendedProperties
        self.rawJSON = rawJSON
    }

    private enum CodingKeys: String, CodingKey {
        case id, status, etag, htmlLink, summary, description, location, created, updated
        case start, end, recurrence, recurringEventId, originalStartTime, extendedProperties
    }

    public var privateProperties: [String: String] { extendedProperties?.private ?? [:] }
}

/// Body sent for inserts and patches. Absent fields are not mirrored.
public struct GoogleEventBody: Codable, Hashable {
    public var summary: String?
    public var description: String?
    public var location: String?
    public var start: GoogleEventDateTime?
    public var end: GoogleEventDateTime?
    public var recurrence: [String]?
    public var extendedProperties: GoogleExtendedProperties?

    public init(summary: String? = nil, description: String? = nil, location: String? = nil,
                start: GoogleEventDateTime? = nil, end: GoogleEventDateTime? = nil,
                recurrence: [String]? = nil,
                extendedProperties: GoogleExtendedProperties? = nil) {
        self.summary = summary
        self.description = description
        self.location = location
        self.start = start
        self.end = end
        self.recurrence = recurrence
        self.extendedProperties = extendedProperties
    }
}

public struct GoogleEventsPage {
    public var items: [GoogleEventResource]
    public var nextPageToken: String?
    public var nextSyncToken: String?

    public init(items: [GoogleEventResource], nextPageToken: String? = nil, nextSyncToken: String? = nil) {
        self.items = items
        self.nextPageToken = nextPageToken
        self.nextSyncToken = nextSyncToken
    }
}

public struct GoogleListEventsParams {
    public var syncToken: String?
    public var pageToken: String?
    public var timeMin: String?
    public var singleEvents: Bool?
    public var showDeleted: Bool?
    public var maxResults: Int?

    public init(syncToken: String? = nil, pageToken: String? = nil, timeMin: String? = nil,
                singleEvents: Bool? = nil, showDeleted: Bool? = nil, maxResults: Int? = nil) {
        self.syncToken = syncToken
        self.pageToken = pageToken
        self.timeMin = timeMin
        self.singleEvents = singleEvents
        self.showDeleted = showDeleted
        self.maxResults = maxResults
    }
}

public struct GoogleDefaultMode {
    public var id: String
    public var name: String
    public var icon: String
    public var color: String

    public init(id: String, name: String, icon: String, color: String) {
        self.id = id
        self.name = name
        self.icon = icon
        self.color = color
    }
}

// MARK: - Errors and ports

public struct GoogleApiError: Error, LocalizedError {
    public enum Kind: String {
        case transient
        case rateLimit = "rate_limit"
        case auth
        case notFound = "not_found"
        case gone
        case conflict
        case permanent
    }

    public let message: String
    public let status: Int
    public let kind: Kind
    public let retryAfterMs: Int?
    public let detail: String?

    public init(_ message: String, status: Int, kind: Kind,
                retryAfterMs: Int? = nil, detail: String? = nil) {
        self.message = message
        self.status = status
        self.kind = kind
        self.retryAfterMs = retryAfterMs
        self.detail = detail
    }

    public var errorDescription: String? { message }

    public var isTransient: Bool { kind == .transient || kind == .rateLimit }
    public var isAuth: Bool { kind == .auth }
    public var isConflict: Bool { kind == .conflict || status == 412 }
    public var isNotFound: Bool { kind == .notFound || status == 404 }
    public var isGone: Bool { kind == .gone || status == 410 }
    public var isSyncTokenGone: Bool { status == 410 }
}

public struct GoogleFatalSyncError: Error, LocalizedError {
    public let message: String
    public let code: String
    public init(_ message: String, code: String) {
        self.message = message
        self.code = code
    }
    public var errorDescription: String? { message }
}

public protocol GoogleSyncStateStore: AnyObject {
    func load() -> SyncState
    func save(_ state: SyncState)
}

public struct GoogleApplyUpsert {
    public var localId: String
    public var date: String
    public var block: ScheduleBlock

    public init(localId: String, date: String, block: ScheduleBlock) {
        self.localId = localId
        self.date = date
        self.block = block
    }
}

public struct GoogleApplyRemoval {
    public var localId: String
    public var date: String

    public init(localId: String, date: String) {
        self.localId = localId
        self.date = date
    }
}

public struct GoogleApplyMutations {
    public var upserts: [GoogleApplyUpsert]
    public var removals: [GoogleApplyRemoval]

    public init(upserts: [GoogleApplyUpsert] = [], removals: [GoogleApplyRemoval] = []) {
        self.upserts = upserts
        self.removals = removals
    }
}

public struct GoogleApplyResult {
    public var success: Bool
    public var error: String?

    public init(success: Bool, error: String? = nil) {
        self.success = success
        self.error = error
    }
}

public protocol GoogleLocalDataPort: AnyObject {
    /// Current day plans (source of truth for local events).
    func getPlans() -> [String: DayPlan]
    /// Fold remote changes into the planner and persist them. Must only report
    /// success after the changes are durably saved, so a sync token is never
    /// advanced before its changes are durable.
    func apply(_ mutations: GoogleApplyMutations) async -> GoogleApplyResult
}

public protocol GoogleCalendarApiPort: AnyObject {
    /// One page of events. Query semantics mirror the REST API.
    func listEvents(calendarId: String, params: GoogleListEventsParams) async throws -> GoogleEventsPage
    func getEvent(calendarId: String, eventId: String) async throws -> GoogleEventResource
    /// Find a non-cancelled event carrying private property `controlBlockId`.
    func findEventByControlBlockId(calendarId: String, blockId: String) async throws -> GoogleEventResource?
    func insertEvent(calendarId: String, body: GoogleEventBody) async throws -> GoogleEventResource
    func patchEvent(calendarId: String, eventId: String, body: GoogleEventBody,
                    ifMatch: String?) async throws -> GoogleEventResource
    func deleteEvent(calendarId: String, eventId: String) async throws
}

public protocol GoogleSyncLogger: AnyObject {
    func info(_ message: String)
    func warn(_ message: String)
    func error(_ message: String)
}

/// Convenience no-op logger (tests, previews).
public final class GoogleSilentLogger: GoogleSyncLogger {
    public init() {}
    public func info(_ message: String) {}
    public func warn(_ message: String) {}
    public func error(_ message: String) {}
}

/// All I/O the engine needs. Nothing in `ControlCore` touches the network,
/// OAuth, Electron, or the file system directly.
public struct GoogleSyncPorts {
    public var stateStore: GoogleSyncStateStore
    public var localData: GoogleLocalDataPort
    public var api: GoogleCalendarApiPort
    public var logger: GoogleSyncLogger
    /// Epoch milliseconds.
    public var now: () -> Double
    public var sleep: (Double) async -> Void
    /// IANA time zone name of the machine running Control.
    public var timeZone: String
    /// Default mode used to render imported events in the planner.
    public var getDefaultMode: () -> GoogleDefaultMode?
    /// Called whenever persisted counters/errors change so the UI can refresh.
    public var onStateSaved: ((SyncState) -> Void)?

    public init(stateStore: GoogleSyncStateStore, localData: GoogleLocalDataPort,
                api: GoogleCalendarApiPort, logger: GoogleSyncLogger = GoogleSilentLogger(),
                now: @escaping () -> Double = { Date().timeIntervalSince1970 * 1000 },
                sleep: @escaping (Double) async -> Void = { ms in
                    try? await Task.sleep(nanoseconds: UInt64(max(0, ms) * 1_000_000))
                },
                timeZone: String = TimeZone.current.identifier,
                getDefaultMode: @escaping () -> GoogleDefaultMode? = { nil },
                onStateSaved: ((SyncState) -> Void)? = nil) {
        self.stateStore = stateStore
        self.localData = localData
        self.api = api
        self.logger = logger
        self.now = now
        self.sleep = sleep
        self.timeZone = timeZone
        self.getDefaultMode = getDefaultMode
        self.onStateSaved = onStateSaved
    }
}

// MARK: - Durable sync state

public enum SyncOpKind: String, Codable {
    case create
    case update
    case delete
}

/// Durable local-id ↔ Google-event link.
public struct EventMapping: Codable, Hashable {
    public var localId: String
    public var googleEventId: String
    public var calendarId: String
    /// Last ETag observed for the remote event — conflict detection on push.
    public var etag: String?
    /// Hash of the managed fields last known to match both sides (nil = unknown).
    public var contentHash: String?
    public var lastPushedAt: String?
    public var lastPulledAt: String?

    public init(localId: String, googleEventId: String, calendarId: String,
                etag: String? = nil, contentHash: String? = nil,
                lastPushedAt: String? = nil, lastPulledAt: String? = nil) {
        self.localId = localId
        self.googleEventId = googleEventId
        self.calendarId = calendarId
        self.etag = etag
        self.contentHash = contentHash
        self.lastPushedAt = lastPushedAt
        self.lastPulledAt = lastPulledAt
    }
}

/// A persisted pending operation. At most one op exists per local id (later
/// intents replace earlier ones), which keeps the queue coalesced and makes
/// retries naturally idempotent.
public struct SyncOp: Codable, Hashable, Identifiable {
    public var id: String
    public var kind: SyncOpKind
    public var localId: String
    /// Remote id for update/delete when known at enqueue time.
    public var googleEventId: String?
    public var calendarId: String?
    public var attempts: Int
    /// Epoch ms before which this op must not be retried.
    public var nextAttemptAt: Double
    /// Hash of the block content this op was created for.
    public var hash: String?
    public var lastError: String?
    public var lastErrorCode: String?
    /// Permanent failures are surfaced but not retried.
    public var permanent: Bool?
    /// A create may have been sent without the response being recorded.
    public var uncertain: Bool?
    public var createdAt: String
    public var updatedAt: String

    public init(id: String, kind: SyncOpKind, localId: String,
                googleEventId: String? = nil, calendarId: String? = nil,
                attempts: Int = 0, nextAttemptAt: Double = 0, hash: String? = nil,
                lastError: String? = nil, lastErrorCode: String? = nil,
                permanent: Bool? = nil, uncertain: Bool? = nil,
                createdAt: String, updatedAt: String) {
        self.id = id
        self.kind = kind
        self.localId = localId
        self.googleEventId = googleEventId
        self.calendarId = calendarId
        self.attempts = attempts
        self.nextAttemptAt = nextAttemptAt
        self.hash = hash
        self.lastError = lastError
        self.lastErrorCode = lastErrorCode
        self.permanent = permanent
        self.uncertain = uncertain
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct CalendarSyncCursor: Codable, Hashable {
    public var syncToken: String?
    public var lastFullSyncAt: String?
    public var lastIncrementalAt: String?
    /// RFC 3339 lower bound used for the last full import.
    public var timeMin: String?

    public init(syncToken: String? = nil, lastFullSyncAt: String? = nil,
                lastIncrementalAt: String? = nil, timeMin: String? = nil) {
        self.syncToken = syncToken
        self.lastFullSyncAt = lastFullSyncAt
        self.lastIncrementalAt = lastIncrementalAt
        self.timeMin = timeMin
    }
}

public struct SyncTombstones: Codable, Hashable {
    /// localId → ISO timestamp.
    public var local: [String: String]
    /// googleEventId → ISO timestamp.
    public var google: [String: String]

    public init(local: [String: String] = [:], google: [String: String] = [:]) {
        self.local = local
        self.google = google
    }
}

public struct SyncCounters: Codable, Hashable {
    public var imported: Int
    public var pushed: Int
    public var conflicts: Int

    public init(imported: Int = 0, pushed: Int = 0, conflicts: Int = 0) {
        self.imported = imported
        self.pushed = pushed
        self.conflicts = conflicts
    }
}

/// Persisted sync state: mappings, per-calendar cursors, the pending
/// operation queue and tombstones. Everything needed to resume after a
/// crash/restart.
public struct SyncState: Codable {
    public static let version = 1

    public var version: Int
    public var connectedAt: String?
    public var targetCalendarId: String
    /// Per-calendar incremental cursors.
    public var cursors: [String: CalendarSyncCursor]
    public var mappings: [String: EventMapping]
    public var googleToLocal: [String: String]
    public var ops: [SyncOp]
    /// Deleted ids kept briefly so a racing pull cannot resurrect them.
    public var tombstones: SyncTombstones
    public var counters: SyncCounters
    public var userEmail: String?
    public var lastSyncedAt: String?
    public var lastFullSyncAt: String?
    public var lastError: String?
    public var lastErrorCode: String?

    public init(version: Int = SyncState.version, connectedAt: String? = nil,
                targetCalendarId: String = "primary",
                cursors: [String: CalendarSyncCursor] = [:],
                mappings: [String: EventMapping] = [:],
                googleToLocal: [String: String] = [:],
                ops: [SyncOp] = [],
                tombstones: SyncTombstones = SyncTombstones(),
                counters: SyncCounters = SyncCounters(),
                userEmail: String? = nil, lastSyncedAt: String? = nil,
                lastFullSyncAt: String? = nil, lastError: String? = nil,
                lastErrorCode: String? = nil) {
        self.version = version
        self.connectedAt = connectedAt
        self.targetCalendarId = targetCalendarId
        self.cursors = cursors
        self.mappings = mappings
        self.googleToLocal = googleToLocal
        self.ops = ops
        self.tombstones = tombstones
        self.counters = counters
        self.userEmail = userEmail
        self.lastSyncedAt = lastSyncedAt
        self.lastFullSyncAt = lastFullSyncAt
        self.lastError = lastError
        self.lastErrorCode = lastErrorCode
    }

    public static func empty() -> SyncState { SyncState() }

    private enum CodingKeys: String, CodingKey {
        case version, connectedAt, targetCalendarId, cursors, mappings, googleToLocal
        case ops, tombstones, counters, userEmail, lastSyncedAt, lastFullSyncAt
        case lastError, lastErrorCode
    }

    /// Tolerant decode: unknown/older files are read best-effort and never
    /// discard recoverable data.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init()
        version = SyncState.version
        connectedAt = try? c.decodeIfPresent(String.self, forKey: .connectedAt)
        if let target = try? c.decodeIfPresent(String.self, forKey: .targetCalendarId),
           !target.isEmpty {
            targetCalendarId = target
        }
        if let values = try? c.decodeIfPresent([String: CalendarSyncCursor].self, forKey: .cursors) {
            cursors = values
        }
        if let values = try? c.decodeIfPresent([String: String].self, forKey: .googleToLocal) {
            googleToLocal = values
        }
        if let values = try? c.decodeIfPresent([String: EventMapping].self, forKey: .mappings) {
            for (key, mapping) in values {
                mappings[key] = mapping
                googleToLocal[mapping.googleEventId] = key
            }
        }
        if let values = try? c.decodeIfPresent([SyncOp].self, forKey: .ops) {
            ops = values
        }
        if let values = try? c.decodeIfPresent(SyncTombstones.self, forKey: .tombstones) {
            tombstones = values
        }
        if let values = try? c.decodeIfPresent(SyncCounters.self, forKey: .counters) {
            counters = values
        }
        userEmail = try? c.decodeIfPresent(String.self, forKey: .userEmail)
        lastSyncedAt = try? c.decodeIfPresent(String.self, forKey: .lastSyncedAt)
        lastFullSyncAt = try? c.decodeIfPresent(String.self, forKey: .lastFullSyncAt)
        lastError = try? c.decodeIfPresent(String.self, forKey: .lastError)
        lastErrorCode = try? c.decodeIfPresent(String.self, forKey: .lastErrorCode)
    }
}

/// Prune tombstones older than `maxAgeMs` so the state file cannot grow forever.
public func pruneTombstones(_ state: inout SyncState, nowMs: Double,
                            maxAgeMs: Double = 7 * 24 * 3600 * 1000) {
    for key in Array(state.tombstones.local.keys) {
        guard let at = state.tombstones.local[key],
              let ms = GoogleSyncTime.parseISO(at)?.timeIntervalSince1970,
              nowMs - ms * 1000 <= maxAgeMs else {
            state.tombstones.local.removeValue(forKey: key)
            continue
        }
    }
    for key in Array(state.tombstones.google.keys) {
        guard let at = state.tombstones.google[key],
              let ms = GoogleSyncTime.parseISO(at)?.timeIntervalSince1970,
              nowMs - ms * 1000 <= maxAgeMs else {
            state.tombstones.google.removeValue(forKey: key)
            continue
        }
    }
}

/// Result of one `syncOnce()` run — drives UI feedback and tests.
public struct SyncRunResult {
    public var success: Bool
    public var created: Int
    public var updated: Int
    public var deleted: Int
    public var imported: Int
    public var conflicts: Int
    public var error: String?
    public var errorCode: String?
    /// True when a sync token was invalidated (a full re-sync was performed).
    public var resynced: Bool

    public init(success: Bool = true, created: Int = 0, updated: Int = 0,
                deleted: Int = 0, imported: Int = 0, conflicts: Int = 0,
                error: String? = nil, errorCode: String? = nil, resynced: Bool = false) {
        self.success = success
        self.created = created
        self.updated = updated
        self.deleted = deleted
        self.imported = imported
        self.conflicts = conflicts
        self.error = error
        self.errorCode = errorCode
        self.resynced = resynced
    }
}

// MARK: - Time and title helpers

public enum GoogleSyncTime {
    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let isoPlain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()
    private static let localDate: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    private static let localTime: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = .current
        f.dateFormat = "HH:mm"
        return f
    }()

    public static func iso(_ date: Date) -> String {
        isoFractional.string(from: date)
    }

    public static func iso(ms: Double) -> String {
        iso(Date(timeIntervalSince1970: ms / 1000))
    }

    public static func parseISO(_ text: String) -> Date? {
        if let date = isoFractional.date(from: text) { return date }
        if let date = isoPlain.date(from: text) { return date }
        return ControlJSON.parseDate(text)
    }

    public static func fmtLocalDate(_ date: Date) -> String { localDate.string(from: date) }
    public static func fmtLocalTime(_ date: Date) -> String { localTime.string(from: date) }

    public static func todayLocal(_ nowMs: Double) -> String {
        fmtLocalDate(Date(timeIntervalSince1970: nowMs / 1000))
    }

    public static func localDateTime(_ dateStr: String, _ timeStr: String) -> Date {
        ControlJSON.parseLocal(day: dateStr, time: timeStr) ?? Date()
    }

    /// Add days to a `YYYY-MM-DD` key, anchored at noon so DST never shifts it.
    public static func addDays(_ dateStr: String, _ days: Int) -> String {
        guard let base = ControlJSON.parseDay(dateStr) else { return dateStr }
        let calendar = Calendar.current
        let noon = calendar.date(bySettingHour: 12, minute: 0, second: 0, of: base) ?? base
        guard let next = calendar.date(byAdding: .day, value: days, to: noon) else { return dateStr }
        return fmtLocalDate(next)
    }
}

/// Clean display title (never show the disambiguating date suffix).
public func stripControlDateSuffix(_ title: String) -> String {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let pattern = #"\s(\d{2})\.(\d{2})\.(\d{4})$"#
    guard let regex = try? NSRegularExpression(pattern: pattern),
          let match = regex.firstMatch(in: trimmed, range: NSRange(trimmed.startIndex..., in: trimmed)),
          match.numberOfRanges == 4,
          let ddRange = Range(match.range(at: 1), in: trimmed),
          let mmRange = Range(match.range(at: 2), in: trimmed),
          let yyyyRange = Range(match.range(at: 3), in: trimmed),
          let dd = Int(trimmed[ddRange]), let mm = Int(trimmed[mmRange]),
          let yyyy = Int(trimmed[yyyyRange]) else {
        return trimmed
    }
    guard yyyy >= 1900, yyyy <= 2100, (1...12).contains(mm), (1...31).contains(dd) else {
        return trimmed
    }
    var components = DateComponents()
    components.year = yyyy
    components.month = mm
    components.day = dd
    let calendar = Calendar(identifier: .gregorian)
    guard let resolved = calendar.date(from: components),
          calendar.component(.year, from: resolved) == yyyy,
          calendar.component(.month, from: resolved) == mm,
          calendar.component(.day, from: resolved) == dd else { return trimmed }
    let clean = String(trimmed[trimmed.startIndex..<ddRange.lowerBound])
        .trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? trimmed : clean
}

// MARK: - Mapping: Control ↔ Google

public enum GoogleMapping {
    public static let privatePropertyKeys = [
        "controlSync", "controlBlockId", "controlModeId", "controlCycles",
        "controlWork", "controlBreak"
    ]

    /// The Swift display title. React stores this in `modeName`; Swift keeps a
    /// separate mode label and task title, so the mirrored title is the task
    /// title when present, else the mode label.
    public static func displayTitle(_ block: ScheduleBlock) -> String {
        if let task = block.taskTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !task.isEmpty {
            return task
        }
        return block.modeName
    }

    public struct ManagedFields: Equatable {
        public var title: String
        public var date: String
        public var startTime: String
        public var endTime: String
        public var allDay: Bool
        public var description: String
        public var location: String
    }

    public static func managedFields(_ block: ScheduleBlock) -> ManagedFields {
        ManagedFields(
            title: displayTitle(block),
            date: block.date,
            startTime: block.startTime,
            endTime: block.endTime,
            allDay: block.allDay == true,
            description: block.description ?? "",
            location: block.location ?? ""
        )
    }

    /// Stable hash over the fields Control mirrors to Google (v2: includes
    /// timer fields). Mirrors the React djb2/base36 implementation exactly.
    public static func contentHash(_ block: ScheduleBlock) -> String {
        let fields = managedFields(block)
        let input = [
            "v2",
            fields.title,
            fields.date,
            fields.startTime,
            fields.endTime,
            fields.allDay ? "1" : "0",
            fields.description,
            fields.location,
            block.modeId,
            String(block.cycles),
            String(block.workDuration),
            String(block.breakDuration),
        ].joined(separator: "\u{0001}")
        var hash: UInt32 = 5381
        for unit in input.utf16 {
            hash = (hash &* 33) &+ UInt32(unit)
        }
        return "w\(String(hash, radix: 36))-\(String(input.utf16.count, radix: 36))"
    }

    /// Push eligibility: every planner event may sync, but historical entries
    /// only upload when edited after connecting. Recent (past 45 days) and
    /// future entries sync automatically.
    public static func isEligibleForPush(_ block: ScheduleBlock, today: String,
                                         connectedAt: String?) -> Bool {
        if let id = block.googleCalendarEventId, !id.isEmpty { return true }
        let floor = GoogleSyncTime.addDays(today, -45)
        if block.date >= floor { return true }
        if let updated = block.updatedAt, let connected = connectedAt, updated > connected {
            return true
        }
        return false
    }

    /// Control → Google event body.
    public static func blockToGoogleBody(_ block: ScheduleBlock, timeZone: String,
                                         mode: GoogleDefaultMode? = nil) -> GoogleEventBody {
        let allDay = block.allDay == true
        var start: GoogleEventDateTime
        var end: GoogleEventDateTime

        if allDay {
            let exclusiveEnd: String
            if let googleEnd = block.googleEnd, googleEnd > block.date {
                exclusiveEnd = googleEnd
            } else {
                exclusiveEnd = GoogleSyncTime.addDays(block.date, 1)
            }
            start = GoogleEventDateTime(date: block.date)
            end = GoogleEventDateTime(date: exclusiveEnd)
        } else {
            let startDate = GoogleSyncTime.localDateTime(block.date, block.startTime)
            var endDate: Date
            if let googleEnd = block.googleEnd, let parsed = GoogleSyncTime.parseISO(googleEnd),
               parsed > startDate {
                endDate = parsed
            } else {
                endDate = GoogleSyncTime.localDateTime(block.date, block.endTime)
            }
            if endDate <= startDate {
                endDate = startDate.addingTimeInterval(60 * 60)
            }
            start = GoogleEventDateTime(dateTime: GoogleSyncTime.iso(startDate), timeZone: timeZone)
            end = GoogleEventDateTime(dateTime: GoogleSyncTime.iso(endDate), timeZone: timeZone)
        }

        let title = displayTitle(block)
        let summary = stripControlDateSuffix(title)
        var body = GoogleEventBody(summary: summary, start: start, end: end)
        if let description = block.description, !description.isEmpty { body.description = description }
        if let location = block.location, !location.isEmpty { body.location = location }

        var properties: [String: String] = ["controlSync": "1", "controlBlockId": block.id]
        if let mode {
            properties["controlModeId"] = mode.id
            properties["controlCycles"] = String(block.cycles)
            properties["controlWork"] = String(block.workDuration)
            properties["controlBreak"] = String(block.breakDuration)
        }
        // Anchor for the full local title so pulls restore it losslessly.
        if !title.isEmpty, summary != title {
            properties["controlTitle"] = title
        }
        body.extendedProperties = GoogleExtendedProperties(private: properties)
        return body
    }

    public static func managedPatchBody(_ block: ScheduleBlock, timeZone: String,
                                        mode: GoogleDefaultMode? = nil) -> GoogleEventBody {
        blockToGoogleBody(block, timeZone: timeZone, mode: mode)
    }

    public static func controlBlockId(of event: GoogleEventResource) -> String? {
        guard let id = event.privateProperties["controlBlockId"],
              !id.isEmpty, id.count <= 200,
              !id.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else {
            return nil
        }
        return id
    }

    /// Full local title stashed at push time, restored only when the remote
    /// summary still matches its clean form.
    public static func controlTitle(of event: GoogleEventResource) -> String? {
        guard let title = event.privateProperties["controlTitle"], !title.isEmpty else { return nil }
        let summary = event.summary ?? ""
        guard stripControlDateSuffix(title) == summary else { return nil }
        return title
    }

    public static func isControlOwned(_ event: GoogleEventResource) -> Bool {
        controlBlockId(of: event) != nil
    }

    public static func isAllDay(_ event: GoogleEventResource) -> Bool {
        event.start?.date != nil
    }

    public static func isRecurringInstance(_ event: GoogleEventResource) -> Bool {
        event.recurringEventId != nil
    }

    public struct ImportOptions {
        public var defaultMode: GoogleDefaultMode?
        public var existing: ScheduleBlock?
        public var nowMs: Double

        public init(defaultMode: GoogleDefaultMode? = nil, existing: ScheduleBlock? = nil,
                    nowMs: Double = Date().timeIntervalSince1970 * 1000) {
            self.defaultMode = defaultMode
            self.existing = existing
            self.nowMs = nowMs
        }
    }

    public struct ImportResult {
        public var block: ScheduleBlock
        public var warnings: [String]
    }

    /// Google → Control block. When merging into an existing block,
    /// planner-specific fields (mode choice, cycles, durations, status,
    /// timestamps) are retained — only mirrored fields are refreshed.
    public static func googleEventToBlock(_ event: GoogleEventResource,
                                          options: ImportOptions) -> ImportResult {
        let existing = options.existing
        let properties = event.privateProperties
        let allDay = isAllDay(event)

        var date = ""
        var startTime = "00:00"
        var endTime = "23:59"
        var googleEnd: String?
        var googleStartRaw: String?
        var warnings: [String] = []
        if allDay { warnings.append("All-day event imported as 00:00–23:59 — edit to your control time.") }

        if allDay {
            date = event.start?.date ?? GoogleSyncTime.fmtLocalDate(Date())
            startTime = "00:00"
            endTime = "23:59"
            if let end = event.end?.date { googleEnd = end }
            googleStartRaw = event.start?.date
        } else {
            let startDate = event.start?.dateTime.flatMap(GoogleSyncTime.parseISO)
            let endDate = event.end?.dateTime.flatMap(GoogleSyncTime.parseISO)
            let safeStart = startDate ?? Date()
            date = GoogleSyncTime.fmtLocalDate(safeStart)
            startTime = GoogleSyncTime.fmtLocalTime(safeStart)
            if let endDate {
                let sameDay = GoogleSyncTime.fmtLocalDate(endDate) == date
                endTime = sameDay ? GoogleSyncTime.fmtLocalTime(endDate) : "23:59"
                if !sameDay {
                    googleEnd = GoogleSyncTime.iso(endDate)
                    warnings.append("Overnight event — showing rest of today; true end preserved.")
                } else if endDate <= safeStart {
                    endTime = GoogleSyncTime.fmtLocalTime(safeStart.addingTimeInterval(60 * 60))
                    warnings.append("End was at/before start — extended by 1h. Check times.")
                }
            } else {
                endTime = GoogleSyncTime.fmtLocalTime(safeStart.addingTimeInterval(60 * 60))
                warnings.append("Missing end time — defaulted to 1h. Check times.")
            }
            googleStartRaw = event.start?.dateTime
        }

        let fallbackModeName = existing?.modeName.isEmpty == false ? existing!.modeName : options.defaultMode?.name
        let title = controlTitle(of: event)
            ?? event.summary
            ?? fallbackModeName
            ?? "Imported event"
        let modeId = properties["controlModeId"]
            ?? existing?.modeId
            ?? options.defaultMode?.id
            ?? ""

        func positiveInt(_ raw: String?, _ fallback: Int) -> Int {
            guard let raw, let value = Int(raw), value > 0 else { return fallback }
            return value
        }

        let cycles = properties["controlCycles"] != nil
            ? positiveInt(properties["controlCycles"], 1)
            : existing?.cycles ?? 1
        var workDuration = properties["controlWork"] != nil
            ? positiveInt(properties["controlWork"], 60)
            : existing?.workDuration ?? 60
        var breakDuration = properties["controlBreak"] != nil
            ? positiveInt(properties["controlBreak"], 10)
            : existing?.breakDuration ?? 10
        if properties["controlWork"] == nil && properties["controlBreak"] == nil
            && existing == nil && !allDay {
            // Fresh timed imports default to the honest single: work = event
            // length, no break (a 30-min meeting must not play as 60+10).
            if let wall = wallMinutes(startTime, endTime) {
                workDuration = wall
                breakDuration = 0
            }
        }

        let id = existing?.id ?? controlBlockId(of: event) ?? "gcal-\(event.id)"
        var block = existing ?? ScheduleBlock(
            id: id, date: date, startTime: startTime, endTime: endTime,
            kind: properties["controlModeId"] != nil ? "task" : "event",
            modeId: modeId,
            modeName: options.defaultMode?.name ?? title,
            modeIcon: options.defaultMode?.icon ?? "target",
            modeColor: options.defaultMode?.color ?? "#38bdf8",
            workDuration: workDuration, breakDuration: breakDuration,
            cycles: cycles, status: "approved"
        )
        block.id = id
        block.date = date
        block.startTime = startTime
        block.endTime = endTime
        if existing == nil {
            block.kind = properties["controlModeId"] != nil ? "task" : "event"
            block.modeName = title
        }
        block.modeId = modeId
        block.taskTitle = title
        block.modeIcon = existing?.modeIcon ?? options.defaultMode?.icon ?? "target"
        block.modeColor = existing?.modeColor ?? options.defaultMode?.color ?? "#38bdf8"
        block.workDuration = workDuration
        block.breakDuration = breakDuration
        block.cycles = cycles
        block.status = existing?.status ?? "approved"
        block.allDay = allDay
        block.source = "google"
        block.googleCalendarEventId = event.id
        block.googleEventETag = event.etag
        block.googleStatus = event.status ?? "confirmed"
        if !warnings.isEmpty { block.importWarning = warnings.joined(separator: " ") }

        if let description = event.description {
            block.description = description
        } else if existing?.description != nil {
            block.description = nil
        }
        if let location = event.location { block.location = location }
        if let recurring = event.recurringEventId { block.googleRecurringEventId = recurring }
        if let rawStart = googleStartRaw { block.googleStart = rawStart }
        if let googleEnd { block.googleEnd = googleEnd }
        else if allDay, let end = event.end?.date { block.googleEnd = end }
        if let recurrence = event.recurrence, !recurrence.isEmpty { block.recurrence = recurrence }
        if let updated = event.updated { block.updatedAt = updated }
        if let created = existing?.createdAt { block.createdAt = created }
        block.googleCalendarSyncedAt = GoogleSyncTime.iso(ms: options.nowMs)
        if let raw = event.rawJSON { block.googleRaw = raw }

        return ImportResult(block: block, warnings: warnings)
    }

    private static func wallMinutes(_ startTime: String, _ endTime: String) -> Int? {
        func parse(_ value: String) -> Int? {
            let parts = value.split(separator: ":", omittingEmptySubsequences: false)
            guard parts.count == 2, let h = Int(parts[0]), let m = Int(parts[1]),
                  (0...23).contains(h), (0...59).contains(m) else { return nil }
            return h * 60 + m
        }
        guard let start = parse(startTime), let end = parse(endTime) else { return nil }
        let wall = end - start
        return wall > 0 ? wall : nil
    }

    /// True when the mirrored fields of an event differ from a block.
    public static func remoteDiffers(_ block: ScheduleBlock, event: GoogleEventResource) -> Bool {
        let rebuilt = googleEventToBlock(event, options: ImportOptions(existing: block)).block
        return contentHash(rebuilt) != contentHash(block)
    }
}

// MARK: - Sync engine

/// The two-way sync engine.
///
/// One `syncOnce()` run performs, in order:
///   1. reconcile — diff local planner blocks against persisted mappings and
///      coalesce at most one pending op per block
///   2. drain     — execute pending ops (create/update/delete) with
///      idempotency and conflict rules
///   3. pull      — incremental (or full) event pull; remote changes are folded
///      into local data through `GoogleLocalDataPort.apply`
///   4. cursors   — sync tokens advance ONLY after local data confirmed the
///      changes were durably saved
public final class GoogleSyncEngine {
    private static let fullSyncLookbackMs: Double = 45 * 24 * 60 * 60 * 1000
    private static let maxBackoffMs: Double = 10 * 60 * 1000

    private struct BlockRef {
        var block: ScheduleBlock
        var date: String
    }

    private struct TaggedEvent {
        var calendarId: String
        var event: GoogleEventResource
    }

    private struct CursorWrite {
        var calendarId: String
        var syncToken: String?
        var full: Bool
        var timeMin: String?
    }

    private struct PullPlan {
        var upserts: [GoogleApplyUpsert] = []
        var removals: [GoogleApplyRemoval] = []
        /// localId → event for mapping refresh after a successful apply.
        var events: [String: TaggedEvent] = [:]
        /// localIds whose remote event was cancelled.
        var cancelledLocalIds: Set<String> = []
        var cursorWrites: [CursorWrite] = []
        var resynced: Bool = false
    }

    private struct DrainResult {
        var removals: [GoogleApplyRemoval] = []
        var unlink: [String] = []
    }

    private let ports: GoogleSyncPorts

    public init(ports: GoogleSyncPorts) {
        self.ports = ports
    }

    private var now: Double { ports.now() }

    private func nowISO() -> String { GoogleSyncTime.iso(ms: now) }

    // MARK: Run

    public func syncOnce(full: Bool = false) async -> SyncRunResult {
        var result = SyncRunResult()
        var state = ports.stateStore.load()

        if full {
            state.cursors = [:]
            save(&state)
        }

        var local = snapshotLocal()
        let defaultMode = ports.getDefaultMode()

        do {
            reconcile(&state, local: local)
            save(&state)

            let pushed = try await drainOps(&state, local: &local, result: &result)
            if !pushed.removals.isEmpty {
                let applied = await applyToRenderer(
                    GoogleApplyMutations(upserts: [], removals: pushed.removals)
                )
                guard applied else {
                    // Mappings stay intact so the next run can retry this decision.
                    throw GoogleFatalSyncError(
                        "The app could not apply a conflict resolution received from Google Calendar.",
                        code: "apply_failed"
                    )
                }
                for localId in pushed.unlink {
                    if let mapping = state.mappings[localId] {
                        state.googleToLocal.removeValue(forKey: mapping.googleEventId)
                        state.tombstones.google[mapping.googleEventId] = nowISO()
                        state.mappings.removeValue(forKey: localId)
                    }
                    state.tombstones.local[localId] = nowISO()
                    local.removeValue(forKey: localId)
                }
                save(&state)
            }

            let plan = try await pull(&state, local: local, defaultMode: defaultMode, full: full)
            if plan.resynced { result.resynced = true }

            if !plan.upserts.isEmpty || !plan.removals.isEmpty || !plan.cancelledLocalIds.isEmpty {
                let applied = await applyToRenderer(
                    GoogleApplyMutations(upserts: plan.upserts, removals: plan.removals)
                )
                guard applied else {
                    throw GoogleFatalSyncError(
                        "The app could not save the changes received from Google Calendar.",
                        code: "apply_failed"
                    )
                }
            }

            // Local data confirmed — now it is safe to advance cursors & mappings.
            let importedBefore = state.counters.imported
            finalizePull(&state, plan: plan)
            result.imported = state.counters.imported - importedBefore
            state.lastSyncedAt = nowISO()
            state.lastError = nil
            state.lastErrorCode = nil
            pruneTombstones(&state, nowMs: now)
            save(&state)
            return result
        } catch {
            result.success = false
            let message = (error as? LocalizedError)?.errorDescription ?? String(describing: error)
            var code = "api_error"
            if let fatal = error as? GoogleFatalSyncError {
                code = fatal.code
            } else if isAuthError(error) {
                code = "auth_required"
            } else if let api = error as? GoogleApiError, api.isTransient {
                code = "offline"
            } else if isTransientTransportError(error) {
                code = "offline"
            }
            result.error = message
            result.errorCode = code
            state.lastError = message
            state.lastErrorCode = code
            save(&state)
            ports.logger.warn("Sync run failed [\(code)]: \(message)")
            return result
        }
    }

    // MARK: 1. Reconcile: local blocks → pending ops

    private func reconcile(_ state: inout SyncState, local: [String: BlockRef]) {
        let today = GoogleSyncTime.todayLocal(now)
        let connectedAt = state.connectedAt

        for ref in local.values {
            let block = ref.block
            if let mapping = state.mappings[block.id] {
                // Keep the link in sync if the block carries a repaired Google id.
                if let googleID = block.googleCalendarEventId, !googleID.isEmpty,
                   googleID != mapping.googleEventId {
                    state.googleToLocal.removeValue(forKey: mapping.googleEventId)
                    state.mappings[block.id]?.googleEventId = googleID
                    state.googleToLocal[googleID] = block.id
                }
                let hash = GoogleMapping.contentHash(block)
                if state.mappings[block.id]?.contentHash != hash {
                    upsertOp(&state, kind: .update, localId: block.id,
                             googleEventId: state.mappings[block.id]?.googleEventId ?? mapping.googleEventId,
                             calendarId: state.mappings[block.id]?.calendarId ?? mapping.calendarId,
                             hash: hash)
                }
                continue
            }

            if let googleID = block.googleCalendarEventId, !googleID.isEmpty {
                // Self-heal a lost mapping from the id stored on the block.
                if state.googleToLocal[googleID] != block.id {
                    state.googleToLocal.removeValue(forKey: googleID)
                    let healed = EventMapping(
                        localId: block.id,
                        googleEventId: googleID,
                        calendarId: block.googleCalendarId ?? state.targetCalendarId,
                        etag: block.googleEventETag,
                        contentHash: nil
                    )
                    state.mappings[block.id] = healed
                    state.googleToLocal[googleID] = block.id
                    upsertOp(&state, kind: .update, localId: block.id,
                             googleEventId: healed.googleEventId,
                             calendarId: healed.calendarId,
                             hash: GoogleMapping.contentHash(block))
                }
                continue
            }

            if !GoogleMapping.isEligibleForPush(block, today: today, connectedAt: connectedAt) {
                continue
            }
            upsertOp(&state, kind: .create, localId: block.id, hash: GoogleMapping.contentHash(block))
        }

        // Mappings whose local block is gone → the user deleted it locally.
        for mapping in state.mappings.values {
            if local[mapping.localId] != nil { continue }
            upsertOp(&state, kind: .delete, localId: mapping.localId,
                     googleEventId: mapping.googleEventId, calendarId: mapping.calendarId)
        }

        // Orphaned ops (no block, no mapping): an attempted create may have
        // landed remotely — turn it into a delete.
        let orphanIds = state.ops
            .filter { local[$0.localId] == nil && state.mappings[$0.localId] == nil }
            .map(\.id)
        for id in orphanIds {
            guard let op = state.ops.first(where: { $0.id == id }) else { continue }
            let attempted = op.uncertain == true || op.attempts > 0
            state.ops.removeAll { $0.id == id }
            if attempted && op.kind != .delete {
                upsertOp(&state, kind: .delete, localId: op.localId,
                         googleEventId: op.googleEventId, calendarId: op.calendarId)
            }
        }
    }

    /// Insert or replace the pending op for a local id. An identical pending op
    /// is left untouched (keeps backoff/permanent/uncertain state).
    @discardableResult
    private func upsertOp(_ state: inout SyncState, kind: SyncOpKind, localId: String,
                          googleEventId: String? = nil, calendarId: String? = nil,
                          hash: String? = nil) -> SyncOp? {
        let timestamp = nowISO()
        if let index = state.ops.firstIndex(where: { $0.localId == localId }) {
            let existing = state.ops[index]
            let sameIntent = existing.kind == kind
                && (kind == .delete || existing.hash == hash)
            if sameIntent {
                if let googleEventId { state.ops[index].googleEventId = googleEventId }
                if let calendarId { state.ops[index].calendarId = calendarId }
                return state.ops[index]
            }

            var next = SyncOp(
                id: existing.id, kind: kind, localId: localId,
                attempts: 0, nextAttemptAt: 0,
                createdAt: existing.createdAt, updatedAt: timestamp
            )
            if let hash { next.hash = hash }
            next.googleEventId = googleEventId ?? existing.googleEventId
            next.calendarId = calendarId ?? existing.calendarId
            // A create that may already exist remotely stays flagged.
            if kind == .create && existing.kind == .create
                && (existing.uncertain == true || existing.attempts > 0) {
                next.uncertain = true
            }
            state.ops[index] = next
            return next
        }

        var created = SyncOp(
            id: "op-\(localId)-\(String(Int(now), radix: 36))-\(Self.randomToken(5))",
            kind: kind, localId: localId, attempts: 0, nextAttemptAt: 0,
            createdAt: timestamp, updatedAt: timestamp
        )
        if let hash { created.hash = hash }
        created.googleEventId = googleEventId
        created.calendarId = calendarId
        state.ops.append(created)
        return created
    }

    private static func randomToken(_ length: Int) -> String {
        let alphabet = Array("abcdefghijklmnopqrstuvwxyz0123456789")
        return String((0..<length).map { _ in alphabet.randomElement()! })
    }

    // MARK: 2. Drain: execute pending ops

    private func drainOps(_ state: inout SyncState, local: inout [String: BlockRef],
                          result: inout SyncRunResult) async throws -> DrainResult {
        var drain = DrainResult()
        let queue = state.ops.sorted { $0.createdAt < $1.createdAt }

        for queued in queue {
            guard let index = state.ops.firstIndex(where: { $0.id == queued.id }) else { continue }
            var op = state.ops[index]
            if op.permanent == true { continue }
            if op.nextAttemptAt > now { continue }

            do {
                try await executeOp(&state, local: local, op: &op, result: &result, drain: &drain)
                state.ops.removeAll { $0.id == op.id }
                save(&state)
            } catch let fatal as GoogleFatalSyncError {
                throw fatal
            } catch {
                if isAuthError(error) {
                    throw GoogleFatalSyncError("Google authorization expired. Please reconnect.",
                                               code: "auth_required")
                }
                recordOpFailure(&state, op: &op, error: error)
                if let index = state.ops.firstIndex(where: { $0.id == op.id }) {
                    state.ops[index] = op
                }
                save(&state)
            }
        }
        return drain
    }

    private func executeOp(_ state: inout SyncState, local: [String: BlockRef],
                           op: inout SyncOp, result: inout SyncRunResult,
                           drain: inout DrainResult) async throws {
        let ref = local[op.localId]

        // Intent races: block reappeared / vanished since reconcile ran.
        if op.kind == .delete && ref != nil { return }
        if op.kind != .delete && ref == nil { return }

        switch op.kind {
        case .create:
            try await executeCreate(&state, op: &op, ref: ref!, result: &result)
        case .update:
            try await executeUpdate(&state, op: &op, ref: ref!, result: &result, drain: &drain)
        case .delete:
            try await executeDelete(&state, op: op, result: &result)
        }
    }

    private func modeMeta(for block: ScheduleBlock) -> GoogleDefaultMode {
        GoogleDefaultMode(id: block.modeId, name: block.modeName,
                          icon: block.modeIcon, color: block.modeColor)
    }

    private func executeCreate(_ state: inout SyncState, op: inout SyncOp,
                               ref: BlockRef, result: inout SyncRunResult) async throws {
        let block = ref.block
        let calendarId = op.calendarId ?? state.targetCalendarId
        let body = GoogleMapping.blockToGoogleBody(
            block, timeZone: ports.timeZone, mode: modeMeta(for: block)
        )

        // ALWAYS search by controlBlockId before inserting — even when this op
        // was never attempted — so a retry can never create a duplicate.
        let existingRemote = try await findOwnedEvent(state, preferredCalendar: calendarId,
                                                      blockId: block.id)
        let event: GoogleEventResource
        if let existingRemote {
            do {
                event = try await ports.api.patchEvent(
                    calendarId: calendarId, eventId: existingRemote.id,
                    body: body, ifMatch: existingRemote.etag
                )
            } catch {
                guard isConflictError(error) else { throw error }
                // The adopted event changed remotely — local wins.
                result.conflicts += 1
                state.counters.conflicts += 1
                event = try await ports.api.patchEvent(
                    calendarId: calendarId, eventId: existingRemote.id,
                    body: body, ifMatch: nil
                )
            }
        } else {
            do {
                event = try await ports.api.insertEvent(calendarId: calendarId, body: body)
            } catch {
                // A create that reached Google but whose response was lost
                // surfaces as a conflict on retry; mark uncertain so the next
                // attempt's search adopts it.
                if let api = error as? GoogleApiError, api.status == 409 {
                    op.uncertain = true
                }
                throw error
            }
        }

        recordMapping(&state, localId: block.id, event: event, calendarId: calendarId,
                      hash: GoogleMapping.contentHash(block), isCreate: true)
        if existingRemote == nil { result.created += 1 }
    }

    private func executeUpdate(_ state: inout SyncState, op: inout SyncOp,
                               ref: BlockRef, result: inout SyncRunResult,
                               drain: inout DrainResult) async throws {
        let block = ref.block
        guard var mapping = state.mappings[op.localId] else {
            // Mapping lost mid-run — fall back to create semantics.
            try await executeCreate(&state, op: &op, ref: ref, result: &result)
            return
        }

        let body = GoogleMapping.managedPatchBody(
            block, timeZone: ports.timeZone, mode: modeMeta(for: block)
        )

        let event: GoogleEventResource
        do {
            event = try await ports.api.patchEvent(
                calendarId: mapping.calendarId, eventId: mapping.googleEventId,
                body: body, ifMatch: mapping.etag
            )
        } catch {
            if isConflictError(error) {
                // Concurrent remote edit — local wins: re-patch without ETag.
                result.conflicts += 1
                state.counters.conflicts += 1
                event = try await ports.api.patchEvent(
                    calendarId: mapping.calendarId, eventId: mapping.googleEventId,
                    body: body, ifMatch: nil
                )
            } else if isNotFoundError(error) {
                if let found = try await findOwnedEvent(state, preferredCalendar: mapping.calendarId,
                                                        blockId: block.id) {
                    event = try await ports.api.patchEvent(
                        calendarId: mapping.calendarId, eventId: found.id,
                        body: body, ifMatch: nil
                    )
                    if found.id != mapping.googleEventId {
                        state.googleToLocal.removeValue(forKey: mapping.googleEventId)
                        mapping.googleEventId = found.id
                        state.googleToLocal[found.id] = block.id
                        state.mappings[block.id] = mapping
                    }
                } else {
                    // Remote deletion beats a pending local edit. The mapping is
                    // unlinked only after the renderer confirms the removal.
                    result.conflicts += 1
                    state.counters.conflicts += 1
                    drain.removals.append(GoogleApplyRemoval(localId: block.id, date: ref.date))
                    drain.unlink.append(block.id)
                    ports.logger.info("Remote event deleted before local edit reached Google: \(block.id)")
                    return
                }
            } else {
                throw error
            }
        }

        recordMapping(&state, localId: block.id, event: event,
                      calendarId: mapping.calendarId,
                      hash: GoogleMapping.contentHash(block), isCreate: false)
        result.updated += 1
    }

    private func executeDelete(_ state: inout SyncState, op: SyncOp,
                               result: inout SyncRunResult) async throws {
        let mapping = state.mappings[op.localId]
        let calendarId = op.calendarId ?? mapping?.calendarId ?? state.targetCalendarId
        var googleID = op.googleEventId ?? mapping?.googleEventId

        if googleID == nil {
            let found = try await findOwnedEvent(state, preferredCalendar: calendarId,
                                                 blockId: op.localId)
            guard let found else {
                // Nothing remote to delete — state is already consistent.
                if let mapping {
                    state.mappings.removeValue(forKey: op.localId)
                    state.googleToLocal.removeValue(forKey: mapping.googleEventId)
                }
                return
            }
            googleID = found.id
        }
        guard let googleID else { return }

        do {
            try await ports.api.deleteEvent(calendarId: calendarId, eventId: googleID)
        } catch {
            // 404/410: already gone — idempotent success.
            if !isNotFoundError(error) { throw error }
        }

        if mapping != nil { state.mappings.removeValue(forKey: op.localId) }
        state.googleToLocal.removeValue(forKey: googleID)
        let stamp = nowISO()
        state.tombstones.google[googleID] = stamp
        state.tombstones.local[op.localId] = stamp
        result.deleted += 1
    }

    private func recordMapping(_ state: inout SyncState, localId: String,
                               event: GoogleEventResource, calendarId: String,
                               hash: String, isCreate: Bool) {
        let existing = state.mappings[localId]
        if let existing, existing.googleEventId != event.id {
            state.googleToLocal.removeValue(forKey: existing.googleEventId)
        }
        var mapping = EventMapping(
            localId: localId, googleEventId: event.id, calendarId: calendarId,
            contentHash: hash, lastPushedAt: nowISO()
        )
        if let etag = event.etag { mapping.etag = etag }
        else if let etag = existing?.etag { mapping.etag = etag }
        if let pulled = existing?.lastPulledAt { mapping.lastPulledAt = pulled }
        state.mappings[localId] = mapping
        state.googleToLocal[event.id] = localId
        if isCreate { state.counters.pushed += 1 }
    }

    private func recordOpFailure(_ state: inout SyncState, op: inout SyncOp, error: Error) {
        op.attempts += 1
        op.updatedAt = nowISO()
        op.lastError = (error as? LocalizedError)?.errorDescription ?? String(describing: error)
        let message = op.lastError ?? "Unknown error"

        if let api = error as? GoogleApiError {
            op.lastErrorCode = api.kind.rawValue
            if api.isTransient {
                let delay = min(800 * pow(2, Double(op.attempts - 1)), Self.maxBackoffMs)
                op.nextAttemptAt = now + delay + Double(Int.random(in: 0..<300))
                ports.logger.warn("Retrying sync operation (\(op.kind.rawValue), attempts \(op.attempts)): \(message)")
                return
            }
            if api.kind == .notFound || api.kind == .gone {
                // Link is stale: drop it so the next reconcile re-creates cleanly.
                if let mapping = state.mappings[op.localId] {
                    state.mappings.removeValue(forKey: op.localId)
                    state.googleToLocal.removeValue(forKey: mapping.googleEventId)
                }
                let delay = min(800 * pow(2, Double(op.attempts - 1)), Self.maxBackoffMs)
                op.nextAttemptAt = now + delay
                return
            }
            // Validation/permission problems stop retrying until content changes,
            // except an uncertain create that may already exist remotely.
            if op.kind == .create && op.uncertain == true {
                let delay = min(800 * pow(2, Double(op.attempts - 1)), Self.maxBackoffMs)
                op.nextAttemptAt = now + delay
                return
            }
            op.permanent = true
            state.lastError = message
            state.lastErrorCode = api.kind.rawValue
            ports.logger.error("Sync operation failed permanently (\(op.kind.rawValue)): \(message)")
            return
        }

        if isTransientTransportError(error) {
            op.lastErrorCode = "transient"
            let delay = min(800 * pow(2, Double(op.attempts - 1)), Self.maxBackoffMs)
            op.nextAttemptAt = now + delay + Double(Int.random(in: 0..<300))
            return
        }

        op.permanent = true
        op.lastErrorCode = "unknown"
        state.lastError = message
        state.lastErrorCode = "unknown"
    }

    // MARK: 3. Pull: remote changes → local

    private func pull(_ state: inout SyncState, local: [String: BlockRef],
                      defaultMode: GoogleDefaultMode?, full: Bool) async throws -> PullPlan {
        var plan = PullPlan()

        let timeMin = GoogleSyncTime.iso(ms: now - Self.fullSyncLookbackMs)
        var calendars = [state.targetCalendarId]
        for mapping in state.mappings.values where !calendars.contains(mapping.calendarId) {
            calendars.append(mapping.calendarId)
        }
        calendars = calendars.filter { !$0.isEmpty }
        let pendingLocalIds = Set(state.ops.map(\.localId))

        for calendarId in calendars {
            let cursor = state.cursors[calendarId] ?? CalendarSyncCursor()
            var fetched: (items: [TaggedEvent], nextSyncToken: String?)

            if let syncToken = cursor.syncToken, !syncToken.isEmpty {
                do {
                    fetched = try await fetchCalendar(calendarId, syncToken: syncToken, timeMin: nil)
                } catch {
                    let stale = isSyncTokenGone(error)
                        || ((error as? GoogleApiError)?.status == 400)
                    guard stale else { throw error }
                    plan.resynced = true
                    ports.logger.info("Sync token invalid — performing full re-sync: \(calendarId)")
                    fetched = try await fetchCalendar(calendarId, syncToken: nil, timeMin: timeMin)
                    plan.cursorWrites.append(CursorWrite(calendarId: calendarId,
                                                         syncToken: fetched.nextSyncToken,
                                                         full: true, timeMin: timeMin))
                }
                if !plan.cursorWrites.contains(where: { $0.calendarId == calendarId }) {
                    plan.cursorWrites.append(CursorWrite(calendarId: calendarId,
                                                         syncToken: fetched.nextSyncToken,
                                                         full: false, timeMin: nil))
                }
            } else {
                fetched = try await fetchCalendar(calendarId, syncToken: nil, timeMin: timeMin)
                plan.cursorWrites.append(CursorWrite(calendarId: calendarId,
                                                     syncToken: fetched.nextSyncToken,
                                                     full: true, timeMin: timeMin))
            }

            for tagged in fetched.items {
                classifyEvent(state: &state, local: local, pendingLocalIds: pendingLocalIds,
                              defaultMode: defaultMode, tagged: tagged, plan: &plan)
            }
        }

        return plan
    }

    private func fetchCalendar(_ calendarId: String, syncToken: String?,
                               timeMin: String?) async throws -> (items: [TaggedEvent], nextSyncToken: String?) {
        var items: [TaggedEvent] = []
        var pageToken: String?
        var nextSyncToken: String?
        var seenPages = Set<String>()

        repeat {
            let page = try await ports.api.listEvents(
                calendarId: calendarId,
                params: GoogleListEventsParams(
                    syncToken: syncToken, pageToken: pageToken, timeMin: timeMin,
                    singleEvents: true, showDeleted: true, maxResults: 250
                )
            )
            if items.count + page.items.count > 100_000
                || (page.nextPageToken != nil && seenPages.contains(page.nextPageToken!)) {
                throw ControlError.invalid("Invalid or oversized event listing.")
            }
            if let next = page.nextPageToken { seenPages.insert(next) }
            for event in page.items {
                items.append(TaggedEvent(calendarId: calendarId, event: event))
            }
            pageToken = page.nextPageToken
            if pageToken == nil, let token = page.nextSyncToken { nextSyncToken = token }
        } while pageToken != nil

        return (items, nextSyncToken)
    }

    private func classifyEvent(state: inout SyncState, local: [String: BlockRef],
                               pendingLocalIds: Set<String>,
                               defaultMode: GoogleDefaultMode?,
                               tagged: TaggedEvent, plan: inout PullPlan) {
        let calendarId = tagged.calendarId
        let event = tagged.event
        guard !event.id.isEmpty else { return }
        if state.tombstones.google[event.id] != nil { return }

        let controlId = GoogleMapping.controlBlockId(of: event)
        let localId = controlId ?? state.googleToLocal[event.id]
        let mapping = localId.flatMap { state.mappings[$0] }
        if let localId, state.tombstones.local[localId] != nil, local[localId] == nil {
            return
        }

        // Remote deletion of a mapped event.
        if event.status == "cancelled" {
            guard let localId else { return }
            if let ref = local[localId] {
                plan.removals.append(GoogleApplyRemoval(localId: localId, date: ref.date))
                plan.cancelledLocalIds.insert(localId)
            } else if mapping != nil {
                plan.cancelledLocalIds.insert(localId)
            } else if controlId != nil {
                plan.cancelledLocalIds.insert(localId)
            }
            return
        }

        // A pending local op wins over remote changes (documented policy).
        if let localId, pendingLocalIds.contains(localId) { return }

        if let localId, let ref = local[localId] {
            let rebuilt = GoogleMapping.googleEventToBlock(
                event, options: .init(defaultMode: defaultMode, existing: ref.block, nowMs: now)
            ).block
            let rebuiltHash = GoogleMapping.contentHash(rebuilt)

            if let mapping, mapping.contentHash == rebuiltHash {
                // Mirrored content already in sync (etag drift is cosmetic).
                state.mappings[localId]?.etag = event.etag ?? mapping.etag
                state.mappings[localId]?.lastPulledAt = nowISO()
                return
            }

            plan.upserts.append(GoogleApplyUpsert(localId: ref.block.id, date: rebuilt.date, block: rebuilt))
            plan.events[ref.block.id] = TaggedEvent(calendarId: calendarId, event: event)
            return
        }

        // New remote event → import as a block.
        let block = GoogleMapping.googleEventToBlock(
            event, options: .init(defaultMode: defaultMode, nowMs: now)
        ).block
        if local[block.id] != nil { return }
        plan.upserts.append(GoogleApplyUpsert(localId: block.id, date: block.date, block: block))
        plan.events[block.id] = TaggedEvent(calendarId: calendarId, event: event)
    }

    /// Runs after local data confirmed the changes were saved: advances sync
    /// tokens, refreshes mappings and import counters.
    private func finalizePull(_ state: inout SyncState, plan: PullPlan) {
        let stamp = nowISO()

        for write in plan.cursorWrites {
            var cursor = state.cursors[write.calendarId] ?? CalendarSyncCursor()
            if write.full {
                cursor.lastFullSyncAt = stamp
                if let timeMin = write.timeMin { cursor.timeMin = timeMin }
                state.lastFullSyncAt = stamp
            } else {
                cursor.lastIncrementalAt = stamp
            }
            cursor.syncToken = write.syncToken
            state.cursors[write.calendarId] = cursor
        }

        for upsert in plan.upserts {
            guard let tagged = plan.events[upsert.localId] else { continue }
            let isNew = state.mappings[upsert.localId] == nil
            let previous = state.mappings[upsert.localId]
            var mapping = EventMapping(
                localId: upsert.localId,
                googleEventId: tagged.event.id,
                calendarId: tagged.calendarId,
                contentHash: GoogleMapping.contentHash(upsert.block),
                lastPulledAt: stamp
            )
            if let etag = tagged.event.etag { mapping.etag = etag }
            if let pushed = previous?.lastPushedAt { mapping.lastPushedAt = pushed }
            state.mappings[upsert.localId] = mapping
            state.googleToLocal[tagged.event.id] = upsert.localId
            if isNew { state.counters.imported += 1 }
        }

        for localId in plan.cancelledLocalIds {
            if let mapping = state.mappings[localId] {
                state.googleToLocal.removeValue(forKey: mapping.googleEventId)
                state.tombstones.google[mapping.googleEventId] = stamp
                state.mappings.removeValue(forKey: localId)
            }
            state.tombstones.local[localId] = stamp
        }
    }

    // MARK: Helpers

    private func applyToRenderer(_ mutations: GoogleApplyMutations) async -> Bool {
        let result = await ports.localData.apply(mutations)
        if result.success { return true }
        ports.logger.warn("Local data rejected sync changes: \(result.error ?? "unknown")")
        return false
    }

    private func findOwnedEvent(_ state: SyncState, preferredCalendar: String,
                                blockId: String) async throws -> GoogleEventResource? {
        var calendars = [preferredCalendar, state.targetCalendarId]
        calendars = calendars.reduce(into: [String]()) { unique, value in
            if !value.isEmpty && !unique.contains(value) { unique.append(value) }
        }
        for calendarId in calendars {
            do {
                if let found = try await ports.api.findEventByControlBlockId(
                    calendarId: calendarId, blockId: blockId
                ) {
                    return found
                }
            } catch {
                if isAuthError(error) { throw error }
                ports.logger.warn("Lookup by controlBlockId failed (\(calendarId)): "
                    + ((error as? LocalizedError)?.errorDescription ?? "unknown"))
            }
        }
        return nil
    }

    private func snapshotLocal() -> [String: BlockRef] {
        var map: [String: BlockRef] = [:]
        for plan in ports.localData.getPlans().values {
            for block in plan.blocks where !block.id.isEmpty {
                map[block.id] = BlockRef(block: block,
                                         date: block.date.isEmpty ? plan.date : block.date)
            }
        }
        return map
    }

    private func save(_ state: inout SyncState) {
        ports.stateStore.save(state)
        ports.onStateSaved?(state)
    }

    private func isAuthError(_ error: Error) -> Bool {
        if let api = error as? GoogleApiError { return api.isAuth }
        return false
    }

    private func isConflictError(_ error: Error) -> Bool {
        if let api = error as? GoogleApiError { return api.isConflict }
        return false
    }

    private func isNotFoundError(_ error: Error) -> Bool {
        if let api = error as? GoogleApiError { return api.isNotFound || api.isGone }
        return false
    }

    private func isSyncTokenGone(_ error: Error) -> Bool {
        (error as? GoogleApiError)?.isSyncTokenGone == true
    }

    private func isTransientTransportError(_ error: Error) -> Bool {
        guard let urlError = error as? URLError else { return false }
        switch urlError.code {
        case .timedOut, .networkConnectionLost, .notConnectedToInternet,
             .cannotConnectToHost, .dnsLookupFailed, .cannotFindHost:
            return true
        default:
            return false
        }
    }
}
