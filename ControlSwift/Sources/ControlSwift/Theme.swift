import SwiftUI
import AppKit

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
        case .tasks: palette = ("#1d4ed8", "#60a5fa")
        case .timer: palette = ("#be185d", "#fb7185")
        case .planner: palette = ("#0f766e", "#2dd4bf")
        case .modes: palette = ("#6d28d9", "#c4b5fd")
        case .notes: palette = ("#92400e", "#fbbf24")
        case .history: return .clear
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
        Theme(id: "moder", name: "Modern Minimal", isDark: false, bgPrimary: Color(hex: "#f8fafc"), bgSecondary: Color(hex: "#f1f5f9"), bgCard: Color(hex: "#ffffff"), border: Color(rgba: "rgba(15, 23, 42, 0.08)"), textPrimary: Color(hex: "#090d16"), textSecondary: Color(hex: "#475569"), textMuted: Color(hex: "#94a3b8"), accent: Color(hex: "#2563eb"), accentHover: Color(hex: "#1d4ed8"), accentText: Color(hex: "#ffffff"), success: Color(hex: "#059669"), warning: Color(hex: "#d97706"), danger: Color(hex: "#e11d48")),
        Theme(id: "soft_paper", name: "Soft Paper", isDark: false, bgPrimary: Color(hex: "#faf7f2"), bgSecondary: Color(hex: "#f2ede4"), bgCard: Color(hex: "#ffffff"), border: Color(rgba: "rgba(68, 64, 60, 0.1)"), textPrimary: Color(hex: "#292524"), textSecondary: Color(hex: "#57534e"), textMuted: Color(hex: "#a8a29e"), accent: Color(hex: "#c25e00"), accentHover: Color(hex: "#9a4700"), accentText: Color(hex: "#ffffff"), success: Color(hex: "#15803d"), warning: Color(hex: "#b45309"), danger: Color(hex: "#be123c")),
        Theme(id: "lavender", name: "Lavender Mist", isDark: false, bgPrimary: Color(hex: "#f7f6fd"), bgSecondary: Color(hex: "#eeebfa"), bgCard: Color(hex: "#ffffff"), border: Color(rgba: "rgba(109, 40, 217, 0.1)"), textPrimary: Color(hex: "#2e1065"), textSecondary: Color(hex: "#5b21b6"), textMuted: Color(hex: "#8b5cf6"), accent: Color(hex: "#7c3aed"), accentHover: Color(hex: "#6d28d9"), accentText: Color(hex: "#ffffff"), success: Color(hex: "#059669"), warning: Color(hex: "#d97706"), danger: Color(hex: "#e11d48")),
        Theme(id: "matcha", name: "Matcha Zen", isDark: false, bgPrimary: Color(hex: "#f2f8f4"), bgSecondary: Color(hex: "#e4f0e8"), bgCard: Color(hex: "#ffffff"), border: Color(rgba: "rgba(5, 150, 105, 0.12)"), textPrimary: Color(hex: "#0f291e"), textSecondary: Color(hex: "#2d5a44"), textMuted: Color(hex: "#659c80"), accent: Color(hex: "#059669"), accentHover: Color(hex: "#047857"), accentText: Color(hex: "#ffffff"), success: Color(hex: "#10b981"), warning: Color(hex: "#d97706"), danger: Color(hex: "#e11d48")),
        Theme(id: "sunset", name: "Sunset Rose", isDark: true, bgPrimary: Color(hex: "#140a18"), bgSecondary: Color(hex: "#201026"), bgCard: Color(hex: "#2d1835"), border: Color(rgba: "rgba(251, 113, 133, 0.18)"), textPrimary: Color(hex: "#fff1f2"), textSecondary: Color(hex: "#fecdd3"), textMuted: Color(hex: "#9f677b"), accent: Color(hex: "#fb7185"), accentHover: Color(hex: "#f43f5e"), accentText: Color(hex: "#140a18"), success: Color(hex: "#34d399"), warning: Color(hex: "#fbbf24"), danger: Color(hex: "#f43f5e")),
        Theme(id: "abyss", name: "Deep Abyss", isDark: true, bgPrimary: Color(hex: "#030712"), bgSecondary: Color(hex: "#081120"), bgCard: Color(hex: "#0f1d36"), border: Color(rgba: "rgba(56, 189, 248, 0.16)"), textPrimary: Color(hex: "#f0fdf4"), textSecondary: Color(hex: "#93c5fd"), textMuted: Color(hex: "#4773a6"), accent: Color(hex: "#00f2fe"), accentHover: Color(hex: "#38bdf8"), accentText: Color(hex: "#030712"), success: Color(hex: "#34d399"), warning: Color(hex: "#fbbf24"), danger: Color(hex: "#f43f5e")),
        Theme(id: "paper", name: "Liquid Pearl", isDark: false, bgPrimary: Color(hex: "#f5f7fa"), bgSecondary: Color(hex: "#eaedf3"), bgCard: Color(hex: "#ffffff"), border: Color(rgba: "rgba(0, 0, 0, 0.08)"), textPrimary: Color(hex: "#0f172a"), textSecondary: Color(hex: "#334155"), textMuted: Color(hex: "#64748b"), accent: Color(hex: "#0ea5e9"), accentHover: Color(hex: "#0284c7"), accentText: Color(hex: "#ffffff"), success: Color(hex: "#10b981"), warning: Color(hex: "#d97706"), danger: Color(hex: "#ef4444")),
        Theme(id: "serika", name: "Obsidian Aurora", isDark: true, bgPrimary: Color(hex: "#08090e"), bgSecondary: Color(hex: "#0f1118"), bgCard: Color(hex: "#151824"), border: Color(rgba: "rgba(255, 255, 255, 0.08)"), textPrimary: Color(hex: "#f8fafc"), textSecondary: Color(hex: "#94a3b8"), textMuted: Color(hex: "#64748b"), accent: Color(hex: "#38bdf8"), accentHover: Color(hex: "#0ea5e9"), accentText: Color(hex: "#08090e"), success: Color(hex: "#34d399"), warning: Color(hex: "#fbbf24"), danger: Color(hex: "#f43f5e")),
        Theme(id: "carbon", name: "OLED Cyber Carbon", isDark: true, bgPrimary: Color(hex: "#050507"), bgSecondary: Color(hex: "#0c0c10"), bgCard: Color(hex: "#141419"), border: Color(rgba: "rgba(255, 255, 255, 0.09)"), textPrimary: Color(hex: "#f4f4f5"), textSecondary: Color(hex: "#a1a1aa"), textMuted: Color(hex: "#52525b"), accent: Color(hex: "#f59e0b"), accentHover: Color(hex: "#d97706"), accentText: Color(hex: "#050507"), success: Color(hex: "#10b981"), warning: Color(hex: "#f59e0b"), danger: Color(hex: "#ef4444")),
        Theme(id: "nord", name: "Glacier Frost", isDark: true, bgPrimary: Color(hex: "#090d14"), bgSecondary: Color(hex: "#0f1520"), bgCard: Color(hex: "#161f2f"), border: Color(rgba: "rgba(136, 192, 208, 0.15)"), textPrimary: Color(hex: "#f1f5f9"), textSecondary: Color(hex: "#cbd5e1"), textMuted: Color(hex: "#64748b"), accent: Color(hex: "#38bdf8"), accentHover: Color(hex: "#7dd3fc"), accentText: Color(hex: "#090d14"), success: Color(hex: "#4ade80"), warning: Color(hex: "#facc15"), danger: Color(hex: "#fb7185")),
        Theme(id: "emerald", name: "Matrix Jade", isDark: true, bgPrimary: Color(hex: "#060d09"), bgSecondary: Color(hex: "#0b1610"), bgCard: Color(hex: "#112219"), border: Color(rgba: "rgba(52, 211, 153, 0.15)"), textPrimary: Color(hex: "#ecfdf5"), textSecondary: Color(hex: "#a7f3d0"), textMuted: Color(hex: "#4b7a63"), accent: Color(hex: "#10b981"), accentHover: Color(hex: "#34d399"), accentText: Color(hex: "#060d09"), success: Color(hex: "#34d399"), warning: Color(hex: "#fbbf24"), danger: Color(hex: "#f43f5e")),
        Theme(id: "dracula", name: "Tokyo Neon Violet", isDark: true, bgPrimary: Color(hex: "#090812"), bgSecondary: Color(hex: "#110f21"), bgCard: Color(hex: "#19162e"), border: Color(rgba: "rgba(168, 85, 247, 0.18)"), textPrimary: Color(hex: "#faf5ff"), textSecondary: Color(hex: "#d8b4fe"), textMuted: Color(hex: "#7e64a4"), accent: Color(hex: "#a855f7"), accentHover: Color(hex: "#c084fc"), accentText: Color(hex: "#090812"), success: Color(hex: "#4ade80"), warning: Color(hex: "#fb923c"), danger: Color(hex: "#f43f5e")),
        Theme(id: "mocha", name: "Solar Espresso", isDark: true, bgPrimary: Color(hex: "#0d0a08"), bgSecondary: Color(hex: "#17120e"), bgCard: Color(hex: "#221a15"), border: Color(rgba: "rgba(217, 119, 6, 0.15)"), textPrimary: Color(hex: "#fef3c7"), textSecondary: Color(hex: "#fde68a"), textMuted: Color(hex: "#8c7664"), accent: Color(hex: "#f59e0b"), accentHover: Color(hex: "#fbbf24"), accentText: Color(hex: "#0d0a08"), success: Color(hex: "#84cc16"), warning: Color(hex: "#f59e0b"), danger: Color(hex: "#f43f5e")),
    ]

    static func theme(id: String?) -> Theme {
        all.first { $0.id == id } ?? all.first { $0.id == "serika" }!
    }
}

struct ThemeKey: EnvironmentKey {
    static let defaultValue = Themes.theme(id: "serika")
}

extension EnvironmentValues {
    var theme: Theme {
        get { self[ThemeKey.self] }
        set { self[ThemeKey.self] = newValue }
    }
}
