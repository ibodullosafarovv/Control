import SwiftUI
import AppKit

enum WorkspaceMetrics {
    static let smallGap: CGFloat = 8
    static let rowGap: CGFloat = 12
    static let sectionGap: CGFloat = 16
    static let panelGap: CGFloat = 24
    static let controlHeight: CGFloat = 34
    static let controlRadius: CGFloat = 8
    static let rowRadius: CGFloat = 12
    static let panelRadius: CGFloat = 16
    static let notesColumnWidth: CGFloat = 280
    static let twoColumnWidth: CGFloat = 1080
}

struct Theme: Identifiable, Equatable {
    let id: String
    let name: String
    let isDark: Bool
    let bgPrimary: Color
    let bgSecondary: Color
    let bgCard: Color
    let border: Color
    let textPrimary: Color
    let textSecondary: Color
    let textMuted: Color
    let accent: Color
    let accentHover: Color
    let accentText: Color
    let success: Color
    let warning: Color
    let danger: Color

    var sectionAccentText: Color { isDark ? Color(hex: "#101620") : .white }

    func sectionAccent(for tab: AppTab) -> Color {
        let palette: (light: String, dark: String)
        switch tab {
        case .tasks: palette = ("#41658f", "#91b6e1")
        case .timer: palette = ("#a15048", "#e39b8e")
        case .planner: palette = ("#326f5b", "#79c1a6")
        case .modes: palette = ("#6e558f", "#bda6dc")
        case .notes: palette = ("#815d24", "#d7b575")
        case .history: return .clear
        }
        return Color(hex: isDark ? palette.dark : palette.light)
    }

    func navigationAccent(for tab: AppTab) -> Color {
        let palette: (light: String, dark: String)
        switch tab {
        case .tasks: palette = ("#17658c", "#75c7f1")
        case .timer: palette = ("#18745a", "#70d5ac")
        case .planner: palette = ("#6646ad", "#bbabf8")
        case .modes: palette = ("#a53570", "#eea1cb")
        case .notes: palette = ("#805817", "#edbc72")
        case .history: return textSecondary
        }
        return Color(hex: isDark ? palette.dark : palette.light)
    }
}

extension Color {
    init(hex: String, alpha: Double = 1) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var value: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&value)
        let r, g, b: Double
        switch cleaned.count {
        case 3:
            r = Double((value >> 8) & 0xF) / 15
            g = Double((value >> 4) & 0xF) / 15
            b = Double(value & 0xF) / 15
        default:
            r = Double((value >> 16) & 0xFF) / 255
            g = Double((value >> 8) & 0xFF) / 255
            b = Double(value & 0xFF) / 255
        }
        self.init(.sRGB, red: r, green: g, blue: b, opacity: alpha)
    }

    init(rgba: String) {
        // Accepts "rgba(15, 23, 42, 0.08)" or a hex value.
        let numbers = rgba.components(separatedBy: CharacterSet(charactersIn: "rgba(), "))
            .compactMap { Double($0) }
        if rgba.lowercased().hasPrefix("rgba"), numbers.count == 4 {
            self.init(.sRGB, red: numbers[0] / 255, green: numbers[1] / 255, blue: numbers[2] / 255, opacity: numbers[3])
        } else {
            self.init(hex: rgba)
        }
    }
}

enum Themes {
    static let all: [Theme] = [
        Theme(id: "light", name: "Light", isDark: false, bgPrimary: Color(hex: "#f8fafc"), bgSecondary: Color(hex: "#f1f5f9"), bgCard: Color(hex: "#ffffff"), border: Color(rgba: "rgba(15, 23, 42, 0.08)"), textPrimary: Color(hex: "#090d16"), textSecondary: Color(hex: "#475569"), textMuted: Color(hex: "#56667a"), accent: Color(hex: "#2563eb"), accentHover: Color(hex: "#1d4ed8"), accentText: Color(hex: "#ffffff"), success: Color(hex: "#059669"), warning: Color(hex: "#d97706"), danger: Color(hex: "#e11d48")),
        Theme(id: "dark", name: "Dark", isDark: true, bgPrimary: Color(hex: "#08090e"), bgSecondary: Color(hex: "#0f1118"), bgCard: Color(hex: "#151824"), border: Color(rgba: "rgba(255, 255, 255, 0.08)"), textPrimary: Color(hex: "#f8fafc"), textSecondary: Color(hex: "#94a3b8"), textMuted: Color(hex: "#8898b0"), accent: Color(hex: "#38bdf8"), accentHover: Color(hex: "#0ea5e9"), accentText: Color(hex: "#08090e"), success: Color(hex: "#34d399"), warning: Color(hex: "#fbbf24"), danger: Color(hex: "#f43f5e")),
    ]

    static func theme(id: String) -> Theme {
        all.first { $0.id == id } ?? all[1]
    }
}

struct AppearancePicker: View {
    @EnvironmentObject private var store: ControlStore

    var body: some View {
        Picker("Color scheme", selection: Binding(
            get: { store.data.settings.theme },
            set: { store.setTheme($0) }
        )) {
            ForEach(Themes.all) { theme in
                Text(theme.name).tag(theme.id)
            }
        }
        .pickerStyle(.segmented)
    }
}

struct ThemeKey: EnvironmentKey {
    static let defaultValue = Themes.theme(id: "dark")
}

extension EnvironmentValues {
    var theme: Theme {
        get { self[ThemeKey.self] }
        set { self[ThemeKey.self] = newValue }
    }
}
