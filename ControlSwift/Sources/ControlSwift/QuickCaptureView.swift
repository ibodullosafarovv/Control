import SwiftUI
import AppKit
import ControlCore

struct QuickCaptureView: View {
    @EnvironmentObject private var store: ControlStore
    var onClose: () -> Void

    @State private var text = ""
    @FocusState private var focused: Bool

    private var theme: Theme { store.theme }

    private var linkedFolderID: String? {
        guard let session = store.data.activeSession else { return nil }
        return store.data.noteFolders.first { $0.modeId == session.modeId }?.id
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Quick Note")
                    .textCase(.uppercase)
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .tracking(1.8)
                Spacer()
                Text("Esc to dismiss")
                    .font(.system(size: 10, design: .monospaced))
            }
            .foregroundStyle(theme.textMuted)

            TextEditor(text: $text)
                .font(.system(size: 14))
                .foregroundStyle(theme.textPrimary)
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(theme.bgSecondary)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                .focused($focused)
                .overlay(alignment: .topLeading) {
                    if text.isEmpty {
                        Text("Capture it before it evaporates…")
                            .font(.system(size: 14))
                            .foregroundStyle(theme.textMuted)
                            .padding(12)
                            .allowsHitTesting(false)
                    }
                }

            HStack(spacing: 8) {
                Text("Saves to your current task & mode")
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
                Spacer(minLength: 0)
                Button("Save ⌘↵", action: save)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(theme.accentText)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    .background(theme.accent)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .buttonStyle(.plain)
                    .opacity(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.4 : 1)
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .keyboardShortcut(.return, modifiers: [.command])
            }
        }
        .padding(12)
        .frame(minWidth: 320, minHeight: 230)
        .background(theme.bgPrimary)
        .environment(\.theme, theme)
        .preferredColorScheme(theme.isDark ? .dark : .light)
        .onAppear {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { focused = true }
        }
        .onExitCommand { onClose() }
    }

    private func save() {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        _ = store.addNote(trimmed, folderId: linkedFolderID)
        onClose()
    }
}


@MainActor
final class QuickCaptureWindowController: NSObject, ObservableObject, NSWindowDelegate {
    private var captureWindow: NSPanel?
    private var didClose: (() -> Void)?

    func show(store: ControlStore, onClose: @escaping () -> Void) {
        if let captureWindow {
            captureWindow.makeKeyAndOrderFront(nil)
            return
        }
        didClose = onClose
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 400, height: 302),
                            styleMask: [.titled, .closable, .resizable],
                            backing: .buffered, defer: false)
        panel.title = "Quick Note"
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.minSize = NSSize(width: 320, height: 260)
        panel.delegate = self
        panel.contentView = NSHostingView(rootView: QuickCaptureView(onClose: { [weak self] in self?.close() })
            .environmentObject(store))
        let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let screen {
            panel.setFrameOrigin(NSPoint(x: screen.frame.midX - 200, y: screen.frame.midY - 165))
        } else { panel.center() }
        captureWindow = panel
        panel.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func close() { captureWindow?.close() }

    func windowWillClose(_ notification: Notification) {
        captureWindow = nil
        let callback = didClose
        didClose = nil
        callback?()
    }
}
