import XCTest
@testable import ControlCore

// MARK: - Fakes

private final class FakeStateStore: GoogleSyncStateStore {
    var state: SyncState
    init(_ state: SyncState = SyncState()) { self.state = state }
    func load() -> SyncState { state }
    func save(_ state: SyncState) { self.state = state }
}

private final class FakeLocalData: GoogleLocalDataPort {
    var plans: [String: DayPlan]
    var applySuccess = true
    var appliedMutations: [GoogleApplyMutations] = []

    init(_ plans: [String: DayPlan] = [:]) { self.plans = plans }

    func getPlans() -> [String: DayPlan] { plans }

    func apply(_ mutations: GoogleApplyMutations) async -> GoogleApplyResult {
        appliedMutations.append(mutations)
        guard applySuccess else { return GoogleApplyResult(success: false, error: "rejected") }
        for removal in mutations.removals {
            for day in plans.keys {
                plans[day]?.blocks.removeAll { $0.id == removal.localId }
            }
        }
        for upsert in mutations.upserts {
            for day in plans.keys {
                plans[day]?.blocks.removeAll { $0.id == upsert.localId }
            }
            var plan = plans[upsert.date] ?? DayPlan(date: upsert.date)
            plan.blocks.append(upsert.block)
            plans[upsert.date] = plan
        }
        return GoogleApplyResult(success: true)
    }
}

private final class FakeCalendarApi: GoogleCalendarApiPort {
    var events: [String: GoogleEventResource] = [:]
    var order: [String] = []
    var insertCount = 0
    var patchCount = 0
    var deleteCount = 0
    var listCount = 0
    var nextID = 1

    var conflictPatchOnce = false
    var transientPatchOnce = false
    var notFoundPatchOnce = false
    var removeEventBeforePatch = false
    var insertConflictOnce = false
    var forceSyncTokenGone = false
    var maxPageSize = 0

    private func etag(_ id: String) -> String { "\"etag-\(id)\"" }

    private func resource(id: String, body: GoogleEventBody,
                          status: String = "confirmed") -> GoogleEventResource {
        GoogleEventResource(
            id: id, status: status, etag: etag(id), summary: body.summary,
            description: body.description, location: body.location,
            created: GoogleSyncTime.iso(ms: 1_700_000_000_000),
            updated: GoogleSyncTime.iso(ms: 1_700_000_000_000),
            start: body.start, end: body.end, recurrence: body.recurrence,
            extendedProperties: body.extendedProperties
        )
    }

    func store(_ event: GoogleEventResource) {
        if events[event.id] == nil { order.append(event.id) }
        events[event.id] = event
    }

    func remove(_ id: String) {
        events.removeValue(forKey: id)
        order.removeAll { $0 == id }
    }

    func listEvents(calendarId: String, params: GoogleListEventsParams) async throws -> GoogleEventsPage {
        listCount += 1
        if params.syncToken != nil && forceSyncTokenGone {
            throw GoogleApiError("Sync token is no longer valid.", status: 410, kind: .gone)
        }
        let all = order.compactMap { events[$0] }
        var pageToken = params.pageToken
        if maxPageSize > 0 {
            let index = pageToken.flatMap { Int($0.replacingOccurrences(of: "page-", with: "")) } ?? 0
            let start = index * maxPageSize
            let end = min(start + maxPageSize, all.count)
            let page = start < all.count ? Array(all[start..<end]) : []
            let hasMore = end < all.count
            return GoogleEventsPage(
                items: page,
                nextPageToken: hasMore ? "page-\(index + 1)" : nil,
                nextSyncToken: hasMore ? nil : "sync-\(listCount)"
            )
        }
        if let pageToken {
            throw GoogleApiError("Unexpected page token \(pageToken)", status: 400, kind: .permanent)
        }
        return GoogleEventsPage(items: all, nextSyncToken: "sync-\(listCount)")
    }

    func getEvent(calendarId: String, eventId: String) async throws -> GoogleEventResource {
        guard let event = events[eventId] else {
            throw GoogleApiError("Not found", status: 404, kind: .notFound)
        }
        return event
    }

    func findEventByControlBlockId(calendarId: String, blockId: String) async throws -> GoogleEventResource? {
        order.compactMap { events[$0] }.first {
            $0.status != "cancelled" && GoogleMapping.controlBlockId(of: $0) == blockId
        }
    }

    func insertEvent(calendarId: String, body: GoogleEventBody) async throws -> GoogleEventResource {
        insertCount += 1
        if insertConflictOnce {
            insertConflictOnce = false
            throw GoogleApiError("Duplicate", status: 409, kind: .permanent)
        }
        let id = "g-\(nextID)"
        nextID += 1
        let event = resource(id: id, body: body)
        store(event)
        return event
    }

    func patchEvent(calendarId: String, eventId: String, body: GoogleEventBody,
                    ifMatch: String?) async throws -> GoogleEventResource {
        patchCount += 1
        if transientPatchOnce {
            transientPatchOnce = false
            throw GoogleApiError("Server exploded", status: 503, kind: .transient)
        }
        if removeEventBeforePatch {
            removeEventBeforePatch = false
            remove(eventId)
        }
        if notFoundPatchOnce {
            notFoundPatchOnce = false
            throw GoogleApiError("Not found", status: 404, kind: .notFound)
        }
        guard let current = events[eventId] else {
            throw GoogleApiError("Not found", status: 404, kind: .notFound)
        }
        if conflictPatchOnce {
            conflictPatchOnce = false
            throw GoogleApiError("Precondition failed", status: 412, kind: .conflict)
        }
        if let ifMatch, ifMatch != current.etag {
            throw GoogleApiError("Precondition failed", status: 412, kind: .conflict)
        }
        let event = resource(id: eventId, body: body, status: current.status ?? "confirmed")
        store(event)
        return event
    }

    func deleteEvent(calendarId: String, eventId: String) async throws {
        deleteCount += 1
        guard events[eventId] != nil else {
            throw GoogleApiError("Not found", status: 404, kind: .notFound)
        }
        remove(eventId)
    }
}

// MARK: - Tests

final class GoogleSyncEngineTests: XCTestCase {
    private let nowMs: Double = {
        var components = DateComponents()
        components.year = 2026
        components.month = 11
        components.day = 15
        components.hour = 10
        return Calendar.current.date(from: components)!.timeIntervalSince1970 * 1000
    }()

    private var clock: Double = 0

    private func makeHarness(
        plan: DayPlan? = nil,
        state: SyncState? = nil
    ) -> (engine: GoogleSyncEngine, store: FakeStateStore, local: FakeLocalData, api: FakeCalendarApi) {
        clock = nowMs
        let store = FakeStateStore(state ?? SyncState(
            connectedAt: GoogleSyncTime.iso(ms: nowMs - 86_400_000),
            targetCalendarId: "primary"
        ))
        let local = FakeLocalData(plan.map { [$0.date: $0] } ?? [:])
        let api = FakeCalendarApi()
        let ports = GoogleSyncPorts(
            stateStore: store,
            localData: local,
            api: api,
            logger: GoogleSilentLogger(),
            now: { [unowned self] in self.clock },
            sleep: { _ in },
            timeZone: TimeZone.current.identifier,
            getDefaultMode: {
                GoogleDefaultMode(id: "mode-default", name: "Deep Work",
                                  icon: "brain", color: "#38bdf8")
            }
        )
        return (GoogleSyncEngine(ports: ports), store, local, api)
    }

    private func block(
        id: String = "b1",
        date: String = "2026-11-15",
        start: String = "09:00",
        end: String = "10:00",
        title: String = "Read chapter 3",
        modeId: String = "mode-1"
    ) -> ScheduleBlock {
        var block = ScheduleBlock(
            id: id, date: date, startTime: start, endTime: end,
            kind: "task", modeId: modeId, modeName: "Deep Work",
            modeIcon: "brain", modeColor: "#38bdf8",
            workDuration: 25, breakDuration: 5, cycles: 1, status: "proposed"
        )
        block.taskTitle = title
        return block
    }

    private func plan(_ blocks: [ScheduleBlock]) -> DayPlan {
        DayPlan(date: blocks.first?.date ?? "2026-11-15", blocks: blocks)
    }

    // MARK: Create

    func testCreatesEligibleBlockAndRecordsMapping() async {
        let harness = makeHarness(plan: plan([block()]))
        let result = await harness.engine.syncOnce()

        XCTAssertTrue(result.success)
        XCTAssertEqual(result.created, 1)
        XCTAssertEqual(harness.api.insertCount, 1)
        XCTAssertEqual(harness.api.events.count, 1)

        let mapping = harness.store.state.mappings["b1"]
        XCTAssertNotNil(mapping)
        XCTAssertEqual(mapping?.googleEventId, "g-1")
        XCTAssertEqual(mapping?.calendarId, "primary")
        XCTAssertEqual(harness.store.state.counters.pushed, 1)
        XCTAssertEqual(harness.store.state.googleToLocal["g-1"], "b1")
        XCTAssertEqual(harness.store.state.ops.count, 0)
        XCTAssertNotNil(harness.store.state.cursors["primary"]?.syncToken)
    }

    func testDoesNotPushHistoricalBlockUnlessEditedAfterConnect() async {
        var old = block(date: "2026-06-01")
        old.updatedAt = GoogleSyncTime.iso(ms: nowMs - 30 * 86_400_000)
        let harness = makeHarness(plan: plan([old]))
        _ = await harness.engine.syncOnce()
        XCTAssertEqual(harness.api.insertCount, 0)

        // Edited after connecting → eligible.
        old.updatedAt = GoogleSyncTime.iso(ms: nowMs)
        harness.local.plans = [old.date: plan([old])]
        _ = await harness.engine.syncOnce()
        XCTAssertEqual(harness.api.insertCount, 1)
    }

    func testCreateAdoptsExistingRemoteEventInsteadOfDuplicating() async {
        // A previous run may have created the event without recording it.
        let remote = block()
        let body = GoogleMapping.blockToGoogleBody(remote, timeZone: TimeZone.current.identifier)
        let api = FakeCalendarApi()
        api.store(GoogleEventResource(
            id: "g-existing", status: "confirmed", etag: "\"e\"", summary: body.summary,
            start: body.start, end: body.end, extendedProperties: body.extendedProperties
        ))
        let store = FakeStateStore(SyncState(connectedAt: GoogleSyncTime.iso(ms: nowMs - 1000)))
        let local = FakeLocalData([remote.date: plan([remote])])
        let engine = GoogleSyncEngine(ports: GoogleSyncPorts(
            stateStore: store, localData: local, api: api,
            now: { [unowned self] in self.nowMs }, sleep: { _ in },
            timeZone: TimeZone.current.identifier
        ))
        let result = await engine.syncOnce()

        XCTAssertTrue(result.success)
        XCTAssertEqual(api.insertCount, 0)
        XCTAssertEqual(api.patchCount, 1)
        XCTAssertEqual(result.created, 0)
        XCTAssertEqual(store.state.mappings["b1"]?.googleEventId, "g-existing")
    }

    func testUncertainCreateRecoversWithoutDuplicates() async {
        let harness = makeHarness(plan: plan([block()]))
        harness.api.insertConflictOnce = true
        let first = await harness.engine.syncOnce()

        // Drain failures are queued, not fatal to the run.
        XCTAssertTrue(first.success)
        // The op stays queued, flagged uncertain, and is not permanent.
        let op = harness.store.state.ops.first
        XCTAssertEqual(op?.kind, .create)
        XCTAssertEqual(op?.uncertain, true)
        XCTAssertNotEqual(op?.permanent, true)

        clock += 60_000
        let second = await harness.engine.syncOnce()
        XCTAssertTrue(second.success)
        XCTAssertEqual(harness.api.events.count, 1)
        XCTAssertEqual(second.created, 1)
    }

    // MARK: Update

    func testUpdatesChangedBlockWithIfMatch() async throws {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()

        var changed = harness.local.plans["2026-11-15"]!.blocks[0]
        changed.taskTitle = "Read chapter 4"
        harness.local.plans["2026-11-15"] = plan([changed])
        harness.api.patchCount = 0

        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(harness.api.patchCount, 1)
        XCTAssertEqual(result.updated, 1)
        let remote = try XCTUnwrap(harness.api.events["g-1"])
        XCTAssertEqual(remote.summary, "Read chapter 4")
        XCTAssertEqual(harness.store.state.mappings["b1"]?.contentHash,
                       GoogleMapping.contentHash(changed))
    }

    func testConflictOnUpdateRetriesWithoutEtagAndCountsConflict() async {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()

        var changed = harness.local.plans["2026-11-15"]!.blocks[0]
        changed.taskTitle = "Edited locally"
        harness.local.plans["2026-11-15"] = plan([changed])
        harness.api.conflictPatchOnce = true

        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(result.conflicts, 1)
        XCTAssertEqual(result.updated, 1)
        XCTAssertEqual(harness.api.events["g-1"]?.summary, "Edited locally")
        XCTAssertEqual(harness.store.state.counters.conflicts, 1)
    }

    func testRemoteDeletionBeatsPendingLocalEdit() async {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()

        var changed = harness.local.plans["2026-11-15"]!.blocks[0]
        changed.taskTitle = "Edited locally"
        harness.local.plans["2026-11-15"] = plan([changed])
        harness.api.removeEventBeforePatch = true

        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(result.conflicts, 1)
        XCTAssertEqual(harness.api.insertCount, 1, "must not recreate a deleted remote event")
        XCTAssertNil(harness.store.state.mappings["b1"])
        XCTAssertNil(harness.local.plans["2026-11-15"]?.blocks.first { $0.id == "b1" })
        XCTAssertNotNil(harness.store.state.tombstones.google["g-1"])
        XCTAssertNotNil(harness.store.state.tombstones.local["b1"])
    }

    func testTransientUpdateFailureBacksOffWithoutLosingOp() async {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()

        var changed = harness.local.plans["2026-11-15"]!.blocks[0]
        changed.taskTitle = "Edited locally"
        harness.local.plans["2026-11-15"] = plan([changed])
        harness.api.transientPatchOnce = true

        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        let op = harness.store.state.ops.first
        XCTAssertEqual(op?.kind, .update)
        XCTAssertEqual(op?.lastErrorCode, "transient")
        XCTAssertGreaterThan(op?.nextAttemptAt ?? 0, clock)

        // Before the backoff elapses the same op is not retried.
        harness.api.patchCount = 0
        _ = await harness.engine.syncOnce()
        XCTAssertEqual(harness.api.patchCount, 0)

        clock += 20 * 60_000
        let recovered = await harness.engine.syncOnce()
        XCTAssertTrue(recovered.success)
        XCTAssertEqual(harness.api.events["g-1"]?.summary, "Edited locally")
    }

    // MARK: Delete

    func testDeletingLocalBlockDeletesRemoteEventAndWritesTombstones() async {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()

        harness.local.plans.removeValue(forKey: "2026-11-15")
        let result = await harness.engine.syncOnce()

        XCTAssertTrue(result.success)
        XCTAssertEqual(result.deleted, 1)
        XCTAssertEqual(harness.api.deleteCount, 1)
        XCTAssertTrue(harness.api.events.isEmpty)
        XCTAssertNil(harness.store.state.mappings["b1"])
        XCTAssertNotNil(harness.store.state.tombstones.google["g-1"])
    }

    func testDeletingBlockBeforeItWasEverPushedIsQuiet() async {
        let harness = makeHarness(plan: plan([]))
        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(result.deleted, 0)
        XCTAssertEqual(harness.api.deleteCount, 0)
    }

    // MARK: Pull / import

    func testImportsNewRemoteEvent() async {
        let api = FakeCalendarApi()
        api.store(GoogleEventResource(
            id: "remote-1", status: "confirmed", etag: "\"r1\"", summary: "Dentist",
            start: GoogleEventDateTime(dateTime: "2026-11-15T14:00:00.000Z", timeZone: "UTC"),
            end: GoogleEventDateTime(dateTime: "2026-11-15T15:00:00.000Z", timeZone: "UTC")
        ))
        let store = FakeStateStore(SyncState())
        let local = FakeLocalData()
        let engine = GoogleSyncEngine(ports: GoogleSyncPorts(
            stateStore: store, localData: local, api: api,
            now: { [unowned self] in self.nowMs }, sleep: { _ in },
            timeZone: TimeZone.current.identifier,
            getDefaultMode: { GoogleDefaultMode(id: "mode-default", name: "Deep Work",
                                                icon: "brain", color: "#38bdf8") }
        ))

        let result = await engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(result.imported, 1)
        let imported = local.plans.values.flatMap(\.blocks).first
        XCTAssertEqual(imported?.googleCalendarEventId, "remote-1")
        XCTAssertEqual(imported?.taskTitle, "Dentist")
        XCTAssertEqual(imported?.source, "google")
        // Fresh timed imports use the event length, no break.
        XCTAssertEqual(imported?.workDuration, 60)
        XCTAssertEqual(imported?.breakDuration, 0)
        XCTAssertEqual(store.state.mappings[imported!.id]?.googleEventId, "remote-1")
    }

    func testPagesThroughEventListings() async {
        let api = FakeCalendarApi()
        api.maxPageSize = 1
        for index in 0..<3 {
            api.store(GoogleEventResource(
                id: "remote-\(index)", status: "confirmed", summary: "Event \(index)",
                start: GoogleEventDateTime(date: "2026-11-15"),
                end: GoogleEventDateTime(date: "2026-11-16")
            ))
        }
        let store = FakeStateStore(SyncState())
        let local = FakeLocalData()
        let engine = GoogleSyncEngine(ports: GoogleSyncPorts(
            stateStore: store, localData: local, api: api,
            now: { [unowned self] in self.nowMs }, sleep: { _ in },
            timeZone: TimeZone.current.identifier
        ))

        let result = await engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(result.imported, 3)
        XCTAssertEqual(local.plans.values.flatMap(\.blocks).count, 3)
        XCTAssertEqual(api.listCount, 3)
        XCTAssertNotNil(store.state.cursors["primary"]?.syncToken)
    }

    func testRemoteCancellationRemovesLocalBlockAndSuppressesResurrection() async {
        let api = FakeCalendarApi()
        api.store(GoogleEventResource(
            id: "remote-1", status: "confirmed", summary: "Dentist",
            start: GoogleEventDateTime(dateTime: "2026-11-15T14:00:00.000Z"),
            end: GoogleEventDateTime(dateTime: "2026-11-15T15:00:00.000Z")
        ))
        let store = FakeStateStore(SyncState())
        let local = FakeLocalData()
        let engine = GoogleSyncEngine(ports: GoogleSyncPorts(
            stateStore: store, localData: local, api: api,
            now: { [unowned self] in self.nowMs }, sleep: { _ in },
            timeZone: TimeZone.current.identifier
        ))
        _ = await engine.syncOnce()
        let importedId = try! XCTUnwrap(local.plans.values.flatMap(\.blocks).first?.id)

        // Google marks the event cancelled (incremental sync returns it).
        api.events["remote-1"]?.status = "cancelled"
        clock = nowMs + 60_000
        let cancelled = await engine.syncOnce()
        XCTAssertTrue(cancelled.success)
        XCTAssertTrue(local.plans.values.flatMap(\.blocks).isEmpty)
        XCTAssertNil(store.state.mappings[importedId])
        XCTAssertNotNil(store.state.tombstones.google["remote-1"])

        // A racing confirmed copy must not resurrect it.
        api.events["remote-1"]?.status = "confirmed"
        _ = await engine.syncOnce()
        XCTAssertTrue(local.plans.values.flatMap(\.blocks).isEmpty)
    }

    func testInvalidSyncTokenTriggersFullResync() async {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()
        let firstToken = harness.store.state.cursors["primary"]?.syncToken
        XCTAssertNotNil(firstToken)

        harness.api.forceSyncTokenGone = true
        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertTrue(result.resynced)
        XCTAssertNotEqual(harness.store.state.cursors["primary"]?.syncToken, firstToken)
        XCTAssertEqual(harness.store.state.counters.imported, 0)
    }

    func testApplyFailureDoesNotAdvanceCursors() async {
        let api = FakeCalendarApi()
        api.store(GoogleEventResource(
            id: "remote-1", status: "confirmed", summary: "Dentist",
            start: GoogleEventDateTime(date: "2026-11-15"),
            end: GoogleEventDateTime(date: "2026-11-16")
        ))
        let store = FakeStateStore(SyncState())
        let local = FakeLocalData()
        local.applySuccess = false
        let engine = GoogleSyncEngine(ports: GoogleSyncPorts(
            stateStore: store, localData: local, api: api,
            now: { [unowned self] in self.nowMs }, sleep: { _ in },
            timeZone: TimeZone.current.identifier
        ))

        let result = await engine.syncOnce()
        XCTAssertFalse(result.success)
        XCTAssertEqual(result.errorCode, "apply_failed")
        XCTAssertTrue(store.state.cursors.isEmpty)
        XCTAssertTrue(store.state.mappings.isEmpty)
    }

    func testPendingLocalOpWinsOverRemoteChange() async {
        let harness = makeHarness(plan: plan([block()]))
        _ = await harness.engine.syncOnce()

        var changed = harness.local.plans["2026-11-15"]!.blocks[0]
        changed.taskTitle = "Local wins"
        harness.local.plans["2026-11-15"] = plan([changed])
        // The push fails transiently, so the op stays pending during the pull.
        harness.api.transientPatchOnce = true
        harness.api.events["g-1"]?.summary = "Remote edit"

        let result = await harness.engine.syncOnce()
        XCTAssertTrue(result.success)
        XCTAssertEqual(harness.local.plans["2026-11-15"]?.blocks.first?.taskTitle, "Local wins")
        XCTAssertTrue(harness.local.appliedMutations.allSatisfy { $0.upserts.isEmpty })
        XCTAssertEqual(harness.store.state.ops.first?.kind, .update)
    }

    // MARK: State hygiene

    func testPrunesTombstonesOlderThanSevenDays() {
        var state = SyncState()
        state.tombstones.local["recent"] = GoogleSyncTime.iso(ms: nowMs - 86_400_000)
        state.tombstones.google["stale"] = GoogleSyncTime.iso(ms: nowMs - 8 * 86_400_000)
        pruneTombstones(&state, nowMs: nowMs)
        XCTAssertNotNil(state.tombstones.local["recent"])
        XCTAssertNil(state.tombstones.google["stale"])
    }

    func testStateRoundTripsThroughJSON() throws {
        var state = SyncState(targetCalendarId: "team@example.com")
        state.connectedAt = GoogleSyncTime.iso(ms: nowMs)
        state.cursors["primary"] = CalendarSyncCursor(syncToken: "token", timeMin: "2026-01-01T00:00:00.000Z")
        state.mappings["b1"] = EventMapping(localId: "b1", googleEventId: "g-1",
                                            calendarId: "primary", etag: "\"e\"",
                                            contentHash: "wabc-1")
        state.ops = [SyncOp(id: "op-1", kind: .update, localId: "b1",
                            googleEventId: "g-1", calendarId: "primary",
                            hash: "wabc-1", createdAt: "2026-11-15T00:00:00.000Z",
                            updatedAt: "2026-11-15T00:00:00.000Z")]
        state.counters = SyncCounters(imported: 2, pushed: 3, conflicts: 1)

        let data = try JSONEncoder().encode(state)
        let decoded = try JSONDecoder().decode(SyncState.self, from: data)
        XCTAssertEqual(decoded.targetCalendarId, "team@example.com")
        XCTAssertEqual(decoded.cursors["primary"]?.syncToken, "token")
        XCTAssertEqual(decoded.mappings["b1"]?.contentHash, "wabc-1")
        XCTAssertEqual(decoded.googleToLocal["g-1"], "b1")
        XCTAssertEqual(decoded.ops.first?.kind, .update)
        XCTAssertEqual(decoded.counters, SyncCounters(imported: 2, pushed: 3, conflicts: 1))
    }

    // MARK: Mapping

    func testContentHashIsStableAndEditsChangeIt() {
        let base = block()
        XCTAssertEqual(GoogleMapping.contentHash(base), GoogleMapping.contentHash(base))
        var changed = base
        changed.startTime = "09:15"
        XCTAssertNotEqual(GoogleMapping.contentHash(base), GoogleMapping.contentHash(changed))
        var timer = base
        timer.workDuration = 50
        XCTAssertNotEqual(GoogleMapping.contentHash(base), GoogleMapping.contentHash(timer))
    }

    func testEligibilityKeepsLinkedAndRecentBlocks() {
        let today = "2026-11-15"
        let connected = "2026-11-15T10:00:00.000Z"
        XCTAssertTrue(GoogleMapping.isEligibleForPush(block(date: today), today: today, connectedAt: connected))
        XCTAssertTrue(GoogleMapping.isEligibleForPush(block(date: "2026-10-15"), today: today, connectedAt: connected))
        XCTAssertFalse(GoogleMapping.isEligibleForPush(block(date: "2026-01-01"), today: today, connectedAt: connected))
        var linked = block(date: "2026-01-01")
        linked.googleCalendarEventId = "g-1"
        XCTAssertTrue(GoogleMapping.isEligibleForPush(linked, today: today, connectedAt: connected))
        var edited = block(date: "2026-01-01")
        edited.updatedAt = "2026-11-15T11:00:00.000Z"
        XCTAssertTrue(GoogleMapping.isEligibleForPush(edited, today: today, connectedAt: connected))
    }

    func testRoundTripPreservesManagedFieldsAndTimerMetadata() {
        var source = block()
        source.description = "Two chapters"
        source.location = "Desk"
        let body = GoogleMapping.blockToGoogleBody(source, timeZone: "Europe/Berlin")
        let event = GoogleEventResource(
            id: "g-1", status: "confirmed", etag: "\"e\"", summary: body.summary,
            description: body.description, location: body.location,
            start: body.start, end: body.end, extendedProperties: body.extendedProperties
        )
        let rebuilt = GoogleMapping.googleEventToBlock(event, options: .init(existing: source)).block
        XCTAssertEqual(GoogleMapping.contentHash(rebuilt), GoogleMapping.contentHash(source))
        XCTAssertEqual(rebuilt.taskTitle, "Read chapter 3")
        XCTAssertEqual(rebuilt.workDuration, 25)
        XCTAssertEqual(rebuilt.breakDuration, 5)
        XCTAssertEqual(rebuilt.cycles, 1)
        XCTAssertEqual(rebuilt.description, "Two chapters")
        XCTAssertEqual(rebuilt.location, "Desk")
    }

    func testAllDayRoundTripUsesExclusiveEndDate() {
        var source = block(start: "00:00", end: "23:59")
        source.allDay = true
        source.googleEnd = "2026-11-16"
        let body = GoogleMapping.blockToGoogleBody(source, timeZone: "UTC")
        XCTAssertEqual(body.start?.date, "2026-11-15")
        XCTAssertEqual(body.end?.date, "2026-11-16")

        let event = GoogleEventResource(
            id: "g-1", summary: body.summary, start: body.start, end: body.end,
            extendedProperties: body.extendedProperties
        )
        let rebuilt = GoogleMapping.googleEventToBlock(event, options: .init(existing: source)).block
        XCTAssertEqual(rebuilt.allDay, true)
        XCTAssertEqual(rebuilt.startTime, "00:00")
        XCTAssertEqual(rebuilt.endTime, "23:59")
        XCTAssertEqual(rebuilt.googleEnd, "2026-11-16")
    }

    func testStripsDateSuffixButRestoresFullLocalTitle() {
        let source = block(title: "25 Math questions 1 11.10.2026")
        let body = GoogleMapping.blockToGoogleBody(source, timeZone: "UTC")
        XCTAssertEqual(body.summary, "25 Math questions 1")
        XCTAssertEqual(body.extendedProperties?.private?["controlTitle"], "25 Math questions 1 11.10.2026")

        let untouched = GoogleEventResource(
            id: "g-1", summary: body.summary, start: body.start, end: body.end,
            extendedProperties: body.extendedProperties
        )
        XCTAssertEqual(GoogleMapping.googleEventToBlock(
            untouched, options: .init(existing: source)
        ).block.taskTitle, "25 Math questions 1 11.10.2026")

        // An edit made directly in Google Calendar wins over the stale anchor.
        var edited = untouched
        edited.summary = "Renamed in Google"
        XCTAssertEqual(GoogleMapping.googleEventToBlock(
            edited, options: .init(existing: source)
        ).block.taskTitle, "Renamed in Google")
    }
}
