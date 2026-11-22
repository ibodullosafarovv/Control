import SwiftUI
import AppKit

struct SetupWizard: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    @State private var step = 0
    @State private var name = ""
    @FocusState private var nameFocused: Bool

    private let steps = ["Welcome", "How it works", "Make it yours"]

    var body: some View {
        ZStack {
            LinearGradient(colors: [theme.bgPrimary, theme.bgSecondary, theme.bgPrimary],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
                .ignoresSafeArea()

            Circle()
                .fill(theme.accent.opacity(0.16))
                .frame(width: 520, height: 520)
                .blur(radius: 110)
                .offset(x: -280, y: -260)
            Circle()
                .fill(theme.success.opacity(0.10))
                .frame(width: 420, height: 420)
                .blur(radius: 120)
                .offset(x: 320, y: 280)

            VStack(spacing: 0) {
                header
                Spacer(minLength: 12)
                Group {
                    switch step {
                    case 0: welcome
                    case 1: workflow
                    default: personalise
                    }
                }
                .frame(maxWidth: 720)
                .transition(.opacity.combined(with: .offset(y: 10)))
                Spacer(minLength: 20)
                footer
            }
            .padding(34)
        }
        .onAppear {
            name = store.data.settings.userName
            nameFocused = step == 2
        }
        .onChange(of: step) { value in
            if value == 2 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { nameFocused = true }
            }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .fill(theme.accent.opacity(0.18))
                    .frame(width: 42, height: 42)
                Image(systemName: "shield.lefthalf.filled")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(theme.accent)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text("Control")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                Text("Your focus workspace")
                    .font(.system(size: 10.5))
                    .foregroundStyle(theme.textMuted)
            }
            Spacer()
            if step < 2 {
                Button("Skip tour") { step = 2 }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
            }
        }
    }

    private var welcome: some View {
        VStack(spacing: 22) {
            VStack(spacing: 10) {
                Text("A CALMER WAY TO GET THINGS DONE")
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .tracking(1.4)
                    .foregroundStyle(theme.accent)
                Text("Decide what matters.\nProtect the time for it.")
                    .font(.system(size: 38, weight: .bold))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Tasks, plans, and focus sessions in one place.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(theme.textSecondary)
            }

            HStack(spacing: 12) {
                feature("list.bullet.rectangle", "Choose a task", "Know exactly what comes next")
                feature("timer", "Start a session", "Work in a clear, timed sprint")
                feature("shield.lefthalf.filled", "Stay protected", "Keep distracting apps out")
            }
            .padding(.top, 4)
        }
    }

    private func feature(_ symbol: String, _ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(theme.accent)
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
            Text(detail)
                .font(.system(size: 11))
                .foregroundStyle(theme.textMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(theme.bgCard.opacity(0.62))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var workflow: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 8) {
                Text("YOUR FIRST FOCUSED BLOCK")
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .tracking(1.4)
                    .foregroundStyle(theme.accent)
                Text("Three steps. One clear outcome.")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                Text("You can fine-tune everything later. For now, this is all you need to begin.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(theme.textSecondary)
            }
            VStack(spacing: 10) {
                stepRow("01", "Add what you want to finish", "Capture a task in seconds, then choose it for your session.")
                stepRow("02", "Pick a focus mode", "Use Deep Work, Study, or create a mode with your own boundaries.")
                stepRow("03", "Press start — and let Control help", "The timer, progress, and optional distraction blocking work together.")
            }
        }
        .padding(26)
        .background(theme.bgCard.opacity(0.55))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    private func stepRow(_ number: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Text(number)
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .foregroundStyle(theme.accent)
                .frame(width: 30, height: 30)
                .background(theme.accent.opacity(0.12))
                .clipShape(Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                Text(detail)
                    .font(.system(size: 11.5))
                    .foregroundStyle(theme.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
        }
        .padding(12)
        .background(theme.bgSecondary.opacity(0.42))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private var personalise: some View {
        VStack(spacing: 20) {
            ZStack {
                Circle().fill(theme.accent.opacity(0.14)).frame(width: 54, height: 54)
                Image(systemName: "checkmark")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(theme.accent)
            }
            VStack(spacing: 6) {
                Text("Let’s make Control yours.")
                    .font(.system(size: 28, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                Text("What should we call you?")
                    .font(.system(size: 12.5))
                    .foregroundStyle(theme.textMuted)
            }
            TextField("Your name", text: $name)
                .textFieldStyle(.plain)
                .font(.system(size: 18, weight: .semibold))
                .multilineTextAlignment(.center)
                .foregroundStyle(theme.textPrimary)
                .padding(.horizontal, 18)
                .padding(.vertical, 14)
                .frame(maxWidth: 340)
                .background(theme.bgSecondary.opacity(0.7))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(theme.accent.opacity(0.4), lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .focused($nameFocused)
                .onSubmit(finish)
            Text("Used only for greetings and summaries. Change it anytime in Settings.")
                .font(.system(size: 10.5))
                .foregroundStyle(theme.textMuted)

            VStack(spacing: 8) {
                FieldLabel(text: "Theme")
                HStack(spacing: 6) {
                    ForEach(Themes.all) { candidate in
                        Button {
                            store.setTheme(candidate.id)
                        } label: {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(candidate.accent)
                                .frame(width: 24, height: 24)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                                        .stroke(store.data.settings.theme == candidate.id ? theme.textPrimary : theme.border,
                                                lineWidth: store.data.settings.theme == candidate.id ? 2 : 1)
                                )
                        }
                        .buttonStyle(.plain)
                        .help(candidate.name)
                    }
                }
            }
            .padding(.top, 4)
        }
    }

    private var footer: some View {
        HStack {
            HStack(spacing: 7) {
                ForEach(0..<steps.count, id: \.self) { index in
                    Capsule()
                        .fill(index == step ? theme.accent : theme.border)
                        .frame(width: index == step ? 22 : 7, height: 7)
                        .animation(.easeInOut(duration: 0.2), value: step)
                }
            }
            Spacer()
            if step > 0 {
                Button("Back") {
                    withAnimation(.easeInOut(duration: 0.2)) { step -= 1 }
                }
                .buttonStyle(QuietButtonStyle())
            }
            Button(step == 2 ? "Enter Control" : "Continue") {
                if step == 2 {
                    finish()
                } else {
                    withAnimation(.easeInOut(duration: 0.2)) { step += 1 }
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(step == 2 && name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    private func finish() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            nameFocused = true
            return
        }
        store.completeSetup(name: String(trimmed.prefix(40)))
    }
}
