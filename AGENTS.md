Build and test in the workspace. Leave the copy in /Applications alone unless the user specifically asks to install or restart it.

Use ./build.sh for app changes. It maintains YYYY.M.0-beta.N versions and syncs the app manifest, package files, macOS bundle and release notes. Verify the version before publishing. Keep the README download link pointing to an available release until the new release is published.

Start with PROJECT_STATE.md and the relevant row of docs/architecture.md. Read only the affected sources. Avoid dumping generated HTML, bundles or full logs.

Edit ui/ fragments in place. panel.html and desk.js define their order. Preserve LED indexing, edge-only capture, user settings, platform labels and the signing identity. Check both shared and platform-specific paths when a change crosses that boundary.

Use npm run dev (./build.sh --dev) for unversioned engine and UI iteration, npm run check for behavioral tests and npm run test:preview for visual changes. Investigate mismatches before updating any reference image. npm run release checks, builds and verifies both local archives. Publishing is separate. Read only failed logs in .cache/logs/. Keep PROJECT_STATE.md current at handoff.

Vetro is a third local target. Use `./build.sh vetro` for Samsung changes and `./build.sh all` for shared changes. Read the Vetro section of docs/development.md. Keep TV-specific features in platforms/vetro and shared UI in ui. Preserve the Vetro numeric version scheme and never edit the generated export as source.
