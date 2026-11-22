import SwiftUI
import AppKit
import ControlCore

struct RootView: View {
    @EnvironmentObject private var store: ControlStore

    @StateObject private var quickCaptureWindow = QuickCaptureWindowController()
    @State private var settingsContentHeight: CGFloat = 362

    private var theme: Theme { store.theme }

    var body: some View {
        let accent = theme.sectionAccent(for: store.selectedTab)
        ZStack {
            theme.bgPrimary.ignoresSafeArea()

            if store.data.settings.setupCompleted {
                VStack(spacing: 0) {
                    ControlHeader()
                    content
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(alignment: .top) {
                            LinearGradient(colors: [accent.opacity(0.09), .clear], startPoint: .top, endPoint: .bottom)
                                .frame(height: 200)
                        }
                        .overlay(alignment: .top) {
                            LinearGradient(colors: [.clear, accent.opacity(0.52), .clear], startPoint: .leading, endPoint: .trailing)
                                .frame(height: 2)
                                .allowsHitTesting(false)
                        }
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
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .zIndex(30)
            }
        }
        .ignoresSafeArea(.container, edges: .top)
        .font(.system(size: 14, weight: .semibold))
        .animation(.easeInOut(duration: store.data.settings.reducedMotion ? 0 : 0.2), value: store.showLeaveLock)
        .animation(.easeInOut(duration: store.data.settings.reducedMotion ? 0 : 0.2), value: store.toast)
        .environment(\.theme, theme)
        .preferredColorScheme(theme.isDark ? .dark : .light)
        .tint(theme.accent)
        .onExitCommand {
            if store.showCommandPalette { store.showCommandPalette = false }
            else if store.showSettings { store.showSettings = false }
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
            ModesView(onBack: { store.selectedTab = .tasks }, onSelectMode: { mode in
                store.launcherModeID = mode.id
                store.selectedTab = .tasks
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
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Namespace private var navigationSpace
    @GestureState private var dragX: CGFloat?
    @State private var tabFrames: [AppTab: CGRect] = [:]
    @State private var hoveredTab: AppTab?
    @State private var settingsHovered = false
    @State private var searchHovered = false

    private let tabs: [AppTab] = [.tasks, .timer, .planner, .modes, .notes]

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                HStack(spacing: min(28, max(12, geometry.size.width * 0.02))) {
                    Color.clear.frame(width: 64)
                    Button { store.showSettings = true } label: {
                        ReactIcon(name: "Settings", size: 19)
                            .frame(width: 36, height: 36)
                            .foregroundStyle(settingsHovered ? theme.accent : theme.textSecondary)
                            .background(settingsHovered ? theme.accent.opacity(0.1) : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .onHover { settingsHovered = $0 }
                    .accessibilityLabel("Open settings")
                    .help("Settings")
                    Spacer()
                    Button { store.showCommandPalette = true } label: {
                        HStack(spacing: 7) {
                            ReactIcon(name: "Search", size: 16)
                            if geometry.size.width >= 1024 { Text("Search").font(.system(size: 13, weight: .bold)) }
                            Text("⌘K").font(.system(size: 11, weight: .semibold, design: .monospaced))
                        }
                        .foregroundStyle(theme.textSecondary)
                        .padding(.horizontal, 10)
                        .frame(height: 34)
                        .background(searchHovered ? theme.accent.opacity(0.1) : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(theme.border, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .onHover { searchHovered = $0 }
                    .accessibilityLabel("Search")
                }
                .padding(.horizontal, 16)
                navigationBar
            }
            .frame(width: geometry.size.width, height: 59)
        }
        .frame(height: 60)
    }

    private var previewTab: AppTab {
        dragX.flatMap(nearestTab) ?? store.selectedTab
    }

    private var navigationBar: some View {
        HStack(spacing: 3) {
            ForEach(tabs) { tab in
                tabButton(tab)
                    .background {
                        GeometryReader { geometry in
                            Color.clear.preference(
                                key: NavigationTabFrames.self,
                                value: [tab: geometry.frame(in: .named(navigationSpace))]
                            )
                        }
                    }
            }
        }
        .padding(4)
        .background { selectionPill }
        .modifier(ControlNavigationSurface(useGlass: !reduceTransparency, theme: theme))
        .contentShape(Capsule())
        .coordinateSpace(name: navigationSpace)
        .onPreferenceChange(NavigationTabFrames.self) { tabFrames = $0 }
        .highPriorityGesture(
            DragGesture(minimumDistance: 5, coordinateSpace: .named(navigationSpace))
                .updating($dragX) { value, position, _ in
                    position = value.location.x
                }
                .onEnded { value in
                    if let tab = nearestTab(value.location.x) { store.selectedTab = tab }
                }
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Workspace navigation")
    }

    private var selectionPill: some View {
        let tab = previewTab
        let animate = !reduceMotion && !store.data.settings.reducedMotion
        return GeometryReader { geometry in
            if let frame = tabFrames[tab] {
                let halfWidth = frame.width / 2
                let firstX = halfWidth + 4
                let lastX = max(firstX, geometry.size.width - firstX)
                let centerX = min(max(dragX ?? frame.midX, firstX), lastX)
                let accent = theme.sectionAccent(for: tab)
                Capsule()
                    .fill(dragX == nil ? accent : accent.opacity(theme.isDark ? 0.3 : 0.18))
                    .frame(width: frame.width, height: frame.height)
                    .position(x: centerX, y: frame.midY)
                    .animation(animate && dragX == nil ? .easeOut(duration: 0.24) : nil, value: centerX)
                    .animation(animate && dragX == nil ? .easeOut(duration: 0.24) : nil, value: frame)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func nearestTab(_ x: CGFloat) -> AppTab? {
        tabs.filter { tabFrames[$0] != nil }.min {
            abs((tabFrames[$0]?.midX ?? 0) - x) < abs((tabFrames[$1]?.midX ?? 0) - x)
        }
    }

    private func tabButton(_ tab: AppTab) -> some View {
        let accent = theme.sectionAccent(for: tab)
        let selected = store.selectedTab == tab
        let settled = selected && dragX == nil
        let hovered = hoveredTab == tab && dragX == nil
        let foreground = settled ? theme.sectionAccentText :
            previewTab == tab || hovered ? accent : theme.textSecondary

        return Button { store.selectedTab = tab } label: {
            HStack(spacing: 7) {
                ReactIcon(name: icon(tab), size: 16)
                    .foregroundStyle(settled ? theme.sectionAccentText : accent)
                Text(tab.title).font(.system(size: 13, weight: .bold))
                if tab == .timer, let session = store.activeSession {
                    Circle().fill(session.isPaused ? theme.warning : theme.success)
                        .frame(width: 5, height: 5)
                        .accessibilityHidden(true)
                }
            }
            .foregroundStyle(foreground)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(hovered && !selected ? accent.opacity(0.13) : .clear, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hoveredTab = $0 ? tab : nil }
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(selected ? .isSelected : [])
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
}

private struct NavigationTabFrames: PreferenceKey {
    static let defaultValue: [AppTab: CGRect] = [:]

    static func reduce(value: inout [AppTab: CGRect], nextValue: () -> [AppTab: CGRect]) {
        value.merge(nextValue(), uniquingKeysWith: { _, newest in newest })
    }
}

private struct ControlNavigationSurface: ViewModifier {
    let useGlass: Bool
    let theme: Theme

    @ViewBuilder
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26, *), useGlass {
            content.glassEffect(.regular, in: Capsule())
        } else {
            fallback(content)
        }
        #else
        fallback(content)
        #endif
    }

    private func fallback(_ content: Content) -> some View {
        content
            .background {
                Capsule().fill(theme.bgCard)
                    .overlay { Capsule().fill(theme.textSecondary.opacity(0.08)) }
            }
            .overlay {
                Capsule().strokeBorder(theme.border).allowsHitTesting(false)
            }
    }
}
