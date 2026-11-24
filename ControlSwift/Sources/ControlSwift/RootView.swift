import SwiftUI
import AppKit
import ControlCore

struct RootView: View {
    @EnvironmentObject private var store: ControlStore

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @StateObject private var quickCaptureWindow = QuickCaptureWindowController()
    @State private var settingsContentHeight: CGFloat = 362

    private var theme: Theme { store.theme }

    private var reduceMotion: Bool { systemReduceMotion || store.data.settings.reducedMotion }

    var body: some View {
        ZStack {
            theme.bgPrimary.ignoresSafeArea()

            if !store.showIntroduction {
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .safeAreaInset(edge: .top, spacing: 0) {
                        ControlHeader()
                    }
                    .transition(.opacity)
            } else {
                SetupWizard()
                    .transition(.opacity.combined(with: .scale(scale: 0.98)))
            }

            if store.showSettings {
                GeometryReader { geometry in
                    ZStack {
                        Color.black.opacity(0.35)
                            .ignoresSafeArea()
                            .onTapGesture { store.showSettings = false }
                        SettingsView(onBack: { store.showSettings = false })
                            .onPreferenceChange(SettingsContentHeightKey.self) { height in
                                if height > 0 { settingsContentHeight = height }
                            }
                            .frame(width: min(860, geometry.size.width - 48),
                                   height: min(settingsContentHeight, min(900, geometry.size.height * 0.85)))
                            .background(theme.bgCard)
                            .clipShape(RoundedRectangle(cornerRadius: 24))
                            .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border, lineWidth: 1))
                            .shadow(color: .black.opacity(0.25), radius: 35, y: 24)
                    }
                    .frame(width: geometry.size.width, height: geometry.size.height)
                }
                .transition(.opacity)
                .zIndex(15)
            }

            if store.showCommandPalette {
                GeometryReader { geometry in
                    ZStack(alignment: .top) {
                        Color.clear.contentShape(Rectangle())
                            .onTapGesture { store.showCommandPalette = false }
                        CommandPaletteView(onClose: { store.showCommandPalette = false })
                            .frame(width: min(672, geometry.size.width - 32),
                                   height: min(600, geometry.size.height * 0.75))
                            .padding(.top, 80)
                    }
                    .frame(width: geometry.size.width, height: geometry.size.height)
                }
                .zIndex(18)
            }

            if store.showLeaveLock {
                LeaveLockView()
                    .transition(.opacity)
                    .zIndex(20)
            }

            if let toast = store.toast {
                VStack {
                    Spacer()
                    Text(toast)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(.ultraThinMaterial)
                        .overlay(Capsule().stroke(theme.border, lineWidth: 1))
                        .clipShape(Capsule())
                        .shadow(color: .black.opacity(0.18), radius: 14, y: 6)
                        .padding(.bottom, 24)
                }
                .allowsHitTesting(false)
                .transition(reduceMotion ? .identity : .move(edge: .bottom).combined(with: .opacity))
                .zIndex(30)
            }
        }
        .ignoresSafeArea(.container, edges: .top)
        .font(.system(size: 14, weight: .semibold))
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: store.showLeaveLock)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: store.toast)
        .environment(\.theme, theme)
        .preferredColorScheme(theme.isDark ? .dark : .light)
        .tint(theme.accent)
        .onExitCommand {
            if store.showCommandPalette { store.showCommandPalette = false }
            else if store.showSettings { store.showSettings = false }
            else if store.showIntroduction { store.showIntroduction = false }
        }
        .onChange(of: store.showQuickCapture) { visible in
            if visible {
                quickCaptureWindow.show(store: store) { store.showQuickCapture = false }
            } else {
                quickCaptureWindow.close()
            }
        }
        .alert("Control", isPresented: errorBinding) {
            Button("OK") { store.errorMessage = nil }
        } message: {
            Text(store.errorMessage ?? "")
        }
        .onChange(of: store.toast) { value in
            if value != nil { store.dismissToast() }
        }
        .onChange(of: store.selectedTab) { value in
            if value != .timer { store.completedSession = nil }
        }
    }

    private var errorBinding: Binding<Bool> {
        Binding(get: { store.errorMessage != nil }, set: { if !$0 { store.errorMessage = nil } })
    }

    @ViewBuilder
    private var content: some View {
        switch store.selectedTab {
        case .tasks:
            TasksView()
        case .timer:
            TimerView()
        case .planner:
            PlannerView()
        case .modes:
            ModesView(onBack: { store.selectedTab = .timer }, onSelectMode: { mode in
                store.data.settings.defaultModeId = mode.id
                store.selectedTab = .timer
            })
        case .history:
            HistoryView(onBack: { store.selectedTab = .tasks })
        case .notes:
            NotesView(onBack: { store.selectedTab = .tasks })
        }
    }
}

private struct ControlHeader: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        ZStack(alignment: .trailing) {
            navigationPill
                .fixedSize()
                .frame(maxWidth: .infinity)

            HStack(spacing: 2) {
                action("Search", help: "Search (⌘K)") { store.showCommandPalette = true }
                action("Settings", help: "Settings (⌘,)") { store.showSettings = true }
            }
            .padding(3)
            .modifier(ControlNavigationSurface(useGlass: !reduceTransparency, theme: theme))
            .padding(.trailing, 14)
        }
        .frame(height: 50)
    }

    private var navigationPill: some View {
        ControlSegmentedPill(
            options: [AppTab.timer, .tasks, .planner, .notes, .history],
            selection: $store.selectedTab,
            accessibilityTitle: "Control navigation",
            reducedMotion: store.data.settings.reducedMotion,
            title: { $0 == .history ? "Stats" : $0.title },
            tint: theme.navigationAccent(for:),
            status: { tab in
                guard tab == .timer, let session = store.activeSession else { return "" }
                return session.isPaused ? "Session paused" : "Session in progress"
            }
        ) { tab in
            HStack(spacing: 5) {
                ReactIcon(name: icon(tab), size: 16)
                    .foregroundStyle(theme.navigationAccent(for: tab))
                Text(tab == .history ? "Stats" : tab.title)
                if tab == .timer, let session = store.activeSession {
                    Circle().fill(session.isPaused ? theme.warning : theme.success)
                        .frame(width: 5, height: 5)
                        .accessibilityHidden(true)
                }
            }
        }
    }

    private func icon(_ tab: AppTab) -> String {
        switch tab {
        case .tasks: return "CheckSquare"
        case .timer: return "Timer"
        case .planner: return "Calendar"
        case .modes: return "Sliders"
        case .notes: return "StickyNote"
        case .history: return "BarChart3"
        }
    }

    private func action(_ icon: String, help: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            ReactIcon(name: icon, size: 16)
                .frame(width: 34, height: WorkspaceMetrics.controlHeight)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(theme.textSecondary)
        .accessibilityLabel(icon)
        .help(help)
    }
}
