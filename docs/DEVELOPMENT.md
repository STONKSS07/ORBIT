# ORBIT — Development & Release Maintenance Guide

## Prerequisites

- **Node.js 20+** and **npm 9+**
- **Rust stable toolchain** (`x86_64-pc-windows-msvc` on Windows)
- **Microsoft Edge WebView2 Runtime**
- *(Optional, for E2E tests)* Playwright Chromium: `npx playwright install chromium`

## Quick Start

```bash
npm install

# Browser development server (http://localhost:5173)
npm run dev

# Native Windows desktop development app
npm run tauri:dev
```

## Build & Quality Checks

```bash
npm run typecheck                                # TypeScript strict check (tsc -b)
npm run lint                                     # ESLint
npm test                                         # Vitest unit tests
cargo test --manifest-path src-tauri/Cargo.toml  # Rust backend tests
npm run e2e                                      # Playwright end-to-end tests

npm run build                                    # Production web build -> dist/
npm run tauri:build                              # Production Windows executable + NSIS installer
```

## Key Architectural Rules

- **Glass mode (`src/styles/glass-premium.css`):** Keep **zero blur** (no `backdrop-filter: blur`, no `filter: blur/drop-shadow`, neutralize SVG `feGaussianBlur`) so performance remains crisp and custom wallpapers stay razor-sharp.
- **Native Windows notifications (`src-tauri/src/notifications.rs`):** Keep WinRT `ToastNotificationManager` path isolated to Tauri runtime; browser runtime uses Web Notifications (`src/lib/notifications.ts`).
- **Tauri versions:** Keep `tauri`, `wry`, `tao`, and `windows` lockfile versions aligned; avoid unreviewed major upgrades or downgrades.
- **Data schema:** Keep `SCHEMA_VERSION = 1` backward-compatible with existing IndexedDB workspaces, JSON exports, and `.orbitbackup` archives.

## Release Maintenance Workflow (Future Versions)

When preparing a new public release (e.g., `v1.0.1` or `v1.1.0`):

1. **Develop & verify** in your private local working copy (keep ORBIT completely separate from unrelated repositories).
2. **Run full test suite:** `npm run typecheck`, `npm run lint`, `npm test`, `cargo test`, and relevant Playwright E2E specs.
3. **Synchronize version** across all three manifests:
   - `package.json` (`"version"`)
   - `src-tauri/Cargo.toml` (`version`)
   - `src-tauri/tauri.conf.json` (`"version"`)
4. **Update `CHANGELOG.md`** with accurate, factual changes.
5. **Create independent backups** (project + `%LOCALAPPDATA%\com.orbit.app` + previous installer) outside the repository.
6. **Build production installer:** `npm run tauri:build`, copy `ORBIT_X.Y.Z_x64-setup.exe` to `ORBIT-Setup.exe`, and generate `SHA256SUMS.txt` (`Get-FileHash .\ORBIT-Setup.exe -Algorithm SHA256`).
7. **Sanitize & audit public snapshot:** Sync only allowlisted public source files and docs; verify zero secrets, zero private paths, zero personal screenshots, and zero binaries enter Git history.
8. **Push, tag & release:** Push audited commit to `main`, create tag `vX.Y.Z`, publish GitHub Release with `ORBIT-Setup.exe` and `SHA256SUMS.txt`, and verify the public download URL SHA-256 hash.
