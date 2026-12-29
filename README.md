<p align="center">
  <img src="./public/orbit-mark.svg" alt="ORBIT logo" width="76" height="76" />
</p>

<h1 align="center">ORBIT</h1>

<p align="center">
  <strong>ORBIT is a modern personal productivity and life management desktop application for Windows, built with React, TypeScript and Tauri.</strong>
</p>

<p align="center">
  <a href="./README.pt-MZ.md">Leia em Português (Moçambique)</a> ·
  <a href="https://github.com/KelvinStonks/ORBIT/releases/latest">Download v1.0.0</a> ·
  <a href="./docs/INSTALLATION.md">Installation</a> ·
  <a href="./docs/FEATURES.md">Features</a> ·
  <a href="./docs/BACKUP-AND-RESTORE.md">Backup &amp; Restore</a> ·
  <a href="./docs/DEVELOPMENT.md">Development</a>
</p>

---

## 1. Identity

- **Name:** ORBIT — Personal Command Center
- **Version:** `v1.0.0` (Data Schema `v1`)
- **Creator:** `Feito por STONKSS07` (`KelvinStonks`)
- **Architecture:** Local-first Windows desktop application powered by Tauri v2, React 18, TypeScript, and Rust
- **Languages:** English (`en`) and Portuguese — Mozambique (`pt-MZ`)

## 2. Overview

ORBIT brings tasks, recurring tasks, projects, Markdown notes, measurable goals, a timestamp-based Pomodoro focus timer, real-data analytics, and local intelligence profiles into one calm, high-contrast command center.

Everything is stored locally on your machine by default (`IndexedDB`, with `localStorage` fallback), with **no account required, no cloud sync, and no tracking telemetry**. The Windows desktop build wraps the frontend in a Tauri v2 native window featuring integrated window controls, optional launch at Windows startup, native Windows 11 toast notifications, and custom full-resolution wallpapers.

## 3. Screenshots

Captured from an isolated demo workspace using built-in sample data (zero personal data):

| Overview — Glass Mode (Dark) | Tasks — List & Queue |
| :---: | :---: |
| ![ORBIT Overview in Glass mode](./docs/screenshots/overview-glass.png) | ![ORBIT Tasks in Glass mode](./docs/screenshots/tasks-glass.png) |

| Goals — Directional Trends | Focus — Pomodoro Timer |
| :---: | :---: |
| ![ORBIT Goals in Glass mode](./docs/screenshots/goals-glass.png) | ![ORBIT Focus in Glass mode](./docs/screenshots/focus-glass.png) |

| Settings — Appearance, Wallpaper, About & Desktop Integration |
| :---: |
| ![ORBIT Settings in Glass mode](./docs/screenshots/settings-glass.png) |

## 4. Features

- **Overview & Performance Markets:** Time-aware greeting, real-time KPI telemetry strip (due today, completed today, pending, overdue, focus today, completion rate), today's task queue, 7-day productivity rhythm chart, and Performance Markets (`7D` / `30D` / `90D` / `1Y` / `1A`) computed strictly from recorded history.
- **Tasks & Recurring Tasks:** Priorities (`low`, `medium`, `high`), statuses (`todo`, `in_progress`, `done`), due dates, project links, filtering, sorting, search, list & Kanban board views (drag-and-drop and keyboard-accessible controls), and recurring task series (daily, weekdays, weekly, monthly, custom).
- **Projects:** Status tracking, deadlines, archive/delete, optional 3D GLB model viewer (Three.js), and real task-derived progress (`completed ÷ total`).
- **Notes:** Two-pane autosaving Markdown editor (headings, emphasis, lists, checklists, code, quotes, links), tags, pinning, and full-text search.
- **Goals:** Measurable targets with units, current/target values, deadlines, status pacing, progress logging, and compact directional sparkline trend charts (blue = rising, red = falling, neutral = unchanged).
- **Focus:** Timestamp-accurate Pomodoro timer (`25 / 5 / 15` with long break every 4th session), optional chime, linked task, and native Windows 11 desktop notifications (Web Notifications in browser runtime).
- **Analytics / Insights:** Real-data charts across tasks, projects, goals, focus sessions, and time windows with honest empty states — nothing is simulated.
- **Intelligence:** Three profiles (`Essential`, `Intelligent`, `Advanced`) offering local rule-based guidance and proactive suggestions. Optional AI gateway infrastructure exists for Advanced mode using OS-secured credentials (no keys bundled or required).
- **Appearance & Liquid Glass:** Dark and Light themes, 5 color accents (`Electric`, `Mint`, `Ion`, `Solar`, `Plasma`), and 4 Liquid Glass modes: `Off`, `Balanced`, `Immersive`, and **`Glass` / `Vidro`** (high-performance zero-blur crystal glass).
- **Custom Wallpaper:** Choose any local image (`PNG`, `JPG/JPEG`, `WebP`, `BMP`) preserving original bytes and aspect ratio (`cover` framing + position control), automatically suppressing Immersive ambient background glows.
- **Windows Desktop Integration:** Frameless integrated titlebar matching ORBIT's active theme/glass mode, native Minimize / Maximize / Restore / Close controls, optional **Start ORBIT with Windows** (off by default), and native **Windows 11 toast notifications**.
- **Backups:** Portable `.orbitbackup` archives (data + optional 3D GLB assets + custom wallpaper bytes), versioned JSON export/import (replace or merge), and automatic safety snapshots before destructive actions.
- **Keyboard-first UX:** `Ctrl+K` or `/` command palette, `C` new task, `G` then `O`/`T`/`P`/`N`/`G`/`F`/`I`/`S` section navigation, `Space` start/pause Focus timer, `Esc` close dialogs.

See [docs/FEATURES.md](./docs/FEATURES.md) for the complete breakdown.

## 5. Tech Stack

| Layer | Technologies |
| --- | --- |
| **Desktop Shell** | Tauri v2 (`2.13.1`), Rust, `windows` (`0.62.2`), `keyring`, `reqwest`, `serde`, `thiserror`, `zeroize` |
| **Frontend** | React 18, TypeScript 5, Vite 5, Three.js (`0.187.0`), `lucide-react` |
| **Typography** | Bundled offline fonts (`@fontsource-variable/inter`, `@fontsource/jetbrains-mono`, `@fontsource/space-grotesk`) |
| **Storage** | IndexedDB (`orbit` / `kv`, `orbit-assets` for GLB models), `localStorage` fallback |
| **Charts** | Dependency-free hand-crafted SVG charts |
| **Testing** | Vitest (`2.1.9`), Playwright (`1.48.2`), Cargo test suite |

## 6. Windows Requirements

- **OS:** Windows 10 (64-bit) or Windows 11 (64-bit)
- **Architecture:** `x64`
- **Runtime:** Microsoft Edge WebView2 Runtime (already pre-installed on Windows 11; if missing, `ORBIT-Setup.exe` includes the official Microsoft WebView2 bootstrapper to install it automatically)
- **No developer tools required:** End users do **not** need Node.js, npm, Rust, or Vite.

## 7. Download & Install

1. Open the latest release: [github.com/KelvinStonks/ORBIT/releases/latest](https://github.com/KelvinStonks/ORBIT/releases/latest)
2. Download **`ORBIT-Setup.exe`** and **`SHA256SUMS.txt`**.
3. *(Recommended)* Verify integrity in PowerShell:
   ```powershell
   Get-FileHash .\ORBIT-Setup.exe -Algorithm SHA256
   ```
   Compare the hash with `SHA256SUMS.txt`.
4. Run `ORBIT-Setup.exe` (installs per-user in `%LOCALAPPDATA%\ORBIT\` without requiring administrator privileges).

> **Note on Windows SmartScreen (Unsigned Binary):** ORBIT v1.0.0 is currently distributed **without a commercial EV/OV code-signing certificate**. Windows SmartScreen may display an *"Unrecognized app"* warning on first launch. Only proceed if you downloaded `ORBIT-Setup.exe` directly from the official GitHub Releases page and verified its SHA-256 checksum.

Full guide (upgrades, silent install, uninstall): [docs/INSTALLATION.md](./docs/INSTALLATION.md).

## 8. Getting Started

1. Launch **ORBIT** from the Start Menu or desktop shortcut.
2. Start with an empty workspace and create your first task (`C` or **+ New task**), or load the built-in **Sample Workspace** (Settings → Data) to explore all views without affecting real history.
3. Press **`Ctrl+K`** (or `/`) at any time to search tasks, projects, notes, and goals or jump directly to any command.

## 9. Launch at Windows Startup

1. Open **Settings**.
2. Scroll to **About ORBIT** → **Windows Application**.
3. Toggle **Start ORBIT with Windows**.

This option is **disabled by default**, stores a single user-scoped entry under the current Windows user's Run key (no duplicates, no admin rights required), and queries the real OS registration state on load.

## 10. Custom Wallpaper

1. Open **Settings → Application Background**.
2. Click **Choose Wallpaper** and select a local `PNG`, `JPG/JPEG`, `WebP`, or `BMP` file.
3. ORBIT validates the file's real format signature (magic bytes), preserves the original file bytes without recompression or blur, and fits the image across the entire window using `cover` framing (preserving aspect ratio).
4. Adjust framing position if needed, or click **Restore default background** at any time.
5. When a custom wallpaper is active in **Liquid Glass Immersive** mode, ambient background light glows are automatically hidden so your image remains crisp and unobstructed.

## 11. Liquid Glass Modes (Including Vidro / Glass)

Open **Settings → Appearance → Glass Mode** to switch between four modes at any time:

| Mode | PT-MZ Name | Characteristics |
| --- | --- | --- |
| **Off** | Desligado | Solid crisp surfaces with zero translucency |
| **Balanced** | Equilibrado | Subtle translucent hierarchy for everyday clarity |
| **Immersive** | Imersivo | Ambient background lighting glows (auto-paused when a custom wallpaper is set) |
| **Glass** | **Vidro** | High-performance crystalline glass with specular highlights, luminous borders, layered transparency, and **zero blur** — keeping custom wallpapers 100% razor-sharp |

All four modes support Dark and Light themes and all 5 color accents.

## 12. Backup & Restore

- **JSON export / import:** Settings → Data exports a validated `orbit-export-YYYY-MM-DD.json` document. Imports validate schema, IDs, enums, and references before applying (`Replace` or `Merge`).
- **Portable `.orbitbackup` archive:** Includes workspace data, optional 3D GLB assets, and custom wallpaper bytes in a single portable file.
- **Automatic safety snapshot:** ORBIT stores an internal recovery snapshot before replace imports, merge imports, resets, or sample workspace loads.
- **App data location (Windows desktop):** `%LOCALAPPDATA%\com.orbit.app`

Full instructions: [docs/BACKUP-AND-RESTORE.md](./docs/BACKUP-AND-RESTORE.md).

## 13. External Services & Optional AI

ORBIT works completely offline for all core features and makes **zero** network requests by default.

Optional provider-key infrastructure (for the `Advanced` intelligence profile) uses native OS credential storage (`keyring` / Windows Credential Manager) and Windows Hello gating where supported. **No API keys, tokens, or cloud endpoints are bundled or required.**

## 14. Project Structure

```text
ORBIT/
├── public/                 # App mark SVG & pre-paint theme initializer
├── src/
│   ├── assistant/          # Context builder & orchestration contracts
│   ├── charts/             # Dependency-free SVG charts & directional sparklines
│   ├── components/         # Shell, integrated titlebar, command palette, modals, UI
│   ├── data/               # Types, schema v1, IndexedDB store, selectors, sample data
│   ├── focus/              # Timestamp-based Pomodoro engine & audio chime
│   ├── graphics3d/         # Optional Three.js GLB viewer & asset validator
│   ├── intelligence/       # Local rules, profiling, proactive engine
│   ├── lib/                # Router, i18n (en / pt-MZ), backup (.orbitbackup), wallpaper, desktop & notifications adapters
│   ├── memory/             # Persistent local memory validation
│   ├── pages/              # Overview, Tasks, Projects, Notes, Goals, Focus, Insights, Intelligence, Settings
│   └── styles/             # Design system tokens, themes & glass-premium.css (zero-blur Glass)
├── src-tauri/
│   ├── capabilities/       # Least-privilege Tauri v2 capability definitions
│   ├── icons/              # Multi-resolution app & installer icons
│   ├── permissions/        # Custom command permissions
│   ├── src/                # Rust backend: autostart, WinRT notifications, wallpaper, auth, provider keys
│   ├── Cargo.toml
│   └── tauri.conf.json
├── tests/                  # Vitest unit tests
├── e2e/                    # Playwright end-to-end tests
├── scripts/                # Layout overflow & screenshot utilities
├── docs/                   # Installation, Features, Backup/Restore, Development & screenshots
├── CHANGELOG.md
├── CONTRIBUTING.md
├── SECURITY.md
├── THIRD_PARTY_NOTICES.md
└── README.pt-MZ.md
```

## 15. Development Setup

Prerequisites: **Node.js 20+**, **npm 9+**, **Rust stable toolchain** (MSVC target on Windows), and **WebView2 Runtime**.

```bash
npm install

# Run web dev server (http://localhost:5173)
npm run dev

# Run Tauri Windows desktop dev app
npm run tauri:dev

# Build production web bundle
npm run build

# Build production Windows executable & NSIS installer
npm run tauri:build
```

See [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) for architecture details and the release maintenance workflow.

## 16. Running Tests

```bash
npm run typecheck    # TypeScript check (tsc -b)
npm run lint         # ESLint
npm test             # Vitest unit tests
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
npm run e2e          # Playwright end-to-end tests (run `npx playwright install chromium` once)
```

## 17. Known Limitations

- **Single-device local storage:** No cloud sync, user accounts, or real-time collaboration. Use `.orbitbackup` or JSON export/import to move or back up data.
- **Unsigned installer:** `ORBIT-Setup.exe` does not include a commercial Authenticode signature yet, so Windows SmartScreen may show an unknown-publisher warning.
- **Focus timer runs while ORBIT is open:** If a timer session expires while ORBIT is closed, it is recorded on the next launch.
- **Notes editor:** Focused on clean, lightweight Markdown (no WYSIWYG toolbar or embedded remote images).
- **Primary desktop target:** Packaged and tested on Windows 10/11 `x64`.

## 18. Support & Contact

For bug reports, questions, or feature suggestions, please open an issue on GitHub:

- **Issues:** [https://github.com/KelvinStonks/ORBIT/issues](https://github.com/KelvinStonks/ORBIT/issues)

---

## Copyright & Usage Rights

**Copyright © 2026 STONKSS07 (`KelvinStonks`). All rights reserved.**

This repository is publicly visible so users and reviewers can inspect the source code and download official releases. **No open-source license (such as MIT, Apache, or GPL) is granted at this time.** Viewing or downloading this repository does **not** automatically grant rights to redistribute, sublicense, republish, modify for distribution, or commercially reuse ORBIT without explicit prior authorization from the creator.

Third-party open-source dependencies retain their respective licenses and attributions — see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
