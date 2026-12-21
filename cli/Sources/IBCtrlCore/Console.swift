import Foundation
#if canImport(Darwin)
import Darwin
#endif

/// Terminal styling shared by every command. Colour is used only when
/// stdout is a terminal and neither `NO_COLOR` nor a dumb terminal says
/// otherwise; the wording never depends on colour, so piped output is
/// identical apart from the escape codes.
public struct Console {
    public let useColor: Bool

    public init(useColor: Bool? = nil, environment: [String: String] = ProcessInfo.processInfo.environment) {
        if let useColor {
            self.useColor = useColor
        } else {
            let noColor = environment["NO_COLOR"] != nil
            let dumb = (environment["TERM"] ?? "") == "dumb"
            self.useColor = !noColor && !dumb && Console.isTerminal(STDOUT_FILENO)
        }
    }

    public static func isTerminal(_ fd: Int32) -> Bool {
        #if canImport(Darwin)
        return isatty(fd) == 1
        #else
        return false
        #endif
    }

    private func styled(_ text: String, _ code: String) -> String {
        guard useColor else { return text }
        return "\u{1B}[\(code)m\(text)\u{1B}[0m"
    }

    public func bold(_ text: String) -> String { styled(text, "1") }
    public func dim(_ text: String) -> String { styled(text, "2") }

    public func print(_ text: String = "") {
        Swift.print(text)
    }

    /// Mirrors the bundled installer's prefix conventions.
    public func stage(_ text: String) {
        Swift.print("==> \(text)")
    }

    public func success(_ text: String) {
        Swift.print(text)
    }

    public func warning(_ text: String) {
        let line = "warning: \(text)"
        FileHandle.standardError.write(Data(styled(line, "33").utf8))
        FileHandle.standardError.write(Data("\n".utf8))
    }

    public func error(_ text: String) {
        let line = "error: \(text)"
        FileHandle.standardError.write(Data(styled(line, "31").utf8))
        FileHandle.standardError.write(Data("\n".utf8))
    }
}

/// Asks yes/no questions. Default is always No; EOF (e.g. piped or closed
/// stdin) is also No, so noninteractive use can never consent by accident.
public protocol Confirming {
    func confirm(_ question: String) -> Bool
}

public struct SystemPrompter: Confirming {
    public let console: Console

    public init(console: Console) {
        self.console = console
    }

    public func confirm(_ question: String) -> Bool {
        // `readLine()` reads standard input; when it is a pipe the same
        // prompt works for scripted confirmations (`printf 'y\n' | ibctrl`).
        print("\(question) [y/N] ", terminator: "")
        fflush(stdout)
        guard let reply = readLine() else { return false }
        let answer = reply.trimmingCharacters(in: .whitespaces).lowercased()
        return answer == "y" || answer == "yes"
    }
}
