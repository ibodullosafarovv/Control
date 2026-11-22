import Foundation
import Carbon.HIToolbox

/// A system-wide shortcut registered through Carbon. Unlike an NSEvent global
/// monitor this does not require Accessibility permission, which keeps the
/// quick-capture shortcut available on a fresh install.
final class GlobalHotkey {
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private let action: () -> Void

    init(action: @escaping () -> Void) {
        self.action = action
    }

    deinit { unregister() }

    @discardableResult
    func register(keyCode: UInt32 = UInt32(kVK_ANSI_N),
                  modifiers: UInt32 = UInt32(cmdKey | shiftKey)) -> Bool {
        unregister()
        let signature = OSType(0x434E5452) // 'CNTR'
        let hotKeyID = EventHotKeyID(signature: signature, id: 1)
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard),
                                 eventKind: UInt32(kEventHotKeyPressed))
        let context = Unmanaged.passUnretained(self).toOpaque()
        let installStatus = InstallEventHandler(GetApplicationEventTarget(), { _, _, userData in
            guard let userData else { return noErr }
            let hotkey = Unmanaged<GlobalHotkey>.fromOpaque(userData).takeUnretainedValue()
            DispatchQueue.main.async { hotkey.action() }
            return noErr
        }, 1, &type, context, &handler)
        guard installStatus == noErr else { return false }
        let status = RegisterEventHotKey(keyCode, modifiers, hotKeyID,
                                         GetApplicationEventTarget(), 0, &hotKey)
        if status != noErr {
            unregister()
            return false
        }
        return true
    }

    func unregister() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
        if let handler { RemoveEventHandler(handler) }
        handler = nil
    }
}
