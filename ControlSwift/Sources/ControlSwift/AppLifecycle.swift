import AppKit
import ControlCore

@MainActor
final class ControlAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    weak var store: ControlStore?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        Notifications.requestAuthorization()
        store?.applyLaunchAtLogin()
        attachWindows()
        // Cold-start URLs arrive before the SwiftUI scene exists on some
        // macOS versions; the arguments are still available here.
        for argument in CommandLine.arguments where argument.lowercased().hasPrefix("control://") {
            _ = store?.handleControlURL(argument)
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            _ = store?.handleControlURL(url.absoluteString)
        }
    }

    func attachWindows() {
        for window in NSApp.windows where window.canBecomeMain {
            window.delegate = self
            window.titlebarAppearsTransparent = true
            window.titlebarSeparatorStyle = .none
            window.titleVisibility = .hidden
            window.isMovableByWindowBackground = true
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        WindowActions.showMainWindow()
        return true
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard let store else { return true }
        if store.data.activeSession != nil {
            store.showLeaveLock = true
            return false
        }
        sender.orderOut(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let store else { return .terminateNow }
        if store.data.activeSession != nil {
            let alert = NSAlert()
            alert.messageText = "End your session and quit?"
            alert.informativeText = "Accumulated work of at least one minute will be saved, and website and app restrictions will be released. SelfControl blocks last until their own expiry."
            alert.addButton(withTitle: "End session & quit")
            alert.addButton(withTitle: "Keep going")
            alert.alertStyle = .warning
            guard alert.runModal() == .alertFirstButtonReturn else { return .terminateCancel }
            store.endSessionImmediately(cancelled: true)
        }
        store.reconcileShield()
        if let error = store.blockingStatus.error {
            let alert = NSAlert()
            alert.messageText = "Shield cleanup needs attention"
            alert.informativeText = "\(error)\n\nNative hosts rules expire automatically within two minutes. Quit anyway?"
            alert.addButton(withTitle: "Quit")
            alert.addButton(withTitle: "Cancel")
            guard alert.runModal() == .alertFirstButtonReturn else { return .terminateCancel }
        }
        store.saveNow()
        return .terminateNow
    }

    func applicationWillTerminate(_ notification: Notification) {
        store?.saveNow()
        store?.reconcileShield()
    }
}

enum WindowActions {
    static func showMainWindow() {
        NSApp.activate(ignoringOtherApps: true)
        if let window = NSApp.windows.first(where: { $0.canBecomeMain && !($0 is NSPanel) }) {
            window.makeKeyAndOrderFront(nil)
        } else {
            NSApp.windows.first?.makeKeyAndOrderFront(nil)
        }
    }

    static func hideMainWindow() {
        NSApp.windows.first(where: { $0.canBecomeMain })?.orderOut(nil)
    }
}
