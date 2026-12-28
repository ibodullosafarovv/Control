import Darwin
import Dispatch
import IBCtrlCore

// Foundation starts the installer in a separate process group. The CLI stays
// alive and forwards terminal signals to that group so its cleanup trap runs
// before the lock is released.
private func installerSignalHandler(_ signal: Int32) {}

struct CLIEngine: EngineRunning {
    func install(release: Release, launch: Bool, destDir: String?, allowUnsigned: Bool,
                 onOutput: @escaping (EngineOutput) -> Void) throws -> Int32 {
        let previousInt = signal(SIGINT, installerSignalHandler)
        let previousTerm = signal(SIGTERM, installerSignalHandler)
        let queue = DispatchQueue(label: "ibctrl.installer-signals")
        var childPID: Int32?
        var pending: [Int32] = []
        let sources = [SIGINT, SIGTERM].map { number in
            let source = DispatchSource.makeSignalSource(signal: number, queue: queue)
            source.setEventHandler {
                if let childPID {
                    _ = kill(-childPID, number)
                } else {
                    pending.append(number)
                }
            }
            source.resume()
            return source
        }
        defer {
            for source in sources { source.cancel() }
            _ = signal(SIGINT, previousInt)
            _ = signal(SIGTERM, previousTerm)
        }
        let engine = BundledInstallerEngine(processChanged: { pid in
            queue.sync {
                childPID = pid
                if let pid {
                    for number in pending { _ = kill(-pid, number) }
                    pending.removeAll()
                }
            }
        })
        return try engine.install(release: release, launch: launch, destDir: destDir,
                                  allowUnsigned: allowUnsigned, onOutput: onOutput)
    }
}
