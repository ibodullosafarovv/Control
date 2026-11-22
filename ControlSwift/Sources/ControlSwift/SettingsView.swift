import SwiftUI
import AppKit
import ControlCore

struct SettingsContentHeightKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private enum SettingsTab: String, CaseIterable, Identifiable {
    case general, appearance, integrations, automation, data
    var id: String { rawValue }
    var title: String {
        switch self {
        case .general: return "General"
        case .appearance: return "Appearance"
        case .integrations: return "Integrations"
        case .automation: return "Automation"
        case .data: return "Data"
        }
    }
    var icon: String {
        switch self {
        case .general: return "slider.horizontal.3"
        case .appearance: return "paintpalette"
        case .integrations: return "link"
        case .automation: return "bolt"
        case .data: return "externaldrive"
        }
    }
}

private enum IntegrationTab: String, CaseIterable, Identifiable {
    case calendar, obsidian
    var id: String { rawValue }
    var title: String { self == .calendar ? "Google Calendar" : "Obsidian" }
}

struct SettingsView: View {
    var onBack: (() -> Void)? = nil
    @EnvironmentObject private var store: ControlStore
    @Environment(\.dismiss) private var dismiss

    @State private var tab: SettingsTab = .general
    @State private var integrationTab: IntegrationTab = .calendar
    @State private var clientID = ""
    @State private var clientSecret = ""
    @State private var confirmGoogleDisconnect = false
    @State private var removeRemoteOnDisconnect = false

    private var theme: Theme { store.theme }

    private var settings: Binding<UserSettings> {
        Binding(get: { store.data.settings }, set: { store.data.settings = $0 })
    }

    private var obsidian: Binding<ObsidianConfig> {
        Binding(
            get: { store.data.settings.obsidian ?? ObsidianConfig() },
            set: { store.data.settings.obsidian = $0 }
        )
    }

    private var google: Binding<GoogleCalendarConfig> {
        Binding(
            get: { store.data.settings.googleCalendar },
            set: { store.data.settings.googleCalendar = $0 }
        )
    }

    private var autoExecute: Binding<AutoExecuteConfig> {
        Binding(
            get: { store.data.settings.autoExecute ?? AutoExecuteConfig(enabled: true, notifyLeadMinutes: 5) },
            set: { store.data.settings.autoExecute = $0 }
        )
    }

    private var activityTracking: Binding<ActivityTrackingConfig> {
        Binding(
            get: { store.data.settings.activityTracking ?? ActivityTrackingConfig() },
            set: { store.data.settings.activityTracking = $0 }
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header
                HStack(alignment: .top, spacing: 24) {
                    sidebar
                    content.frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(32)
            .background(GeometryReader { geometry in
                Color.clear.preference(key: SettingsContentHeightKey.self, value: geometry.size.height)
            })
            .frame(maxWidth: 1024, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(theme.bgCard)
        .environment(\.theme, theme)
        .preferredColorScheme(theme.isDark ? .dark : .light)
        .onAppear {
            clientID = store.data.settings.googleCalendar.clientId ?? ""
            clientSecret = store.data.settings.googleCalendar.clientSecret ?? ""
        }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(SettingsTab.allCases) { item in
                Button { tab = item } label: {
                    Text(item.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(tab == item ? theme.accentText : theme.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(tab == item ? theme.accent : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }.buttonStyle(.plain)
            }
        }
        .padding(4)
        .frame(width: 150)
        .background(theme.bgCard)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button { if let onBack { onBack() } else { dismiss() } } label: {
                ReactIcon(name: "arrow-left", size: 16)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(theme.textSecondary)
                    .frame(width: 34, height: 34)
                    .background(theme.bgCard)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }.buttonStyle(.plain).keyboardShortcut(.escape, modifiers: [])
            Text("Settings").font(.system(size: 24, weight: .bold)).foregroundStyle(theme.textPrimary)
            Spacer()
        }
        .padding(.bottom, 24)
        .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
    }

    @ViewBuilder
    private var content: some View {
        switch tab {
        case .general: generalTab
        case .appearance: appearanceTab
        case .integrations: integrationsTab
        case .automation: automationTab
        case .data: dataTab
        }
    }

    // MARK: - General

    private var generalTab: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 8) {
                ReactIcon(name: "power", size: 16)
                Text("Launch at macOS login").font(.system(size: 12))
                Button { store.setLaunchAtLogin(!store.data.settings.launchAtLogin) } label: {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(store.data.settings.launchAtLogin ? Color(hex: "#0ea5e9") : Color.clear)
                        .frame(width: 13, height: 13)
                        .overlay(RoundedRectangle(cornerRadius: 2).stroke(store.data.settings.launchAtLogin ? Color(hex: "#0ea5e9") : theme.textMuted, lineWidth: 1))
                        .overlay {
                            if store.data.settings.launchAtLogin {
                                Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
                            }
                        }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Launch at macOS login")
                .accessibilityValue(store.data.settings.launchAtLogin ? "On" : "Off")
                Spacer()
            }
            .foregroundStyle(theme.textPrimary).padding(16)
            .background(theme.bgCard)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))
        }
    }

    private var additionalGeneralSettings: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Profile", subtitle: "Used in greetings across the app.")
                    HStack(spacing: 12) {
                        FieldLabel(text: "Your name")
                            .frame(width: 90, alignment: .leading)
                        ThemedField(placeholder: "Name", text: settings.userName)
                    }
                    HStack(spacing: 12) {
                        FieldLabel(text: "Default mode")
                            .frame(width: 90, alignment: .leading)
                        Picker("", selection: settings.defaultModeId) {
                            ForEach(store.data.modes) { mode in
                                Text(mode.name).tag(mode.id)
                            }
                        }
                        .labelsHidden()
                        .frame(maxWidth: 240)
                    }
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("Daily goal", subtitle: "\(Format.hoursMinutes(store.data.settings.dailyGoalMinutes)) of focused work per day.")
                    Slider(value: Binding(
                        get: { Double(store.data.settings.dailyGoalMinutes) },
                        set: { store.setDailyGoal(Int($0.rounded())) }
                    ), in: 15...600, step: 15)
                    .tint(theme.accent)
                    HStack {
                        Text("15m").font(.system(size: 9, design: .monospaced)).foregroundStyle(theme.textMuted)
                        Spacer()
                        Text("10h").font(.system(size: 9, design: .monospaced)).foregroundStyle(theme.textMuted)
                    }
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Startup & sound")
                    ToggleRow(title: "Launch at login",
                              detail: "Open Control automatically when you sign in.",
                              isOn: Binding(get: { store.data.settings.launchAtLogin },
                                            set: { store.setLaunchAtLogin($0) }))
                    Divider().overlay(theme.border)
                    ToggleRow(title: "Session sounds",
                              detail: "Play a chime when a block or break ends.",
                              isOn: settings.soundEnabled)
                    if store.data.settings.soundEnabled {
                        HStack(spacing: 10) {
                            Image(systemName: "speaker.wave.1")
                                .font(.system(size: 11))
                                .foregroundStyle(theme.textMuted)
                            Slider(value: settings.soundVolume, in: 0...1)
                                .tint(theme.accent)
                            Image(systemName: "speaker.wave.3")
                                .font(.system(size: 11))
                                .foregroundStyle(theme.textMuted)
                            Button {
                                NSSound(named: "Glass")?.play()
                            } label: {
                                Label("Test", systemImage: "play.fill")
                            }
                            .buttonStyle(QuietButtonStyle())
                        }
                    }
                    Divider().overlay(theme.border)
                    ToggleRow(title: "Auto-start breaks",
                              detail: "Begin the break automatically after a work block.",
                              isOn: settings.autoStartBreaks)
                    ToggleRow(title: "Auto-start next work block",
                              detail: "Continue into the next cycle without pressing start.",
                              isOn: settings.autoStartWork)
                }
            }

            blockingCard
        }
    }

    private var blockingCard: some View {
        GlassCard {
            VStack(alignment: .leading, spacing: 14) {
                SectionHeader("Shield & website blocking") {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(store.blockingStatus.active ? theme.success : theme.textMuted)
                            .frame(width: 6, height: 6)
                        Text(store.blockingStatus.label)
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .foregroundStyle(theme.textSecondary)
                    }
                }

                ToggleRow(title: "Enable blocking during work",
                          detail: "Apply each mode's website and app restrictions while the timer runs.",
                          isOn: settings.blockingEnabled)

                HStack(spacing: 12) {
                    FieldLabel(text: "Strategy")
                        .frame(width: 90, alignment: .leading)
                    Picker("", selection: settings.blockingStrategy) {
                        Text("Dynamic hosts (native)").tag("dynamic_hosts")
                        Text("SelfControl").tag("selfcontrol")
                        Text("None").tag("none")
                    }
                    .labelsHidden()
                    .frame(maxWidth: 240)
                }

                Divider().overlay(theme.border)

                HStack(spacing: 10) {
                    Image(systemName: store.helperInstalled ? "checkmark.seal.fill" : "exclamationmark.triangle")
                        .font(.system(size: 14))
                        .foregroundStyle(store.helperInstalled ? theme.success : theme.warning)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(store.helperInstalled ? "Privileged website helper installed" : "Privileged website helper is not installed")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(theme.textPrimary)
                        Text("The helper edits /etc/hosts for reliable blocking and restores it automatically. App blocking works without it.")
                            .font(.system(size: 10.5))
                            .foregroundStyle(theme.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    Button {
                        store.manageHelper(install: !store.helperInstalled)
                    } label: {
                        Label(store.helperInstalled ? "Remove" : "Install", systemImage: store.helperInstalled ? "trash" : "lock.shield")
                    }
                    .buttonStyle(store.helperInstalled ? AnyButtonStyle(QuietButtonStyle()) : AnyButtonStyle(PrimaryButtonStyle()))
                    .disabled(store.activeSession != nil)
                }

                if let error = store.blockingStatus.error {
                    Text(error)
                        .font(.system(size: 10.5))
                        .foregroundStyle(theme.warning)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    // MARK: - Appearance

    private var appearanceTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Themes", subtitle: "\(Themes.all.count) hand-tuned light and dark palettes.")
                    themeGrid(title: "LIGHT", themes: Themes.all.filter { !$0.isDark })
                    themeGrid(title: "DARK", themes: Themes.all.filter(\.isDark))
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Accessibility")
                    ToggleRow(title: "Reduce animations & motion",
                              detail: "Disable motion blur and animated transitions.",
                              isOn: settings.reducedMotion)
                    Divider().overlay(theme.border)
                    ToggleRow(title: "Dyslexia-friendly typography",
                              detail: "Use a high-legibility typeface for easier reading.",
                              isOn: settings.dyslexicFont)
                }
            }
        }
    }

    private func themeGrid(title: String, themes: [Theme]) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(.system(size: 9, weight: .bold, design: .monospaced))
                .tracking(0.9)
                .foregroundStyle(theme.textMuted)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 132), spacing: 8)], spacing: 8) {
                ForEach(themes) { item in
                    let selected = store.data.settings.theme == item.id
                    Button {
                        store.setTheme(item.id)
                    } label: {
                        VStack(alignment: .leading, spacing: 7) {
                            HStack(spacing: 5) {
                                Text(item.name)
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(item.textPrimary)
                                    .lineLimit(1)
                                Spacer(minLength: 2)
                                if selected {
                                    Image(systemName: "checkmark.circle.fill")
                                        .font(.system(size: 10))
                                        .foregroundStyle(item.accent)
                                }
                            }
                            HStack(spacing: 4) {
                                swatch(item.bgPrimary)
                                swatch(item.bgCard)
                                swatch(item.accent)
                                swatch(item.success)
                                Spacer()
                                Text(item.isDark ? "Dark" : "Light")
                                    .font(.system(size: 8.5, design: .monospaced))
                                    .foregroundStyle(item.textMuted)
                            }
                        }
                        .padding(10)
                        .background(item.bgPrimary)
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .stroke(selected ? item.accent : Color.black.opacity(0.12), lineWidth: selected ? 2 : 1))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func swatch(_ color: Color) -> some View {
        RoundedRectangle(cornerRadius: 2, style: .continuous)
            .fill(color)
            .frame(width: 14, height: 8)
            .overlay(RoundedRectangle(cornerRadius: 2).stroke(Color.primary.opacity(0.1), lineWidth: 0.5))
    }

    // MARK: - Integrations

    private var integrationsTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 6) {
                ForEach(IntegrationTab.allCases) { item in
                    Button {
                        integrationTab = item
                    } label: {
                        Text(item.title)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(integrationTab == item ? theme.accentText : theme.textSecondary)
                            .padding(.horizontal, 13)
                            .padding(.vertical, 7)
                            .background(integrationTab == item ? theme.accent : theme.bgSecondary.opacity(0.6))
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }

            if integrationTab == .calendar {
                calendarCard
            } else {
                obsidianCard
            }
        }
    }

    private var calendarCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("Google Calendar two-way sync") {
                        TagChip(text: store.data.settings.googleCalendar.connected ? "Connected" : "Not connected",
                                color: store.data.settings.googleCalendar.connected ? theme.success : theme.textMuted)
                    }

                    if store.data.settings.googleCalendar.connected {
                        HStack(spacing: 8) {
                            Image(systemName: "person.crop.circle.badge.checkmark")
                                .foregroundStyle(theme.success)
                            Text(store.data.settings.googleCalendar.userEmail ?? "Google account")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(theme.textPrimary)
                            Spacer()
                            if let last = store.data.settings.googleCalendar.lastSyncedAt {
                                Text("Synced \(Format.relative(last))")
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(theme.textMuted)
                            }
                        }

                        HStack(spacing: 8) {
                            Button {
                                store.syncGoogle()
                            } label: {
                                Label(store.googleBusy ? "Syncing…" : "Sync now", systemImage: "arrow.triangle.2.circlepath")
                            }
                            .buttonStyle(PrimaryButtonStyle())
                            .disabled(store.googleBusy)

                            Button {
                                store.copyGoogleDiagnostics()
                            } label: {
                                Label("Copy diagnostics", systemImage: "doc.on.doc")
                            }
                            .buttonStyle(QuietButtonStyle())

                            Button {
                                removeRemoteOnDisconnect = false
                                confirmGoogleDisconnect = true
                            } label: {
                                Label("Disconnect", systemImage: "link.badge.minus")
                            }
                            .buttonStyle(QuietButtonStyle())
                            .disabled(store.googleBusy)
                        }

                        if store.googleNeedsReauth {
                            VStack(alignment: .leading, spacing: 8) {
                                Label("Authorization expired", systemImage: "exclamationmark.triangle.fill")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(theme.warning)
                                Text("Reconnect to keep syncing. Your planner data and mappings are kept.")
                                    .font(.system(size: 11))
                                    .foregroundStyle(theme.textSecondary)
                                    .fixedSize(horizontal: false, vertical: true)
                                HStack(spacing: 8) {
                                    Button {
                                        store.connectGoogle()
                                    } label: {
                                        Label(store.googleBusy ? "Waiting…" : "Reconnect", systemImage: "arrow.clockwise")
                                    }
                                    .buttonStyle(PrimaryButtonStyle())
                                    .disabled(store.googleBusy)
                                }
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(theme.warning.opacity(0.12))
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(theme.warning.opacity(0.35), lineWidth: 1)
                            )
                        }

                        if confirmGoogleDisconnect {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Disconnect Google Calendar?")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(theme.warning)
                                Text("Planner data stays. Choose whether Control's Google events are removed too.")
                                    .font(.system(size: 11))
                                    .foregroundStyle(theme.textSecondary)
                                    .fixedSize(horizontal: false, vertical: true)
                                Toggle("Also remove synced events from Google Calendar",
                                       isOn: $removeRemoteOnDisconnect)
                                    .toggleStyle(.checkbox)
                                    .font(.system(size: 11))
                                HStack(spacing: 8) {
                                    Button {
                                        store.disconnectGoogle(removeSyncedEvents: removeRemoteOnDisconnect)
                                        confirmGoogleDisconnect = false
                                        removeRemoteOnDisconnect = false
                                    } label: {
                                        Label(store.googleBusy ? "Disconnecting…" : "Confirm", systemImage: "trash")
                                    }
                                    .buttonStyle(PrimaryButtonStyle())
                                    .disabled(store.googleBusy)

                                    Button("Cancel") {
                                        confirmGoogleDisconnect = false
                                        removeRemoteOnDisconnect = false
                                    }
                                    .buttonStyle(QuietButtonStyle())
                                }
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(theme.warning.opacity(0.10))
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(theme.warning.opacity(0.30), lineWidth: 1)
                            )
                        }
                    } else {
                        Text("Connect a Google account to import events into your planner and push planned blocks back to your calendar.")
                            .font(.system(size: 11))
                            .foregroundStyle(theme.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if let message = store.googleMessage {
                        Text(message)
                            .font(.system(size: 10.5))
                            .foregroundStyle(theme.textSecondary)
                    }

                    if let state = store.googleState {
                        googleDetails(state)
                    }

                    Divider().overlay(theme.border)

                    ToggleRow(title: "Auto-sync",
                              detail: "Keep planner and calendar aligned automatically.",
                              isOn: Binding(get: { store.data.settings.googleCalendar.autoSync ?? true },
                                            set: { store.data.settings.googleCalendar.autoSync = $0 }))

                    HStack(spacing: 12) {
                        FieldLabel(text: "Calendar")
                            .frame(width: 90, alignment: .leading)
                        if store.googleCalendars.isEmpty {
                            ThemedField(placeholder: "primary", text: google.calendarId)
                                .frame(maxWidth: 260)
                        } else {
                            Picker("Calendar", selection: Binding(
                                get: {
                                    let id = store.data.settings.googleCalendar.calendarId
                                    return id.isEmpty ? (store.googleCalendars.first(where: { $0.primary })?.id ?? "primary") : id
                                },
                                set: { store.selectGoogleCalendar($0) }
                            )) {
                                ForEach(store.googleCalendars) { calendar in
                                    Text(calendar.primary ? "\(calendar.summary) (primary)" : calendar.summary)
                                        .tag(calendar.id)
                                }
                            }
                            .labelsHidden()
                            .frame(maxWidth: 260, alignment: .leading)
                        }
                        Button {
                            store.loadGoogleCalendars()
                        } label: {
                            Label("Refresh", systemImage: "arrow.clockwise")
                        }
                        .buttonStyle(QuietButtonStyle())
                    }
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("OAuth credentials",
                                  subtitle: "Create a Desktop OAuth client in Google Cloud Console. Stored locally only.")

                    HStack(spacing: 12) {
                        FieldLabel(text: "Client ID")
                            .frame(width: 90, alignment: .leading)
                        ThemedField(placeholder: "xxxxx.apps.googleusercontent.com", text: $clientID)
                    }
                    HStack(spacing: 12) {
                        FieldLabel(text: "Client secret")
                            .frame(width: 90, alignment: .leading)
                        ThemedSecureField(placeholder: "GOCSPX-…", text: $clientSecret)
                    }

                    HStack {
                        Text("You can also provide CONTROL_GOOGLE_CLIENT_ID and CONTROL_GOOGLE_CLIENT_SECRET in the environment.")
                            .font(.system(size: 10))
                            .foregroundStyle(theme.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer()
                        Button {
                            var config = store.data.settings.googleCalendar
                            config.clientId = clientID.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : clientID.trimmingCharacters(in: .whitespacesAndNewlines)
                            config.clientSecret = clientSecret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : clientSecret.trimmingCharacters(in: .whitespacesAndNewlines)
                            store.data.settings.googleCalendar = config
                            store.saveNow()
                            store.toast = "Google credentials saved."
                        } label: {
                            Label("Save credentials", systemImage: "checkmark")
                        }
                        .buttonStyle(QuietButtonStyle())

                        Button {
                            var config = store.data.settings.googleCalendar
                            let id = clientID.trimmingCharacters(in: .whitespacesAndNewlines)
                            let secret = clientSecret.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !id.isEmpty { config.clientId = id }
                            if !secret.isEmpty { config.clientSecret = secret }
                            store.data.settings.googleCalendar = config
                            store.connectGoogle()
                        } label: {
                            Label(store.googleBusy ? "Waiting…" : "Connect", systemImage: "link")
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(store.googleBusy)
                    }
                }
            }
        }
        .onAppear {
            if store.data.settings.googleCalendar.connected, store.googleCalendars.isEmpty {
                store.loadGoogleCalendars()
            }
        }
    }

    private func googleDetails(_ state: SyncState) -> some View {
        let pending = state.ops.filter { $0.permanent != true }.count
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Label("\(state.counters.imported) imported", systemImage: "arrow.down.circle")
                Label("\(state.counters.pushed) pushed", systemImage: "arrow.up.circle")
                if state.counters.conflicts > 0 {
                    Label("\(state.counters.conflicts) conflicts", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(theme.warning)
                }
                if pending > 0 {
                    Label("\(pending) pending", systemImage: "clock.arrow.circlepath")
                        .foregroundStyle(theme.warning)
                }
            }
            .font(.system(size: 10))
            .foregroundStyle(theme.textMuted)

            if let full = state.lastFullSyncAt, let date = GoogleSyncTime.parseISO(full) {
                Text("Last full sync \(Format.relative(date))")
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }

            if let error = state.lastError, !error.isEmpty {
                Text(error)
                    .font(.system(size: 10))
                    .foregroundStyle(theme.warning)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var obsidianCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Obsidian task & note sync") {
                        TagChip(text: store.data.settings.obsidian?.enabled == true && store.data.settings.obsidian?.vaultPath.isEmpty == false ? "Enabled" : "Not connected",
                                color: store.data.settings.obsidian?.enabled == true ? theme.success : theme.textMuted)
                    }

                    ToggleRow(title: "Enable Obsidian sync",
                              detail: "Write Obsidian-compatible Markdown tasks and notes into a vault.",
                              isOn: obsidian.enabled)

                    if store.data.settings.obsidian?.enabled == true {
                        HStack(spacing: 8) {
                            Text(store.data.settings.obsidian?.vaultPath.isEmpty == false
                                 ? store.data.settings.obsidian!.vaultPath
                                 : "No vault selected")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(store.data.settings.obsidian?.vaultPath.isEmpty == false ? theme.textPrimary : theme.textMuted)
                                .lineLimit(1)
                                .truncationMode(.middle)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(theme.bgSecondary.opacity(0.6))
                                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))

                            Button {
                                chooseVault()
                            } label: {
                                Label("Choose…", systemImage: "folder")
                            }
                            .buttonStyle(QuietButtonStyle())

                            if store.data.settings.obsidian?.vaultPath.isEmpty == false {
                                Button {
                                    let path = store.data.settings.obsidian?.vaultPath ?? ""
                                    NSWorkspace.shared.selectFile(nil, inFileViewerRootedAtPath: path)
                                } label: {
                                    Label("Reveal", systemImage: "arrow.up.forward.square")
                                }
                                .buttonStyle(QuietButtonStyle())
                            }
                        }

                        HStack(spacing: 12) {
                            FieldLabel(text: "Subfolder")
                                .frame(width: 90, alignment: .leading)
                            ThemedField(placeholder: "Tasks", text: obsidian.folderName)
                                .frame(maxWidth: 220)
                        }

                        HStack(spacing: 12) {
                            FieldLabel(text: "File layout")
                                .frame(width: 90, alignment: .leading)
                            Picker("", selection: obsidian.syncFormat) {
                                Text("Both (individual + index)").tag("both")
                                Text("Individual notes").tag("individual")
                                Text("Single backlog").tag("consolidated")
                            }
                            .labelsHidden()
                            .frame(maxWidth: 260)
                        }

                        Divider().overlay(theme.border)
                        ToggleRow(title: "Live auto-sync",
                                  detail: "Sync automatically when tasks are added, edited, or completed.",
                                  isOn: obsidian.autoSync)
                        ToggleRow(title: "Include completed tasks",
                                  detail: "Keep completed items checked in Obsidian.",
                                  isOn: obsidian.includeCompleted)

                        HStack(spacing: 8) {
                            Button {
                                store.syncObsidian()
                            } label: {
                                Label("Sync tasks now", systemImage: "arrow.triangle.2.circlepath")
                            }
                            .buttonStyle(PrimaryButtonStyle())
                            .disabled(store.data.settings.obsidian?.vaultPath.isEmpty != false)

                            Button {
                                store.importObsidianTasks()
                            } label: {
                                Label("Import tasks", systemImage: "square.and.arrow.down")
                            }
                            .buttonStyle(QuietButtonStyle())

                            Button {
                                store.exportNotesToObsidian()
                            } label: {
                                Label("Export notes", systemImage: "note.text")
                            }
                            .buttonStyle(QuietButtonStyle())
                        }

                        if let last = store.data.settings.obsidian?.lastSyncedAt {
                            Text("Last synced \(Format.relative(last))")
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundStyle(theme.textMuted)
                        }
                        if let message = store.obsidianMessage {
                            Text(message)
                                .font(.system(size: 10.5))
                                .foregroundStyle(theme.textSecondary)
                        }
                    }
                }
            }
        }
    }

    private func chooseVault() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Use Vault"
        panel.message = "Choose your Obsidian vault folder."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        var config = store.data.settings.obsidian ?? ObsidianConfig()
        config.vaultPath = url.path
        config.enabled = true
        store.data.settings.obsidian = config
    }

    // MARK: - Automation

    private var automationTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Start planned sessions automatically",
                                  subtitle: "Control can start timers and blocking when a planned block begins.")
                    ToggleRow(title: "Auto-execute the planner",
                              detail: "Runs while Control is open, even when minimized. Manual sessions take priority.",
                              isOn: autoExecute.enabled)

                    if store.data.settings.autoExecute?.enabled ?? true {
                        HStack(spacing: 10) {
                            Image(systemName: "bell")
                                .font(.system(size: 11))
                                .foregroundStyle(theme.warning)
                            Text("Remind me")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(theme.textPrimary)
                            Stepper(value: autoExecute.notifyLeadMinutes, in: 1...120, step: 1) {
                                Text("\(store.data.settings.autoExecute?.notifyLeadMinutes ?? 5) min before")
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(theme.textSecondary)
                            }
                        }
                        Text("Starts more than 10 minutes late are skipped. Notifications are delivered through macOS.")
                            .font(.system(size: 10.5))
                            .foregroundStyle(theme.textMuted)
                    }
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 14) {
                    SectionHeader("Activity tracking",
                                  subtitle: "Record which apps are in front during a session for the distraction autopsy.")
                    ToggleRow(title: "Track app activity",
                              detail: "Uses the frontmost application name at a low sampling rate. Never records window contents.",
                              isOn: activityTracking.enabled)
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("Session defaults")
                    ToggleRow(title: "Start work automatically",
                              detail: "After a break ends, begin the next work block.",
                              isOn: settings.autoStartWork)
                    ToggleRow(title: "Start breaks automatically",
                              detail: "After a work block ends, begin the break.",
                              isOn: settings.autoStartBreaks)
                }
            }
        }
    }

    // MARK: - Data

    private var dataTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassCard {
                VStack(alignment: .leading, spacing: 16) {
                    SectionHeader("Backup and restore",
                                  subtitle: "Export your Control data as a JSON backup, or restore from a previous backup.")
                    HStack(spacing: 12) {
                        Button { store.exportBackup() } label: {
                            Label("Export backup", systemImage: "square.and.arrow.down")
                        }
                        Button { store.importBackup() } label: {
                            Label("Restore backup", systemImage: "square.and.arrow.up")
                        }
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(theme.textSecondary)
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("React interchange",
                                  subtitle: "Move data between this native build and the React app.")
                    HStack(spacing: 12) {
                        Button { store.importReactSnapshot() } label: {
                            Label("Import React snapshot", systemImage: "arrow.down.doc")
                        }
                        Button { store.exportReactData() } label: {
                            Label("Write React data file", systemImage: "arrow.up.doc")
                        }
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(theme.textSecondary)
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("Calendar files",
                                  subtitle: "Exchange planner entries as iCalendar (.ics) files.")
                    HStack(spacing: 12) {
                        Button { store.importICS() } label: {
                            Label("Import .ics", systemImage: "calendar.badge.plus")
                        }
                        Button { store.exportICS() } label: {
                            Label("Export .ics", systemImage: "calendar.badge.clock")
                        }
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(theme.textSecondary)
                }
            }

            GlassCard {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader("Danger zone",
                                  subtitle: "This replaces every task, mode, note and history record with a fresh workspace.")
                    Button(role: .destructive) { store.resetData() } label: {
                        Label("Reset all data…", systemImage: "trash")
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(theme.danger)
                }
            }
        }
    }

}

// A tiny type-erased ButtonStyle so a conditional can pick between two styles.
private struct AnyButtonStyle: ButtonStyle {
    private let make: (Configuration) -> AnyView
    init<S: ButtonStyle>(_ style: S) {
        make = { configuration in AnyView(style.makeBody(configuration: configuration)) }
    }
    func makeBody(configuration: Configuration) -> some View {
        make(configuration)
    }
}
