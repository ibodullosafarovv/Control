import Foundation
import ControlCore

// MARK: - Durable sync state

/// File-backed `SyncState` store (`Application Support/ControlSwift/google-sync/state.json`).
///
/// Writes are atomic so a crash cannot leave a torn state file; the cache keeps
/// the engine from re-reading the file for every step of one run.
final class GoogleSyncStateFile: GoogleSyncStateStore {
    private let url: URL
    private let lock = NSLock()
    private var cached: SyncState?

    init(url: URL) {
        self.url = url
    }

    func load() -> SyncState {
        lock.lock()
        defer { lock.unlock() }
        if let cached { return cached }
        guard let data = try? Data(contentsOf: url),
              let state = try? JSONDecoder().decode(SyncState.self, from: data) else {
            let state = SyncState()
            cached = state
            return state
        }
        cached = state
        return state
    }

    func save(_ state: SyncState) {
        lock.lock()
        defer { lock.unlock() }
        cached = state
        do {
            let data = try JSONEncoder().encode(state)
            try SnapshotFiles.replace(data, at: url, backup: false)
        } catch {
            NSLog("Control Google sync: could not persist sync state — \(error.localizedDescription)")
        }
    }
}

// MARK: - Local planner bridge

/// Bridges the engine to the live planner.
///
/// `getPlans()` returns the snapshot captured when the run started (the engine
/// keeps its own working copy), while `apply()` folds remote changes into the
/// real store and only reports success once they were durably written.
final class GoogleLocalDataAdapter: GoogleLocalDataPort {
    private let plans: [String: DayPlan]
    private let applyHandler: (GoogleApplyMutations) async -> GoogleApplyResult

    init(plans: [String: DayPlan],
         apply: @escaping (GoogleApplyMutations) async -> GoogleApplyResult) {
        self.plans = plans
        self.applyHandler = apply
    }

    func getPlans() -> [String: DayPlan] { plans }

    func apply(_ mutations: GoogleApplyMutations) async -> GoogleApplyResult {
        await applyHandler(mutations)
    }
}

// MARK: - Logging

final class GoogleConsoleLogger: GoogleSyncLogger {
    func info(_ message: String) { NSLog("Control Google sync: %@", message) }
    func warn(_ message: String) { NSLog("Control Google sync warning: %@", message) }
    func error(_ message: String) { NSLog("Control Google sync error: %@", message) }
}

// MARK: - Calendar choices

struct GoogleCalendarChoice: Identifiable, Hashable {
    var id: String
    var summary: String
    var primary: Bool
    var accessRole: String?
}

// MARK: - Calendar REST client

/// `URLSession` implementation of `GoogleCalendarApiPort`.
///
/// Mirrors the Electron client: OAuth bearer tokens with one refresh-and-retry
/// on 401, transient/rate-limit retries with backoff, `If-Match` for conflict
/// detection, paging and incremental sync tokens.
final class GoogleApiAdapter: GoogleCalendarApiPort {
    private let credentials: GoogleCredentials
    private let baseURL: URL
    private let session: URLSession
    private let sleepFn: (Double) async -> Void
    private let maxAttempts: Int
    private let baseDelayMs: Double
    private var token: GoogleToken

    init(credentials: GoogleCredentials, token: GoogleToken,
         sleep: @escaping (Double) async -> Void = { ms in
             try? await Task.sleep(nanoseconds: UInt64(max(0, ms) * 1_000_000))
         }) {
        self.credentials = credentials
        self.token = token
        self.baseURL = URL(string: "https://www.googleapis.com/calendar/v3")!
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 60
        self.session = URLSession(configuration: config)
        self.sleepFn = sleep
        self.maxAttempts = 4
        self.baseDelayMs = 800
    }

    // MARK: Reads

    /// User's calendar list, used by the Settings calendar picker.
    func listCalendars() async throws -> [GoogleCalendarChoice] {
        let payload = try await request(
            method: "GET", path: "users/me/calendarList",
            query: [URLQueryItem(name: "maxResults", value: "250")]
        )
        let rows = payload?["items"] as? [[String: Any]] ?? []
        return rows.compactMap { row in
            guard let id = row["id"] as? String, !id.isEmpty else { return nil }
            let summary = (row["summaryOverride"] as? String)
                ?? (row["summary"] as? String)
                ?? id
            return GoogleCalendarChoice(
                id: id,
                summary: summary,
                primary: row["primary"] as? Bool ?? false,
                accessRole: row["accessRole"] as? String
            )
        }
    }

    func listEvents(calendarId: String, params: GoogleListEventsParams) async throws -> GoogleEventsPage {
        var query: [URLQueryItem] = []
        if let token = params.syncToken, !token.isEmpty {
            query.append(URLQueryItem(name: "syncToken", value: token))
        }
        if let page = params.pageToken, !page.isEmpty {
            query.append(URLQueryItem(name: "pageToken", value: page))
        }
        if let timeMin = params.timeMin, !timeMin.isEmpty {
            query.append(URLQueryItem(name: "timeMin", value: timeMin))
        }
        if params.singleEvents == true { query.append(URLQueryItem(name: "singleEvents", value: "true")) }
        if params.showDeleted == true { query.append(URLQueryItem(name: "showDeleted", value: "true")) }
        if let max = params.maxResults {
            query.append(URLQueryItem(name: "maxResults", value: String(max)))
        }

        let payload = try await request(method: "GET", path: "calendars/\(calendarId)/events", query: query)
        let items = (payload?["items"] as? [[String: Any]] ?? []).compactMap { try? resource(from: $0) }
        return GoogleEventsPage(
            items: items,
            nextPageToken: payload?["nextPageToken"] as? String,
            nextSyncToken: payload?["nextSyncToken"] as? String
        )
    }

    func getEvent(calendarId: String, eventId: String) async throws -> GoogleEventResource {
        guard let payload = try await request(
            method: "GET", path: "calendars/\(calendarId)/events/\(eventId)"
        ) else {
            throw GoogleApiError("Google returned an empty event.", status: 0, kind: .transient)
        }
        return try resource(from: payload)
    }

    func findEventByControlBlockId(calendarId: String, blockId: String) async throws -> GoogleEventResource? {
        let query = [
            URLQueryItem(name: "privateExtendedProperty", value: "controlBlockId=\(blockId)"),
            URLQueryItem(name: "singleEvents", value: "true"),
            URLQueryItem(name: "showDeleted", value: "false"),
            URLQueryItem(name: "maxResults", value: "5")
        ]
        let payload = try await request(method: "GET", path: "calendars/\(calendarId)/events", query: query)
        let rows = payload?["items"] as? [[String: Any]] ?? []
        for row in rows {
            guard let event = try? resource(from: row), event.status != "cancelled",
                  GoogleMapping.controlBlockId(of: event) == blockId else { continue }
            return event
        }
        return nil
    }

    // MARK: Writes

    func insertEvent(calendarId: String, body: GoogleEventBody) async throws -> GoogleEventResource {
        let payload = try await request(
            method: "POST",
            path: "calendars/\(calendarId)/events",
            query: [URLQueryItem(name: "sendUpdates", value: "none")],
            body: try encode(body)
        )
        guard let payload else {
            throw GoogleApiError("Google returned an empty event.", status: 0, kind: .transient)
        }
        return try resource(from: payload)
    }

    func patchEvent(calendarId: String, eventId: String, body: GoogleEventBody,
                    ifMatch: String?) async throws -> GoogleEventResource {
        let payload = try await request(
            method: "PATCH",
            path: "calendars/\(calendarId)/events/\(eventId)",
            query: [URLQueryItem(name: "sendUpdates", value: "none")],
            body: try encode(body),
            ifMatch: ifMatch
        )
        guard let payload else {
            throw GoogleApiError("Google returned an empty event.", status: 0, kind: .transient)
        }
        return try resource(from: payload)
    }

    func deleteEvent(calendarId: String, eventId: String) async throws {
        _ = try await request(
            method: "DELETE",
            path: "calendars/\(calendarId)/events/\(eventId)",
            query: [URLQueryItem(name: "sendUpdates", value: "none")]
        )
    }

    // MARK: Transport

    private func request(method: String, path: String,
                         query: [URLQueryItem] = [], body: Data? = nil,
                         ifMatch: String? = nil) async throws -> [String: Any]? {
        guard var components = URLComponents(
            url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false
        ) else {
            throw GoogleApiError("Could not build the Google API URL.", status: 0, kind: .permanent)
        }
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else {
            throw GoogleApiError("Could not build the Google API URL.", status: 0, kind: .permanent)
        }

        var attempt = 0
        var authRetried = false
        var lastError: GoogleApiError?

        while attempt < maxAttempts {
            let access = try await accessToken()
            var request = URLRequest(url: url)
            request.httpMethod = method
            request.setValue("Bearer \(access)", forHTTPHeaderField: "Authorization")
            if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
            if let ifMatch, !ifMatch.isEmpty { request.setValue(ifMatch, forHTTPHeaderField: "If-Match") }
            request.httpBody = body

            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await session.data(for: request)
            } catch {
                let wrapped = GoogleApiError(
                    "Network error: \(error.localizedDescription)", status: 0, kind: .transient
                )
                lastError = wrapped
                attempt += 1
                if attempt >= maxAttempts { throw wrapped }
                await sleepFn(backoffMs(attempt: attempt, retryAfterMs: nil))
                continue
            }

            guard let http = response as? HTTPURLResponse else {
                throw GoogleApiError("Google returned an unreadable response.", status: 0, kind: .permanent)
            }

            if (200..<300).contains(http.statusCode) {
                if http.statusCode == 204 || data.isEmpty { return nil }
                guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    throw GoogleApiError("Malformed JSON or invalid response from Google API.",
                                         status: http.statusCode, kind: .permanent)
                }
                return object
            }

            let payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let kind = Self.classify(status: http.statusCode, payload: payload)
            let message = Self.message(status: http.statusCode, payload: payload)
            let detail = Self.reasonDetail(payload)
            let retryAfter = Self.retryAfterMs(http.value(forHTTPHeaderField: "Retry-After"))

            if kind == .auth, !authRetried {
                authRetried = true
                do {
                    token = try await GoogleCalendarService.forceRefresh(credentials: credentials)
                    continue
                } catch {
                    throw GoogleApiError(message, status: http.statusCode, kind: .auth, detail: detail)
                }
            }

            if kind == .transient || kind == .rateLimit {
                let wrapped = GoogleApiError(message, status: http.statusCode, kind: kind,
                                             retryAfterMs: retryAfter, detail: detail)
                lastError = wrapped
                attempt += 1
                if attempt >= maxAttempts { throw wrapped }
                await sleepFn(backoffMs(attempt: attempt, retryAfterMs: retryAfter))
                continue
            }

            throw GoogleApiError(message, status: http.statusCode, kind: kind, detail: detail)
        }

        throw lastError ?? GoogleApiError("Google request failed after retries.", status: 0, kind: .transient)
    }

    private func accessToken() async throws -> String {
        if token.expiresAt.timeIntervalSinceNow > 60 { return token.accessToken }
        do {
            token = try await GoogleCalendarService.validToken(credentials: credentials)
        } catch {
            // Surface token-refresh failures as auth errors so the engine stops
            // the run instead of marking queued operations permanent.
            throw GoogleApiError(error.localizedDescription, status: 401, kind: .auth)
        }
        return token.accessToken
    }

    private func backoffMs(attempt: Int, retryAfterMs: Int?) -> Double {
        if let retryAfterMs { return Double(max(0, retryAfterMs)) }
        return min(baseDelayMs * pow(2, Double(max(0, attempt - 1))), 10_000)
    }

    private func encode(_ body: GoogleEventBody) throws -> Data {
        do {
            return try JSONEncoder().encode(body)
        } catch {
            throw GoogleApiError("Could not encode the calendar event.", status: 0, kind: .permanent)
        }
    }

    private func resource(from row: [String: Any]) throws -> GoogleEventResource {
        let data: Data
        do {
            data = try JSONSerialization.data(withJSONObject: row)
        } catch {
            throw GoogleApiError("Malformed event from Google API.", status: 0, kind: .permanent)
        }
        do {
            var event = try JSONDecoder().decode(GoogleEventResource.self, from: data)
            event.rawJSON = String(data: data, encoding: .utf8)
            return event
        } catch {
            throw GoogleApiError("Malformed event from Google API.", status: 0, kind: .permanent)
        }
    }

    // MARK: Error classification

    static func classify(status: Int, payload: [String: Any]?) -> GoogleApiError.Kind {
        if status == 401 { return .auth }
        if status == 403 {
            let reasons = reasonList(payload)
            if reasons.contains(where: { ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"].contains($0) }) {
                return .rateLimit
            }
            // Re-authenticating cannot enable a disabled Calendar API.
            if reasons.contains("accessNotConfigured") { return .permanent }
            return .auth
        }
        if status == 404 { return .notFound }
        if status == 410 { return .gone }
        if status == 412 { return .conflict }
        if status == 429 { return .rateLimit }
        if status >= 500 { return .transient }
        return .permanent
    }

    private static func reasonList(_ payload: [String: Any]?) -> [String] {
        guard let error = payload?["error"] as? [String: Any],
              let errors = error["errors"] as? [[String: Any]] else { return [] }
        return errors.compactMap { $0["reason"] as? String }
    }

    private static func reasonDetail(_ payload: [String: Any]?) -> String? {
        let reasons = reasonList(payload)
        return reasons.isEmpty ? nil : reasons.joined(separator: ",")
    }

    private static func message(status: Int, payload: [String: Any]?) -> String {
        if let error = payload?["error"] as? [String: Any],
           let message = error["message"] as? String, !message.isEmpty {
            return message
        }
        if let message = payload?["error_description"] as? String, !message.isEmpty { return message }
        return "HTTP \(status)"
    }

    /// `Retry-After` is either delta-seconds or an HTTP date.
    private static func retryAfterMs(_ raw: String?) -> Int? {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        if let seconds = Double(raw) { return Int(max(0, seconds) * 1000) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "GMT")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        guard let date = formatter.date(from: raw) else { return nil }
        return Int(max(0, date.timeIntervalSinceNow) * 1000)
    }
}
