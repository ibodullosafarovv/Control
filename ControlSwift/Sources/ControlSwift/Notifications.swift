import Foundation
import AppKit
import UserNotifications

/// Thin wrapper around UserNotifications. A bare SwiftPM executable has no
/// bundle identifier, and UNUserNotificationCenter requires one, so we fall
/// back to a simple system beep there instead of crashing.
enum Notifications {
    private static let phaseIdentifier = "control.swift.phase"

    static var supported: Bool {
        Bundle.main.bundleIdentifier != nil
    }

    static func requestAuthorization() {
        guard supported else { return }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    static func send(title: String, body: String, sound: Bool = true) {
        guard supported else {
            NSSound.beep()
            return
        }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        if sound { content.sound = .default }
        let request = UNNotificationRequest(identifier: "control.swift.\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    static func schedulePhase(title: String, body: String, after seconds: TimeInterval) {
        guard supported else { return }
        cancelPhase()
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)
        let request = UNNotificationRequest(identifier: phaseIdentifier, content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    static func cancelPhase() {
        guard supported else { return }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [phaseIdentifier])
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [phaseIdentifier])
    }
}
