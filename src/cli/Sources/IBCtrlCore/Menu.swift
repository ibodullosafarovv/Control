import Foundation
#if canImport(Darwin)
import Darwin
#endif

public enum MenuChoice: Equatable {
    case index(Int)
    case cancelled
}

/// Keyboard-driven main menu shown when `ibctrl` runs with no arguments.
///
/// Two renderers, one behaviour:
/// - on a real terminal, an arrow-key menu in raw mode (↑/↓ or k/j to move,
///   Return to select, q or Ctrl-C to cancel);
/// - otherwise (pipe, CI, `TERM=dumb`, or `IBCTRL_MENU=numbered`), a plain
///   numbered list read line-by-line, which also keeps piped tests honest.
public enum InteractiveMenu {
    public static func choose(
        title: String,
        items: [String],
        console: Console,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> MenuChoice {
        guard !items.isEmpty else { return .cancelled }
        let rawOK = Console.isTerminal(STDIN_FILENO)
            && Console.isTerminal(STDOUT_FILENO)
            && environment["TERM"] != "dumb"
            && environment["IBCTRL_MENU"] != "numbered"
        if rawOK {
            return arrowMenu(title: title, items: items, console: console)
        }
        return numberedMenu(title: title, items: items, console: console)
    }

    /// Pure parser for the numbered fallback (first token wins).
    public static func parseNumbered(_ input: String?, count: Int) -> MenuChoice {
        guard let input, count > 0 else { return .cancelled }
        let text = input.trimmingCharacters(in: .whitespaces).lowercased()
        if text == "q" || text == "quit" || text.isEmpty { return .cancelled }
        guard let number = Int(text), (1...count).contains(number) else { return .cancelled }
        return .index(number - 1)
    }

    private static func numberedMenu(title: String, items: [String], console: Console) -> MenuChoice {
        console.print(console.bold(title))
        console.print("")
        for (offset, item) in items.enumerated() {
            console.print("  \(offset + 1)) \(item)")
        }
        console.print("")
        print("Select [1-\(items.count), q]: ", terminator: "")
        fflush(stdout)
        return parseNumbered(readLine(), count: items.count)
    }

    #if canImport(Darwin)
    private static func arrowMenu(title: String, items: [String], console: Console) -> MenuChoice {
        let hint = "↑↓ select · Return choose · q quit"
        var size = winsize()
        if ioctl(STDOUT_FILENO, TIOCGWINSZ, &size) == 0 {
            let width = Int(size.ws_col)
            let height = Int(size.ws_row)
            let longestLine = max(title.count, hint.count, (items.map(\.count).max() ?? 0) + 4)
            if (width > 0 && longestLine >= width) || (height > 0 && items.count + 3 >= height) {
                return numberedMenu(title: title, items: items, console: console)
            }
        }

        var original = termios()
        guard tcgetattr(STDIN_FILENO, &original) == 0 else {
            return numberedMenu(title: title, items: items, console: console)
        }
        var raw = original
        raw.c_lflag &= ~(UInt(ICANON) | UInt(ECHO))
        raw.c_cc.16 = 1 // VMIN = 1 (index 16 on Darwin)
        raw.c_cc.17 = 0 // VTIME = 0 (index 17)
        guard tcsetattr(STDIN_FILENO, TCSANOW, &raw) == 0 else {
            return numberedMenu(title: title, items: items, console: console)
        }
        defer { tcsetattr(STDIN_FILENO, TCSANOW, &original) }

        var selected = 0
        func render(first: Bool) {
            var out = ""
            if !first {
                // Block is title + blank + items + hint = count + 3 lines,
                // and the cursor sits one further line below after the
                // trailing newline; move back onto the title line.
                out += "\u{1B}[\(items.count + 3)A"
            }
            out += "\u{1B}[2K\r" + console.bold(title) + "\r\n"
            out += "\u{1B}[2K\r\r\n"
            for (offset, item) in items.enumerated() {
                let marker = offset == selected ? ">" : " "
                let line = offset == selected ? console.bold(item) : item
                out += "\u{1B}[2K\r  \(marker) \(line)\r\n"
            }
            out += "\u{1B}[2K\r" + console.dim(hint) + "\r\n"
            FileHandle.standardOutput.write(Data(out.utf8))
        }

        render(first: true)
        while true {
            var byte: UInt8 = 0
            let readCount = Darwin.read(STDIN_FILENO, &byte, 1)
            if readCount <= 0 { return .cancelled }
            switch byte {
            case 3, 27:
                if byte == 27 {
                    // Arrow keys arrive as ESC [ A/B; consume them. A bare
                    // ESC also cancels.
                    var second: UInt8 = 0
                    var third: UInt8 = 0
                    if Darwin.read(STDIN_FILENO, &second, 1) == 1,
                       second == UInt8(ascii: "["),
                       Darwin.read(STDIN_FILENO, &third, 1) == 1 {
                        if third == UInt8(ascii: "A") {
                            selected = (selected + items.count - 1) % items.count
                            render(first: false)
                            continue
                        } else if third == UInt8(ascii: "B") {
                            selected = (selected + 1) % items.count
                            render(first: false)
                            continue
                        }
                    }
                }
                return .cancelled
            case 13, 10: // Return
                return .index(selected)
            case UInt8(ascii: "q"):
                return .cancelled
            case UInt8(ascii: "k"):
                selected = (selected + items.count - 1) % items.count
                render(first: false)
            case UInt8(ascii: "j"):
                selected = (selected + 1) % items.count
                render(first: false)
            default:
                continue
            }
        }
    }
    #endif
}
