import Foundation
import AppKit
import Network
import ControlCore

// MARK: - Public types

struct GoogleCredentials {
    var clientId: String
    var clientSecret: String
}

struct GoogleSyncResult {
    var run: SyncRunResult
    var state: SyncState
}

struct GoogleDisconnectOutcome {
    var removedRemote: Int
    var error: String?
}

/// Thrown when Google authorization expired or was revoked, so the UI can ask
/// the person to reconnect instead of surfacing a generic failure.
struct GoogleAuthRequiredError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct GoogleToken: Codable {
    var accessToken: String
    var refreshToken: String?
    var expiresAt: Date
    var email: String?
}

// MARK: - Service

/// A small, dependency-free Google Calendar OAuth + two-way sync layer.
/// Tokens live beside the native data file and never touch the legacy store.
enum GoogleCalendarService {
    private static let scopes = [
        "https://www.googleapis.com/auth/calendar",
        "https://www.googleapis.com/auth/userinfo.email"
    ].joined(separator: " ")

    // MARK: Credentials

    static func credentials(settings: GoogleCalendarConfig) -> GoogleCredentials? {
        let environment = ProcessInfo.processInfo.environment
        let clientId = (settings.clientId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            ? settings.clientId!
            : environment["CONTROL_GOOGLE_CLIENT_ID"])?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let clientSecret = (settings.clientSecret?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            ? settings.clientSecret!
            : environment["CONTROL_GOOGLE_CLIENT_SECRET"])?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !clientId.isEmpty, !clientSecret.isEmpty else { return nil }
        return GoogleCredentials(clientId: clientId, clientSecret: clientSecret)
    }

    // MARK: Connect

    static func connect(credentials: GoogleCredentials) async throws -> String {
        GoogleDiagnostics.append("connect start", detail: "hasSecret=\(credentials.clientSecret.isEmpty ? "no" : "yes")")
        do {
            let server = try LoopbackOAuthServer()
            let redirect = "http://127.0.0.1:\(server.port)"
            var components = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
            components.queryItems = [
                .init(name: "client_id", value: credentials.clientId),
                .init(name: "redirect_uri", value: redirect),
                .init(name: "response_type", value: "code"),
                .init(name: "scope", value: scopes),
                .init(name: "access_type", value: "offline"),
                .init(name: "prompt", value: "consent"),
                .init(name: "include_granted_scopes", value: "true")
            ]
            guard let url = components.url else {
                throw ControlError.invalid("Could not build the Google authorization URL.")
            }
            guard NSWorkspace.shared.open(url) else {
                throw ControlError.invalid("Could not open your browser for Google authorization.")
            }
            let code = try await server.waitForCode(timeout: 240)
            let token = try await exchange(code: code, redirect: redirect, credentials: credentials)
            let email = try await fetchEmail(accessToken: token.accessToken) ?? "Google Calendar"
            var stored = token
            stored.email = email
            try saveToken(stored)
            GoogleDiagnostics.append("connect ok")
            return email
        } catch {
            GoogleDiagnostics.append("connect fail", detail: "error=\(error.localizedDescription)")
            throw error
        }
    }

    /// Disconnect: optionally deletes every mapped Google event first, revokes
    /// the token, then resets mappings/cursors while keeping the chosen calendar.
    static func disconnect(settings: GoogleCalendarConfig,
                           removeSyncedEvents: Bool) async -> GoogleDisconnectOutcome {
        let stateStore = GoogleSyncStateFile(url: syncStateURL)
        let state = stateStore.load()
        var removed = 0

        if removeSyncedEvents, let credentials = credentials(settings: settings),
           let token = try? loadToken() {
            let api = GoogleApiAdapter(credentials: credentials, token: token)
            for mapping in state.mappings.values {
                do {
                    try await api.deleteEvent(calendarId: mapping.calendarId,
                                              eventId: mapping.googleEventId)
                    removed += 1
                } catch {
                    // Already gone or inaccessible — keep going.
                }
            }
        }

        if let token = try? loadToken() {
            await revoke(token: token.refreshToken ?? token.accessToken)
        }
        try? FileManager.default.removeItem(at: tokenURL)

        var fresh = SyncState()
        fresh.targetCalendarId = state.targetCalendarId
        stateStore.save(fresh)
        GoogleDiagnostics.append("disconnect", detail: "removedRemote=\(removed)")
        return GoogleDisconnectOutcome(removedRemote: removed, error: nil)
    }

    // MARK: Sync

    static func sync(data: ControlData, full: Bool = false,
                     apply: @escaping (GoogleApplyMutations) async -> GoogleApplyResult) async throws -> GoogleSyncResult {
        guard let credentials = credentials(settings: data.settings.googleCalendar) else {
            throw ControlError.invalid("Google OAuth credentials are missing.")
        }
        let configured = data.settings.googleCalendar.calendarId
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let targetCalendar = configured.isEmpty ? "primary" : configured

        let stateStore = GoogleSyncStateFile(url: syncStateURL)
        var state = stateStore.load()
        let stamp = GoogleSyncTime.iso(Date())
        if state.connectedAt == nil { state.connectedAt = stamp }
        state.targetCalendarId = targetCalendar
        if let email = data.settings.googleCalendar.userEmail, !email.isEmpty {
            state.userEmail = email
        }
        stateStore.save(state)

        // Refresh once up front so a missing/revoked refresh token fails with a
        // clear "reconnect" message instead of an engine run full of 401s.
        let initialToken: GoogleToken
        do {
            initialToken = try await validToken(credentials: credentials)
        } catch {
            let message = error.localizedDescription
            GoogleDiagnostics.append("auth lost", detail: "reason=\(message)")
            throw GoogleAuthRequiredError(message: message)
        }
        let mode = data.defaultMode
        let ports = GoogleSyncPorts(
            stateStore: stateStore,
            localData: GoogleLocalDataAdapter(plans: data.plans, apply: apply),
            api: GoogleApiAdapter(credentials: credentials, token: initialToken),
            logger: GoogleConsoleLogger(),
            timeZone: TimeZone.current.identifier,
            getDefaultMode: {
                GoogleDefaultMode(id: mode.id, name: mode.name,
                                  icon: mode.icon ?? "calendar",
                                  color: mode.color ?? "#38bdf8")
            }
        )

        let run = await GoogleSyncEngine(ports: ports).syncOnce(full: full)
        let finalState = stateStore.load()
        if run.errorCode == "auth_required" {
            let message = run.error ?? "Google authorization expired. Reconnect in Settings."
            GoogleDiagnostics.append("auth lost", detail: "reason=\(message)")
            throw GoogleAuthRequiredError(message: message)
        }
        if run.errorCode == "apply_failed" {
            let message = run.error ?? "Could not save the changes received from Google Calendar."
            GoogleDiagnostics.append("apply failed", detail: "error=\(message)")
            throw ControlError.invalid(message)
        }
        return GoogleSyncResult(run: run, state: finalState)
    }

    /// Calendars the connected account can write to (Settings picker).
    static func calendars(settings: GoogleCalendarConfig) async throws -> [GoogleCalendarChoice] {
        guard let credentials = credentials(settings: settings) else {
            throw ControlError.invalid("Google OAuth credentials are missing.")
        }
        let token = try await validToken(credentials: credentials)
        return try await GoogleApiAdapter(credentials: credentials, token: token).listCalendars()
    }

    // MARK: OAuth internals

    static var supportRoot: URL {
        ProcessInfo.processInfo.environment["CONTROL_SWIFT_DATA_DIR"].map {
            URL(fileURLWithPath: $0, isDirectory: true)
        } ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ControlSwift", isDirectory: true)
    }

    private static var tokenURL: URL { supportRoot.appendingPathComponent("google-token.json") }

    /// Durable sync state (mappings, cursors, pending ops, tombstones).
    static var syncStateURL: URL {
        supportRoot
            .appendingPathComponent("google-sync", isDirectory: true)
            .appendingPathComponent("state.json")
    }

    private static func saveToken(_ token: GoogleToken) throws {
        try FileManager.default.createDirectory(at: supportRoot, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(token)
        try data.write(to: tokenURL, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: tokenURL.path)
    }

    /// Best-effort token revocation so a disconnect actually invalidates the grant.
    private static func revoke(token: String) async {
        guard !token.isEmpty,
              let url = URL(string: "https://oauth2.googleapis.com/revoke") else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(form(["token": token]).utf8)
        _ = try? await URLSession.shared.data(for: request)
    }

    private static func loadToken() throws -> GoogleToken {
        guard FileManager.default.fileExists(atPath: tokenURL.path) else {
            throw ControlError.invalid("Connect Google Calendar first.")
        }
        return try JSONDecoder().decode(GoogleToken.self, from: Data(contentsOf: tokenURL))
    }

    static func validToken(credentials: GoogleCredentials) async throws -> GoogleToken {
        var token = try loadToken()
        if token.expiresAt.timeIntervalSinceNow > 60 { return token }
        guard let refresh = token.refreshToken, !refresh.isEmpty else {
            throw ControlError.invalid("Google authorization expired. Reconnect in Settings.")
        }
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let body = [
            "client_id": credentials.clientId,
            "client_secret": credentials.clientSecret,
            "refresh_token": refresh,
            "grant_type": "refresh_token"
        ]
        request.httpBody = Data(form(body).utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        try check(response: response, data: data)
        let payload = try json(data)
        guard let access = payload["access_token"] as? String else {
            throw ControlError.invalid("Google did not return an access token.")
        }
        let lifetime = (payload["expires_in"] as? Double) ?? 3500
        token.accessToken = access
        token.expiresAt = Date().addingTimeInterval(lifetime - 60)
        if let newRefresh = payload["refresh_token"] as? String, !newRefresh.isEmpty {
            token.refreshToken = newRefresh
        }
        try saveToken(token)
        return token
    }

    private static func exchange(code: String, redirect: String, credentials: GoogleCredentials) async throws -> GoogleToken {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(form([
            "code": code,
            "client_id": credentials.clientId,
            "client_secret": credentials.clientSecret,
            "redirect_uri": redirect,
            "grant_type": "authorization_code"
        ]).utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        try check(response: response, data: data)
        let payload = try json(data)
        guard let access = payload["access_token"] as? String else {
            throw ControlError.invalid("Google did not return an access token.")
        }
        let lifetime = (payload["expires_in"] as? Double) ?? 3500
        return GoogleToken(accessToken: access,
                           refreshToken: payload["refresh_token"] as? String,
                           expiresAt: Date().addingTimeInterval(lifetime - 60),
                           email: nil)
    }

    private static func fetchEmail(accessToken: String) async throws -> String? {
        var request = URLRequest(url: URL(string: "https://www.googleapis.com/oauth2/v2/userinfo")!)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
        return (try? json(data))?["email"] as? String
    }

    static func forceRefresh(credentials: GoogleCredentials) async throws -> GoogleToken {
        guard var token = try? loadToken() else { throw ControlError.invalid("Connect Google Calendar first.") }
        token.expiresAt = .distantPast
        try saveToken(token)
        return try await validToken(credentials: credentials)
    }

    // MARK: Helpers

    private static func form(_ values: [String: String]) -> String {
        values.map { key, value in
            let encoded = value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? value
            return "\(key)=\(encoded)"
        }.joined(separator: "&")
    }

    private static func json(_ data: Data) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ControlError.invalid("Google returned an unreadable response.")
        }
        return object
    }

    private static func check(response: URLResponse, data: Data) throws {
        guard let http = response as? HTTPURLResponse else { return }
        guard (200..<300).contains(http.statusCode) else {
            let payload = (try? json(data)) ?? [:]
            let message = (payload["error_description"] as? String)
                ?? ((payload["error"] as? [String: Any])?["message"] as? String)
                ?? (payload["error"] as? String)
                ?? "HTTP \(http.statusCode)"
            throw ControlError.invalid(message)
        }
    }
}

// MARK: - Loopback OAuth server

private final class LoopbackOAuthServer {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "com.control.swift.oauth")
    private let lock = NSLock()
    private var continuation: CheckedContinuation<String, Error>?
    let port: UInt16

    init() throws {
        var chosen: NWListener?
        var chosenPort: UInt16 = 0
        for _ in 0..<24 {
            let candidate = UInt16.random(in: 53682...53780)
            guard let endpoint = NWEndpoint.Port(rawValue: candidate) else { continue }
            if let listener = try? NWListener(using: .tcp, on: endpoint) {
                chosen = listener
                chosenPort = candidate
                break
            }
        }
        guard let listener = chosen else {
            throw ControlError.invalid("No local port is available for Google authorization.")
        }
        self.listener = listener
        self.port = chosenPort
    }

    func waitForCode(timeout: TimeInterval) async throws -> String {
        try await withThrowingTaskGroup(of: String.self) { group in
            group.addTask { try await self.wait() }
            group.addTask {
                try await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
                self.finish(.failure(ControlError.invalid("Google authorization timed out.")))
                throw ControlError.invalid("Google authorization timed out.")
            }
            guard let value = try await group.next() else {
                throw ControlError.invalid("Google authorization was cancelled.")
            }
            group.cancelAll()
            return value
        }
    }

    private func wait() async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            lock.lock()
            self.continuation = continuation
            lock.unlock()
            listener.newConnectionHandler = { [weak self] connection in
                self?.handle(connection)
            }
            listener.stateUpdateHandler = { [weak self] state in
                if case .failed(let error) = state {
                    self?.finish(.failure(error))
                }
            }
            listener.start(queue: queue)
        }
    }

    private func handle(_ connection: NWConnection) {
        connection.start(queue: queue)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, _, error in
            guard let self else { connection.cancel(); return }
            if let error {
                connection.cancel()
                self.finish(.failure(error))
                return
            }
            guard let data, let text = String(data: data, encoding: .utf8),
                  let requestLine = text.components(separatedBy: "\r\n").first,
                  let target = requestLine.split(separator: " ").dropFirst().first,
                  let components = URLComponents(string: "http://127.0.0.1\(target)") else {
                connection.cancel()
                self.finish(.failure(ControlError.invalid("Google returned an invalid authorization response.")))
                return
            }
            let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })
            let html: String
            let result: Result<String, Error>
            if let code = query["code"], !code.isEmpty {
                html = "<html><body style='font-family:-apple-system;padding:40px'><h2>Control is connected.</h2><p>You can close this tab and return to the app.</p></body></html>"
                result = .success(code)
            } else {
                let message = query["error_description"] ?? query["error"] ?? "Authorization was cancelled."
                html = "<html><body style='font-family:-apple-system;padding:40px'><h2>Authorization did not complete.</h2><p>\(message)</p></body></html>"
                result = .failure(ControlError.invalid(message))
            }
            let response = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(html.utf8.count)\r\nConnection: close\r\n\r\n\(html)"
            connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in
                connection.cancel()
                self.finish(result)
            })
        }
    }

    private func finish(_ result: Result<String, Error>) {
        lock.lock()
        let continuation = self.continuation
        self.continuation = nil
        lock.unlock()
        listener.cancel()
        continuation?.resume(with: result)
    }
}
