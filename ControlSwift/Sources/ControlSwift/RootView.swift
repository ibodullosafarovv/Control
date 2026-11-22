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
                        .zIndex(1)
                    content
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(alignment: .top) {
                            LinearGradient(colors: [accent.opacity(0.09), .clear], startPoint: .top, endPoint: .bottom)
                                .frame(height: 200)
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
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .trailing) {
                ControlNavigationPill(showsLabels: geometry.size.width >= 1100)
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
            .frame(height: geometry.size.height)
        }
        .frame(height: 52)
    }

    private func action(_ icon: String, help: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            ReactIcon(name: icon, size: 16)
                .frame(width: 32, height: 30)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(theme.textSecondary)
        .accessibilityLabel(icon)
        .help(help)
    }
}

private struct ControlNavigationPill: View {
    let showsLabels: Bool

    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Namespace private var barSpace
    @Namespace private var dragSpace
    @GestureState private var drag: DragGesture.Value?
    @State private var tabFrames: [AppTab: CGRect] = [:]
    @State private var pillReleases = 0
    @State private var highlightReleases = 0

    private let tabs: [AppTab] = [.tasks, .timer, .planner, .modes, .notes]

    private var reduceMotion: Bool {
        systemReduceMotion || store.data.settings.reducedMotion
    }

    private var verticalTravel: CGFloat {
        guard !reduceMotion, let drag else { return 0 }
        let travel = drag.translation.height
        return 12 * travel / (24 + abs(travel))
    }

    var body: some View {
        HStack(spacing: 2) {
            ForEach(tabs) { tab in
                tabButton(tab)
                    .background {
                        GeometryReader { geometry in
                            Color.clear.preference(
                                key: NavigationTabFrames.self,
                                value: [tab: geometry.frame(in: .named(barSpace))]
                            )
                        }
                    }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .background { selectionPill }
        .coordinateSpace(name: barSpace)
        .onPreferenceChange(NavigationTabFrames.self) { tabFrames = $0 }
        .modifier(ControlNavigationSurface(useGlass: !reduceTransparency, theme: theme))
        .offset(y: verticalTravel)
        .animation(reduceMotion ? nil : .interactiveSpring(response: 0.30, dampingFraction: 0.78), value: verticalTravel)
        .modifier(NavigationReleaseHop(trigger: pillReleases, reduceMotion: reduceMotion))
        .contentShape(Rectangle())
        .coordinateSpace(name: dragSpace)
        .highPriorityGesture(sectionDrag)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Control navigation")
    }

    private var sectionDrag: some Gesture {
        DragGesture(minimumDistance: 5, coordinateSpace: .named(dragSpace))
            .updating($drag) { value, state, _ in state = value }
            .onEnded { value in
                guard let tab = dropTab(at: value.location.x) else { return }
                if !reduceMotion {
                    if abs(value.translation.height) > abs(value.translation.width) {
                        pillReleases += 1
                    } else {
                        highlightReleases += 1
                    }
                }
                store.selectedTab = tab
            }
    }

    private var selectionPill: some View {
        let tab = drag.flatMap { dropTab(at: $0.location.x) } ?? store.selectedTab

        return GeometryReader { geometry in
            if let frame = tabFrames[tab] {
                let origin = geometry.frame(in: .named(barSpace)).origin
                let centers = tabFrames.values.map(\.midX)
                let cursorX = reduceMotion ? frame.midX : drag?.location.x ?? frame.midX
                let center = min(max(cursorX, centers.min() ?? frame.midX), centers.max() ?? frame.midX)
                let stretch = abs(verticalTravel) / 12

                Capsule()
                    .fill(theme.sectionAccent(for: tab).opacity(drag == nil ? 0.18 : 0.23))
                    .frame(width: frame.width * (1 - stretch * 0.10),
                           height: frame.height * (1 + stretch * 0.23))
                    .position(x: center - origin.x, y: frame.midY - origin.y)
                    .modifier(NavigationReleaseHop(trigger: highlightReleases, reduceMotion: reduceMotion))
            }
        }
        .animation(reduceMotion ? nil : .interactiveSpring(response: 0.24, dampingFraction: 0.9), value: drag?.location)
        .animation(reduceMotion ? nil : .spring(response: 0.26, dampingFraction: 0.85), value: tab)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func dropTab(at x: CGFloat) -> AppTab? {
        guard let firstEdge = tabFrames.values.map(\.minX).min(),
              let lastEdge = tabFrames.values.map(\.maxX).max(),
              (firstEdge...lastEdge).contains(x)
        else { return nil }

        return tabs.compactMap { tab in
            tabFrames[tab].map { (tab, abs($0.midX - x) - $0.width / 2) }
        }
        .min { $0.1 < $1.1 }?.0
    }

    private func tabButton(_ tab: AppTab) -> some View {
        let selected = store.selectedTab == tab
        let session = tab == .timer ? store.activeSession : nil

        return Button { store.selectedTab = tab } label: {
            HStack(spacing: 5) {
                ReactIcon(name: icon(tab), size: 16)
                    .foregroundStyle(selected ? theme.sectionAccent(for: tab) : theme.textSecondary)
                if showsLabels {
                    Text(tab.title)
                        .font(.system(size: 13, weight: selected ? .semibold : .medium))
                        .foregroundStyle(selected || drag != nil ? theme.textPrimary : theme.textSecondary)
                }
                if let session {
                    Circle().fill(session.isPaused ? theme.warning : theme.success)
                        .frame(width: 5, height: 5)
                        .accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 9)
            .frame(height: 32)
            .contentShape(Capsule())
        }
        .buttonStyle(NavigationTabPressStyle(reduceMotion: reduceMotion))
        .help(tab.title)
        .accessibilityLabel(tab.title)
        .accessibilityValue(session.map { $0.isPaused ? "Session paused" : "Session in progress" } ?? "")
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

private struct NavigationTabPressStyle: ButtonStyle {
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.9 : 1)
            .animation(reduceMotion ? nil : .spring(response: 0.16, dampingFraction: 0.8), value: configuration.isPressed)
    }
}

private struct NavigationReleaseHop: ViewModifier {
    let trigger: Int
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        if #available(macOS 14, *) {
            content.keyframeAnimator(initialValue: CGFloat.zero, trigger: trigger) { view, offset in
                view.offset(y: reduceMotion ? 0 : offset)
            } keyframes: { offset in
                MoveKeyframe(offset)
                CubicKeyframe(-9, duration: 0.12)
                CubicKeyframe(2, duration: 0.14)
                CubicKeyframe(0, duration: 0.11)
            }
        } else {
            content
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
