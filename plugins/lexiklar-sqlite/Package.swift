// swift-tools-version: 5.9
import Foundation
import PackageDescription

// Capacitor 9 builds against the app's own `@capacitor/ios`, linked by `cap sync` at
// `ios/App/CapApp-SPM/symlinks/capacitor-ios`. This package is read from two places —
// `plugins/lexiklar-sqlite` (tests) and pnpm's hard-linked copy under `node_modules/.pnpm`
// (app build) — so the link is found by walking up from wherever the manifest sits, instead of
// the fixed relative path `cap sync` would write. The dependency uses variables on purpose:
// `cap sync` only rewrites `.package(...)` calls that name Capacitor literally.
let capacitorLink = "ios/App/CapApp-SPM/symlinks/capacitor-ios"
let capacitorPackageName = "capacitor-ios"

func findCapacitorPackage() -> String {
    var dir = URL(fileURLWithPath: Context.packageDirectory)
    while dir.path != "/" {
        let candidate = dir.appendingPathComponent(capacitorLink)
        if FileManager.default.fileExists(atPath: candidate.appendingPathComponent("Package.swift").path) {
            return candidate.path
        }
        dir.deleteLastPathComponent()
    }
    fatalError("\(capacitorLink) not found above \(Context.packageDirectory) — run `npx cap sync ios` first")
}

let package = Package(
    name: "LexiklarSqlite",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "LexiklarSqlite",
            targets: ["LexiklarSqlitePlugin"])
    ],
    dependencies: [
        .package(name: capacitorPackageName, path: findCapacitorPackage())
    ],
    targets: [
        // Core SQLite wrapper — no Capacitor dependency, unit-tested on its own.
        .target(
            name: "SqliteDb",
            path: "ios/SqliteDb"),
        .target(
            name: "LexiklarSqlitePlugin",
            dependencies: [
                "SqliteDb",
                .product(name: "Capacitor", package: capacitorPackageName)
            ],
            path: "ios/Plugin"),
        .testTarget(
            name: "LexiklarSqlitePluginTests",
            dependencies: ["SqliteDb"],
            path: "ios/Tests/LexiklarSqlitePluginTests",
            resources: [.copy("Fixtures")])
    ]
)
