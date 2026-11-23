import SwiftUI

struct ControlSegmentedPill<Value: Hashable, Label: View>: View {
    let options: [Value]
    @Binding var selection: Value
    let accessibilityTitle: String
    let reducedMotion: Bool
    let title: (Value) -> String
    let tint: (Value) -> Color
    var showsSurface = true
    var status: (Value) -> String = { _ in "" }
    @ViewBuilder let label: (Value) -> Label

    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Namespace private var barSpace
    @Namespace private var dragSpace
    @GestureState private var drag: DragGesture.Value?
    @State private var tabFrames: [Value: CGRect] = [:]
    @State private var hoveredOption: Value?
    @State private var pillReleases = 0
    @State private var highlightReleases = 0

    private var reduceMotion: Bool {
        systemReduceMotion || reducedMotion
    }

    private var verticalTravel: CGFloat {
        guard !reduceMotion, let drag else { return 0 }
        let travel = drag.translation.height
        return 12 * travel / (24 + abs(travel))
    }

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.self) { tab in
                tabButton(tab)
                    .background {
                        GeometryReader { geometry in
                            Color.clear.preference(
                                key: NavigationTabFrames<Value>.self,
                                value: [tab: geometry.frame(in: .named(barSpace))]
                            )
                        }
                    }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .background { selectionPill }
        .coordinateSpace(name: barSpace)
        .onPreferenceChange(NavigationTabFrames<Value>.self) { tabFrames = $0 }
        .modifier(ControlNavigationSurface(useGlass: !reduceTransparency, theme: theme, isVisible: showsSurface))
        .offset(y: verticalTravel)
        .animation(reduceMotion ? nil : .interactiveSpring(response: 0.30, dampingFraction: 0.78), value: verticalTravel)
        .modifier(NavigationReleaseHop(trigger: pillReleases, reduceMotion: reduceMotion))
        .contentShape(Rectangle())
        .coordinateSpace(name: dragSpace)
        .highPriorityGesture(sectionDrag)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(accessibilityTitle)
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
                selection = tab
            }
    }

    private var selectionPill: some View {
        let tab = drag.flatMap { dropTab(at: $0.location.x) } ?? selection

        return GeometryReader { geometry in
            if let frame = tabFrames[tab] {
                let origin = geometry.frame(in: .named(barSpace)).origin
                let centers = tabFrames.values.map(\.midX)
                let cursorX = reduceMotion ? frame.midX : drag?.location.x ?? frame.midX
                let center = min(max(cursorX, centers.min() ?? frame.midX), centers.max() ?? frame.midX)
                let stretch = abs(verticalTravel) / 12

                Capsule()
                    .fill(tint(tab).opacity(drag == nil ? 0.22 : 0.28))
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

    private func dropTab(at x: CGFloat) -> Value? {
        guard let firstEdge = tabFrames.values.map(\.minX).min(),
              let lastEdge = tabFrames.values.map(\.maxX).max(),
              (firstEdge...lastEdge).contains(x)
        else { return nil }

        return options.compactMap { tab in
            tabFrames[tab].map { (tab, abs($0.midX - x) - $0.width / 2) }
        }
        .min { $0.1 < $1.1 }?.0
    }

    private func tabButton(_ tab: Value) -> some View {
        let selected = selection == tab

        return Button { selection = tab } label: {
            label(tab)
                .font(.system(size: 13, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected || drag != nil ? theme.textPrimary : theme.textSecondary)
                .padding(.horizontal, 9)
                .frame(height: WorkspaceMetrics.controlHeight)
                .background {
                    if !selected && drag == nil && hoveredOption == tab {
                        Capsule().fill(tint(tab).opacity(0.12))
                    }
                }
                .contentShape(Capsule())
        }
        .buttonStyle(NavigationTabPressStyle(reduceMotion: reduceMotion))
        .onHover { hovering in
            if hovering {
                hoveredOption = tab
            } else if hoveredOption == tab {
                hoveredOption = nil
            }
        }
        .help(title(tab))
        .accessibilityLabel(title(tab))
        .accessibilityValue(status(tab))
        .accessibilityAddTraits(selected ? .isSelected : [])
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

private struct NavigationTabFrames<Value: Hashable>: PreferenceKey {
    static var defaultValue: [Value: CGRect] { [:] }

    static func reduce(value: inout [Value: CGRect], nextValue: () -> [Value: CGRect]) {
        value.merge(nextValue(), uniquingKeysWith: { _, newest in newest })
    }
}

struct ControlNavigationSurface: ViewModifier {
    let useGlass: Bool
    let theme: Theme
    var isVisible = true

    @ViewBuilder
    func body(content: Content) -> some View {
        if isVisible {
            #if compiler(>=6.2)
            if #available(macOS 26, *), useGlass {
                content.glassEffect(.regular, in: Capsule())
            } else {
                fallback(content)
            }
            #else
            fallback(content)
            #endif
        } else {
            content
        }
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
