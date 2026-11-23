import SwiftUI
import AppKit
import ControlCore

// MARK: - Icons

enum AppIcon {
    static func symbol(for name: String?) -> String {
        switch (name ?? "").lowercased() {
        case "brain": return "brain.head.profile"
        case "book", "bookopen", "book-open": return "book.closed"
        case "trophy": return "trophy"
        case "coffee", "cup": return "cup.and.saucer"
        case "shield", "shield-check", "shieldcheck": return "shield.lefthalf.filled"
        case "target", "crosshair": return "target"
        case "code", "terminal": return "chevron.left.forwardslash.chevron.right"
        case "music", "headphones": return "headphones"
        case "pen", "pencil", "pentool", "pen-tool": return "pencil.and.scribble"
        case "feather": return "feather"
        case "flame": return "flame"
        case "zap", "bolt": return "bolt.fill"
        case "compass": return "safari"
        case "clock": return "clock"
        case "sparkles": return "sparkles"
        case "moon": return "moon.stars"
        case "sun": return "sun.max"
        case "heart": return "heart"
        case "star": return "star"
        case "dumbbell", "fitness": return "dumbbell"
        case "language", "globe": return "globe"
        case "calculator": return "function"
        case "palette": return "paintpalette"
        case "folder": return "folder"
        case "graduationcap", "graduation-cap": return "graduationcap"
        case "briefcase": return "briefcase"
        case "note", "notebook": return "note.text"
        case "calendar": return "calendar"
        case "bell": return "bell"
        case "tray": return "tray"
        case "checkmark", "checkmark.circle": return "checkmark.circle"
        default: return "shield.lefthalf.filled"
        }
    }
}

// MARK: - Surfaces

private struct CardHoverLift: ViewModifier {
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @State private var isHovered = false

    let restingShadowOpacity: Double
    let restingShadowRadius: CGFloat
    let restingShadowY: CGFloat
    let reducedMotion: Bool
    let onHoverChange: (Bool) -> Void

    func body(content: Content) -> some View {
        let reduceMotion = systemReduceMotion || reducedMotion
        let isLifted = isHovered && !reduceMotion
        let hoverShadowOpacity = theme.isDark ? 0.10 : 0.06

        content
            .shadow(
                color: .black.opacity(restingShadowOpacity + (isHovered ? hoverShadowOpacity : 0)),
                radius: restingShadowRadius + (isHovered ? 6 : 0),
                y: restingShadowY + (isHovered ? 4 : 0)
            )
            .offset(y: isLifted ? -3 : 0)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: isHovered)
            .onHover { hovering in
                isHovered = hovering
                onHoverChange(hovering)
            }
    }
}

extension View {
    func cardHoverLift(
        restingShadowOpacity: Double = 0,
        restingShadowRadius: CGFloat = 0,
        restingShadowY: CGFloat = 0,
        reducedMotion: Bool = false,
        onHoverChange: @escaping (Bool) -> Void = { _ in }
    ) -> some View {
        modifier(CardHoverLift(
            restingShadowOpacity: restingShadowOpacity,
            restingShadowRadius: restingShadowRadius,
            restingShadowY: restingShadowY,
            reducedMotion: reducedMotion,
            onHoverChange: onHoverChange
        ))
    }
}

struct GlassCard<Content: View>: View {
    @Environment(\.theme) private var theme
    var padding: CGFloat = 20
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(padding)
            .background(theme.bgCard.opacity(theme.isDark ? 0.72 : 0.92))
            .overlay(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .stroke(theme.border, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .cardHoverLift(restingShadowOpacity: theme.isDark ? 0.22 : 0.05, restingShadowRadius: 18, restingShadowY: 8)
    }
}

struct SoftPanel<Content: View>: View {
    @Environment(\.theme) private var theme
    var padding: CGFloat = 14
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(padding)
            .background(theme.bgSecondary.opacity(0.75))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

// MARK: - Buttons

struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.theme) private var theme
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(theme.accentText)
            .padding(.horizontal, 12)
            .frame(minHeight: WorkspaceMetrics.controlHeight)
            .background(configuration.isPressed ? theme.accentHover : theme.accent)
            .clipShape(RoundedRectangle(cornerRadius: WorkspaceMetrics.controlRadius))
            .opacity(isEnabled ? 1 : 0.45)
    }
}

struct QuietButtonStyle: ButtonStyle {
    @Environment(\.theme) private var theme
    @Environment(\.isEnabled) private var isEnabled
    var emphasis: Color? = nil

    func makeBody(configuration: Configuration) -> some View {
        let color = emphasis ?? theme.textSecondary
        return configuration.label
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .frame(minHeight: WorkspaceMetrics.controlHeight)
            .background {
                RoundedRectangle(cornerRadius: WorkspaceMetrics.controlRadius)
                    .fill(color.opacity(configuration.isPressed ? 0.22 : (emphasis == nil ? 0 : 0.12)))
                    .overlay {
                        RoundedRectangle(cornerRadius: WorkspaceMetrics.controlRadius)
                            .strokeBorder(emphasis == nil ? theme.border : .clear)
                    }
            }
            .opacity(isEnabled ? 1 : 0.55)
    }
}

struct IconButtonStyle: ButtonStyle {
    @Environment(\.theme) private var theme
    var active = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(active ? theme.accent : theme.textSecondary)
            .frame(width: 30, height: 30)
            .background(active ? theme.accent.opacity(0.14) : theme.bgSecondary.opacity(configuration.isPressed ? 0.95 : 0.5))
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
    }
}

// MARK: - Inputs

struct ThemedField: View {
    @Environment(\.theme) private var theme
    var placeholder: String
    @Binding var text: String
    var font: Font = .system(size: 13)
    var body: some View {
        TextField(placeholder, text: $text)
            .textFieldStyle(.plain)
            .font(font)
            .foregroundStyle(theme.textPrimary)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(theme.bgSecondary.opacity(0.65))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct ThemedSecureField: View {
    @Environment(\.theme) private var theme
    var placeholder: String
    @Binding var text: String
    var body: some View {
        SecureField(placeholder, text: $text)
            .textFieldStyle(.plain)
            .font(.system(size: 13))
            .foregroundStyle(theme.textPrimary)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(theme.bgSecondary.opacity(0.65))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct ThemedTextEditor: View {
    @Environment(\.theme) private var theme
    @Binding var text: String
    var minHeight: CGFloat = 120
    var body: some View {
        TextEditor(text: $text)
            .font(.system(size: 13))
            .foregroundStyle(theme.textPrimary)
            .scrollContentBackground(.hidden)
            .padding(8)
            .frame(minHeight: minHeight)
            .background(theme.bgSecondary.opacity(0.65))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

// MARK: - Labels

struct ModeChip: View {
    @Environment(\.theme) private var theme
    var mode: StudyMode
    var selected = false

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: AppIcon.symbol(for: mode.icon))
                .font(.system(size: 10, weight: .semibold))
            Text(mode.name)
                .lineLimit(1)
        }
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(selected ? theme.accentText : Color(hex: mode.color ?? "#38bdf8"))
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(selected ? Color(hex: mode.color ?? "#38bdf8") : Color(hex: mode.color ?? "#38bdf8").opacity(0.12))
        .clipShape(Capsule())
    }
}

struct TagChip: View {
    @Environment(\.theme) private var theme
    var text: String
    var color: Color?
    var body: some View {
        Text(text)
            .font(.system(size: 10, weight: .semibold, design: .monospaced))
            .foregroundStyle(color ?? theme.textSecondary)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background((color ?? theme.textSecondary).opacity(0.12))
            .clipShape(Capsule())
    }
}

struct SectionHeader: View {
    @Environment(\.theme) private var theme
    var title: String
    var subtitle: String?
    var trailing: AnyView?

    init(_ title: String, subtitle: String? = nil) {
        self.title = title
        self.subtitle = subtitle
        self.trailing = nil
    }

    init<T: View>(_ title: String, subtitle: String? = nil, @ViewBuilder trailing: () -> T) {
        self.title = title
        self.subtitle = subtitle
        self.trailing = AnyView(trailing())
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(theme.textMuted)
                }
            }
            Spacer()
            if let trailing { trailing }
        }
    }
}

// MARK: - Formatting

enum Format {
    static func hoursMinutes(_ minutes: Int) -> String {
        let value = max(0, minutes)
        if value < 60 { return "\(value)m" }
        let hours = value / 60
        let rest = value % 60
        return rest == 0 ? "\(hours)h" : "\(hours)h \(rest)m"
    }

    static func clock(_ seconds: Int) -> String {
        let value = max(0, seconds)
        if value >= 3600 {
            return String(format: "%d:%02d:%02d", value / 3600, (value % 3600) / 60, value % 60)
        }
        return String(format: "%02d:%02d", value / 60, value % 60)
    }

    static func dateTime(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d, HH:mm"
        return formatter.string(from: date)
    }

    static func dayLabel(_ key: String) -> String {
        guard let date = ControlJSON.parseDay(key) else { return key }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEEE, MMM d"
        return formatter.string(from: date)
    }

    static func shortDay(_ key: String) -> String {
        guard let date = ControlJSON.parseDay(key) else { return key }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE d"
        return formatter.string(from: date)
    }

    static func relative(_ date: Date) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        return formatter.localizedString(for: date, relativeTo: Date())
    }
}

// MARK: - Flow layout

struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        var x: CGFloat = 0, y: CGFloat = 0, lineHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += lineHeight + lineSpacing
                lineHeight = 0
            }
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
        return CGSize(width: width, height: y + lineHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, lineHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                x = bounds.minX
                y += lineHeight + lineSpacing
                lineHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
    }
}

// MARK: - Toggle row

struct ToggleRow: View {
    @Environment(\.theme) private var theme
    var title: String
    var detail: String?
    @Binding var isOn: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                if let detail {
                    Text(detail)
                        .font(.system(size: 10.5))
                        .foregroundStyle(theme.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 10)
            Toggle("", isOn: $isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .tint(theme.accent)
                .controlSize(.small)
        }
    }
}

struct FieldLabel: View {
    @Environment(\.theme) private var theme
    var text: String
    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 9.5, weight: .bold, design: .monospaced))
            .tracking(0.8)
            .foregroundStyle(theme.textMuted)
    }
}

// MARK: - Empty state

struct EmptyState: View {
    @Environment(\.theme) private var theme
    var symbol: String
    var title: String
    var detail: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 26, weight: .light))
                .foregroundStyle(theme.textMuted)
            Text(title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
            Text(detail)
                .font(.system(size: 11.5))
                .foregroundStyle(theme.textMuted)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 340)
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(PrimaryButtonStyle())
                    .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
    }
}
