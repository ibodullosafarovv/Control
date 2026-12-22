import AppKit
import ApplicationServices

// A self-contained target for testing real macOS input capture in Recordly.
final class DragView: NSView {
    var position = NSPoint(x: 90, y: 58)
    var dragging = false
    override var isFlipped: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
        NSColor.controlBackgroundColor.setFill(); bounds.fill()
        NSColor.separatorColor.setStroke()
        NSBezierPath(roundedRect: NSRect(x: 310, y: 20, width: 180, height: 76), xRadius: 12, yRadius: 12).stroke()
        ("Drop here" as NSString).draw(at: NSPoint(x: 365, y: 48), withAttributes: [.font: NSFont.systemFont(ofSize: 15), .foregroundColor: NSColor.secondaryLabelColor])
        NSColor.systemBlue.setFill()
        NSBezierPath(roundedRect: NSRect(x: position.x - 65, y: position.y - 25, width: 130, height: 50), xRadius: 10, yRadius: 10).fill()
        ("Drag me" as NSString).draw(at: NSPoint(x: position.x - 30, y: position.y - 9), withAttributes: [.font: NSFont.systemFont(ofSize: 15, weight: .medium), .foregroundColor: NSColor.white])
    }
    override func mouseDown(with event: NSEvent) { dragging = true }
    override func mouseDragged(with event: NSEvent) { if dragging { position = convert(event.locationInWindow, from: nil); needsDisplay = true } }
    override func mouseUp(with event: NSEvent) { dragging = false }
}
final class Controller: NSObject {
    let window: NSWindow
    let field = NSTextField(frame: NSRect(x: 35, y: 245, width: 340, height: 30))
    let status = NSTextField(labelWithString: "Ready")
    override init() {
        window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 560, height: 340), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init()
        window.title = "Recordly native input test"
        window.center()
        let view = window.contentView!
        let title = NSTextField(labelWithString: "Native input recording test")
        title.font = .systemFont(ofSize: 21, weight: .semibold); title.frame = NSRect(x: 35, y: 290, width: 450, height: 30); view.addSubview(title)
        field.placeholderString = "Text will appear here"; view.addSubview(field)
        let button = NSButton(title: "Click me", target: self, action: #selector(clicked)); button.frame = NSRect(x: 395, y: 243, width: 120, height: 34); view.addSubview(button)
        status.frame = NSRect(x: 35, y: 210, width: 480, height: 22); view.addSubview(status)
        let drag = DragView(frame: NSRect(x: 35, y: 55, width: 490, height: 115)); view.addSubview(drag)
        window.makeKeyAndOrderFront(nil)
    }
    @objc func clicked() { status.stringValue = "Button clicked" }
    func screenPoint(_ p: NSPoint) -> CGPoint {
        let point = window.convertPoint(toScreen: p)
        let mainHeight = NSScreen.screens.first!.frame.maxY
        return CGPoint(x: point.x, y: mainHeight - point.y)
    }
}
func mouse(_ type: CGEventType, _ point: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap) }
func move(_ from: CGPoint, _ to: CGPoint, duration: Double, dragging: Bool = false) {
    let steps = Int(duration * 60)
    for i in 0...steps {
        let t = Double(i) / Double(steps), e = t*t*(3-2*t)
        mouse(dragging ? .leftMouseDragged : .mouseMoved, CGPoint(x: from.x + (to.x-from.x)*e, y: from.y + (to.y-from.y)*e))
        Thread.sleep(forTimeInterval: duration / Double(steps))
    }
}
func click(_ point: CGPoint) { mouse(.leftMouseDown, point); Thread.sleep(forTimeInterval: 0.09); mouse(.leftMouseUp, point) }
func typeText(_ text: String) {
    for unit in text.utf16 {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)!
            var character = unit; event.keyboardSetUnicodeString(stringLength: 1, unicodeString: &character); event.post(tap: .cghidEventTap)
        }
        Thread.sleep(forTimeInterval: 0.095)
    }
}
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let controller = Controller()
app.activate(ignoringOtherApps: true)
if !AXIsProcessTrusted() {
    print("Accessibility permission is required for the app that launches this test (for example Terminal). Enable it in System Settings > Privacy & Security > Accessibility, then run again.")
    exit(1)
}
DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
    let field = controller.screenPoint(NSPoint(x: 180, y: 260))
    let button = controller.screenPoint(NSPoint(x: 455, y: 260))
    let start = controller.screenPoint(NSPoint(x: 125, y: 112))
    let end = controller.screenPoint(NSPoint(x: 435, y: 112))
    DispatchQueue.global(qos: .userInitiated).async {
        for n in stride(from: 5, through: 1, by: -1) { DispatchQueue.main.async { controller.status.stringValue = "Starting in \(n)…" }; Thread.sleep(forTimeInterval: 1) }
        DispatchQueue.main.async { controller.status.stringValue = "Recording test in progress" }
        let initial = CGEvent(source: nil)!.location
        move(initial, field, duration: 1.2); click(field); Thread.sleep(forTimeInterval: 0.4)
        typeText("Plan the week ahead"); Thread.sleep(forTimeInterval: 0.6)
        move(field, button, duration: 1.1); click(button); Thread.sleep(forTimeInterval: 0.8)
        move(button, start, duration: 1.1); mouse(.leftMouseDown, start); Thread.sleep(forTimeInterval: 0.25)
        move(start, end, duration: 2, dragging: true); Thread.sleep(forTimeInterval: 0.2); mouse(.leftMouseUp, end)
        DispatchQueue.main.async { controller.status.stringValue = "Test complete — hold this frame" }
    }
}
app.run()
