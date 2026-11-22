import SwiftUI
import AppKit

struct LeaveLockView: View {
    @EnvironmentObject private var store: ControlStore
    @State private var quote = ""

    private var theme: Theme { store.theme }

    private static let quotes = [
        "Deep work is rare and valuable. Check in with your intention before breaking momentum.",
        "Most fleeting distractions pass within a moment. You are in control.",
        "Clarity comes from completion. Protect what you started.",
        "Your future self will thank you for the control you maintain right now.",
        "Take a deep breath and center yourself. Every completed block builds mastery."
    ]

    var body: some View {
        ZStack {
            Color.black.opacity(theme.isDark ? 0.55 : 0.3)
                .ignoresSafeArea()
                .onTapGesture { store.showLeaveLock = false }

            VStack(spacing: 16) {
                HStack(spacing: 6) {
                    Image(systemName: "shield.lefthalf.filled")
                        .font(.system(size: 10, weight: .semibold))
                    Text("EXIT CONTROL SESSION")
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                        .tracking(1)
                }
                .foregroundStyle(theme.accent)
                .padding(.horizontal, 11)
                .padding(.vertical, 5)
                .background(theme.accent.opacity(0.13))
                .overlay(Capsule().stroke(theme.accent.opacity(0.3), lineWidth: 1))
                .clipShape(Capsule())

                ZStack {
                    Circle()
                        .fill(
                            LinearGradient(colors: [theme.accent.opacity(0.24), theme.danger.opacity(0.18)],
                                           startPoint: .topLeading, endPoint: .bottomTrailing)
                        )
                        .frame(width: 74, height: 74)
                        .blur(radius: 14)
                    Image(systemName: "safari")
                        .font(.system(size: 30, weight: .light))
                        .foregroundStyle(theme.accent)
                        .frame(width: 62, height: 62)
                        .background(theme.bgCard.opacity(0.9))
                        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                }

                VStack(spacing: 7) {
                    Text(store.activeSession.map { "Exit \($0.modeName)?" } ?? "Exit Control?")
                        .font(.system(size: 21, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                    Text("“\(quote)”")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 310)
                }

                VStack(spacing: 8) {
                    Button {
                        store.showLeaveLock = false
                    } label: {
                        Label("Keep going", systemImage: "sparkles")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .keyboardShortcut(.escape, modifiers: [])

                    Button {
                        store.showLeaveLock = false
                        WindowActions.hideMainWindow()
                    } label: {
                        Label("Minimize to menu bar", systemImage: "minus.square")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(QuietButtonStyle())

                    Button {
                        store.showLeaveLock = false
                        store.endSessionImmediately(cancelled: true)
                        store.saveNow()
                        NSApp.terminate(nil)
                    } label: {
                        Label("End session & quit", systemImage: "rectangle.portrait.and.arrow.right")
                            .frame(maxWidth: .infinity)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(theme.danger)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(theme.danger.opacity(0.12))
                            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(theme.danger.opacity(0.35), lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.top, 2)

                Text("Distraction blocks and sounds are restored when you leave.")
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }
            .padding(26)
            .frame(width: 390)
            .background(theme.bgPrimary)
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .shadow(color: .black.opacity(0.35), radius: 36, y: 18)
        }
        .environment(\.theme, theme)
        .preferredColorScheme(theme.isDark ? .dark : .light)
        .onAppear {
            quote = Self.quotes.randomElement() ?? Self.quotes[0]
        }
    }
}
