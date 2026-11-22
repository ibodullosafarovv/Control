import Foundation
import Darwin
import ControlCore

// A deliberately narrow privilege boundary: fixed files, validated domains,
// short leases, no client-provided paths, commands, or hosts-file content.
let stateRoot = URL(fileURLWithPath: "/var/db/control-swift", isDirectory: true)
let hostsURL = URL(fileURLWithPath: "/private/etc/hosts")

func fail(_ text: String) -> Never {
    FileHandle.standardError.write(Data((text + "\n").utf8))
    exit(1)
}

func flushDNS() {
    for (path, arguments) in [("/usr/bin/dscacheutil", ["-flushcache"]), ("/usr/bin/killall", ["-HUP", "mDNSResponder"])] {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try? process.run()
        process.waitUntilExit()
    }
}

do {
    guard geteuid() == 0, CommandLine.arguments.count == 2 else {
        fail("Installed helper requires root and one operation.")
    }
    let command = CommandLine.arguments[1]
    guard ["apply", "clear", "status", "expire"].contains(command) else { fail("Unknown operation") }

    var info = stat()
    guard lstat(stateRoot.path, &info) == 0, info.st_uid == 0, (info.st_mode & S_IFMT) == S_IFDIR,
          info.st_mode & 0o022 == 0 else { fail("Unsafe helper state directory") }
    let fd = open(stateRoot.appendingPathComponent("lock").path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
    guard fd >= 0, flock(fd, LOCK_EX) == 0 else { fail("Cannot lock hosts state") }
    defer { close(fd) }

    guard lstat(hostsURL.path, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { fail("Hosts must be a regular file") }
    let leaseURL = stateRoot.appendingPathComponent("lease.json")
    let current = try String(contentsOf: hostsURL, encoding: .utf8)
    if command == "status" {
        print(current.contains(HostsRules.begin) ? "active" : "inactive")
        exit(0)
    }

    var lease: HostsLease?
    if command == "apply" {
        let bytes = FileHandle.standardInput.readData(ofLength: 131073)
        guard bytes.count <= 131072 else { fail("Request too large") }
        lease = try JSONDecoder().decode(HostsLease.self, from: bytes).validated(now: Date())
    } else if command == "expire",
              let bytes = try? Data(contentsOf: leaseURL),
              let saved = try? JSONDecoder().decode(HostsLease.self, from: bytes),
              saved.expires > Date() {
        exit(0)
    }

    let updated = try HostsRules.replacing(current, domains: lease?.domains ?? [])
    // Persist the lease first; a crash before the hosts write is harmless.
    if let lease { try JSONEncoder().encode(lease).write(to: leaseURL, options: .atomic) }
    if updated != current {
        let backup = stateRoot.appendingPathComponent("hosts-before-first-write")
        if !FileManager.default.fileExists(atPath: backup.path) {
            try Data(current.utf8).write(to: backup, options: .withoutOverwriting)
        }
        try Data(updated.utf8).write(to: hostsURL, options: .atomic)
        chmod(hostsURL.path, 0o644)
        guard try String(contentsOf: hostsURL, encoding: .utf8) == updated else { fail("Hosts readback failed") }
        flushDNS()
    }
    if lease == nil, FileManager.default.fileExists(atPath: leaseURL.path) {
        try FileManager.default.removeItem(at: leaseURL)
    }
    print(lease == nil ? "inactive" : "active")
} catch {
    fail(error.localizedDescription)
}
