import SwiftUI
import AppKit
import ControlCore

@main
struct ControlApp: App {
    @NSApplicationDelegateAdaptor(ControlAppDelegate.self) private var delegate
    @StateObject private var store = ControlStore()

    var body: some Scene {
        WindowGroup("Control") {
            RootView()
                .environmentObject(store)
                .onAppear {
                    delegate.store = store
                    delegate.attachWindows()
                }
                .frame(minWidth: 820, minHeight: 620)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1200, height: 800)
        .commands {
            CommandGroup(replacing: .newItem) { }
            CommandGroup(replacing: .appSettings) {
                Button("Settings…") { store.showSettings = true }
                    .keyboardShortcut(",", modifiers: .command)
            }
            CommandMenu("Control") {
                Button("Quick Note…") { store.showQuickCapture = true }
                    .keyboardShortcut("n", modifiers: [.command, .shift])
                Button("Command Palette…") { store.showCommandPalette = true }
                    .keyboardShortcut("k", modifiers: .command)
                Divider()
                Button(store.activeSession == nil ? "Start Default Session" : "Pause / Resume") {
                    if store.activeSession == nil {
                        _ = store.startSession(mode: store.data.defaultMode, taskIDs: store.data.tasks.filter { !$0.completed }.prefix(1).map(\.id))
                    } else {
                        store.togglePause()
                    }
                }
                .keyboardShortcut("s", modifiers: [.command, .shift])
                Button("Finish Session") { _ = store.stopSession(cancelled: false, force: false) }
                    .disabled(store.activeSession == nil)
                Button("End Session") { store.showLeaveLock = true }
                    .disabled(store.activeSession == nil)
                Divider()
                Button("Tasks") { store.selectedTab = .tasks }.keyboardShortcut("1", modifiers: .command)
                Button("Timer") { store.selectedTab = .timer }.keyboardShortcut("2", modifiers: .command)
                Button("Planner") { store.selectedTab = .planner }.keyboardShortcut("3", modifiers: .command)
                Button("Modes") { store.selectedTab = .modes }.keyboardShortcut("4", modifiers: .command)
                Button("History") { store.selectedTab = .history }.keyboardShortcut("5", modifiers: .command)
                Button("Notes") { store.selectedTab = .notes }.keyboardShortcut("6", modifiers: .command)
                Divider()
                Button("Show Control") { WindowActions.showMainWindow() }
                Button("Quit Control") { NSApp.terminate(nil) }.keyboardShortcut("q", modifiers: .command)
            }
        }

        MenuBarExtra {
            MenuBarContent()
                .environmentObject(store)
        } label: {
            Label(store.menuBarTitle, systemImage: store.menuBarIcon)
        }
        .menuBarExtraStyle(.menu)
    }
}

private struct MenuBarContent: View {
    @EnvironmentObject private var store: ControlStore

    var body: some View {
        if let session = store.activeSession {
            Text("\(session.modeName) · \(store.phaseTitle)")
            Text(store.currentTask?.title ?? session.currentTaskTitle(in: store.data) ?? "No task selected")
            Divider()
            Button(session.isPaused ? "Resume" : "Pause") { store.togglePause() }
            Button("Skip Phase") { store.skipPhase() }
            Button("Complete Current Task") { store.completeCurrentTask() }
                .disabled(store.currentTask == nil)
            Button("Finish Session") { _ = store.stopSession(cancelled: false, force: false) }
            Button("End Session…") { store.showLeaveLock = true; WindowActions.showMainWindow() }
        } else {
            Text("No active session")
            Button("Start \(store.data.defaultMode.name)") {
                _ = store.startSession(mode: store.data.defaultMode)
            }
        }
        Divider()
        Button("Show Control") { WindowActions.showMainWindow() }
        Button("Quick Note…") { store.showQuickCapture = true; WindowActions.showMainWindow() }
        Button("Settings…") { store.showSettings = true; WindowActions.showMainWindow() }
        Divider()
        Button("Quit Control") { NSApp.terminate(nil) }
    }
}
