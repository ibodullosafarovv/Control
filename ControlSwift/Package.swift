// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "ControlSwift",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "ControlSwift", targets: ["ControlSwift"]),
        .executable(name: "ControlHostsHelper", targets: ["ControlHostsHelper"])
    ],
    targets: [
        .target(
            name: "ControlCore",
            path: "Sources/ControlCore"
        ),
        .executableTarget(
            name: "ControlSwift",
            dependencies: ["ControlCore"],
            path: "Sources/ControlSwift",
            resources: [.copy("Resources")]
        ),
        .executableTarget(
            name: "ControlHostsHelper",
            dependencies: ["ControlCore"],
            path: "Sources/ControlHostsHelper"
        ),
        .testTarget(
            name: "ControlCoreTests",
            dependencies: ["ControlCore"],
            path: "Tests/ControlCoreTests"
        )
    ]
)
