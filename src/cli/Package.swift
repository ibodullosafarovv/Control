// swift-tools-version: 5.10
import PackageDescription

// ibctrl — the official native CLI for Control.
//
// One canonical installation engine: the website installer
// (src/website/v1/public/install.sh) is embedded into the binary at build time
// (see scripts/release/ibctrl/sync-installer.sh) and executed locally by
// IBCtrlCore's BundledInstallerEngine. No remote script is ever executed.
let package = Package(
    name: "ibctrl",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "ibctrl", targets: ["ibctrl"]),
        .library(name: "IBCtrlCore", targets: ["IBCtrlCore"]),
    ],
    dependencies: [
        .package(url: "https://github.com/apple/swift-argument-parser", from: "1.5.0"),
    ],
    targets: [
        .target(
            name: "IBCtrlCore",
            dependencies: []
        ),
        .executableTarget(
            name: "ibctrl",
            dependencies: [
                .product(name: "ArgumentParser", package: "swift-argument-parser"),
                .target(name: "IBCtrlCore"),
            ]
        ),
        .testTarget(
            name: "IBCtrlCoreTests",
            dependencies: ["IBCtrlCore", "ibctrl"]
        ),
    ]
)
