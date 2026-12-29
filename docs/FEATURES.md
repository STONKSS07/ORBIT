# ORBIT — Features Guide

## Core Pages

1. **Overview**
   - Time-aware greeting and live KPI telemetry strip (due today, completed today, pending, overdue, focus today, completion rate).
   - Quick-add task queue and uniform 7-day weekly rhythm telemetry bar chart (only real completion events fill days).
   - **Performance Markets:** Real-history trend tracking across four periods: `7D`, `30D`, `90D`, and `1Y` (`1A` in PT-MZ).
2. **Tasks & Recurring Tasks**
   - Create, edit, complete, delete, filter, search, and sort tasks with priority (`low`, `medium`, `high`), status (`todo`, `in_progress`, `done`), due date, and project link.
   - Switch between **List** and **Kanban** views (drag-and-drop plus accessible move controls).
   - Support for recurring series (`daily`, `weekdays`, `weekly`, `monthly`, `custom`).
3. **Projects**
   - Track status, priority, start date, deadline, archiving, and linked tasks.
   - Progress is strictly derived from real tasks (`completed ÷ total`).
   - Optional local **3D GLB viewer** (Three.js) for project reference models stored in `IndexedDB` (`orbit-assets`).
4. **Notes**
   - Two-pane autosaving Markdown editor supporting headings, emphasis, lists, checklists, quotes, code, and links.
   - Tags, pinning, timestamps, and full-text search.
5. **Goals**
   - Measurable goals with unit, target, current value, deadline, and pace status.
   - Manual progress updates recorded chronologically in `goal.log`.
   - Compact directional sparklines inside each card: **blue** = rising, **red** = falling, **neutral** = unchanged.
6. **Focus**
   - Timestamp-based Pomodoro timer (`25 / 5 / 15` with long break every 4th focus session).
   - Accurate across background tabs and app restarts, with optional chime and task link.
   - Uses **native Windows 11 toast notifications** on desktop and Web Notifications in the browser.
7. **Analytics / Insights**
   - Real-data charts across tasks, projects, goals, focus sessions, and windows with honest empty states.
8. **Intelligence**
   - Three profiles: `Essential`, `Intelligent`, and `Advanced`.
   - Local rule-based guidance and proactive notifications without requiring cloud APIs.
9. **Settings**
   - Language (`en` / `pt-MZ`), theme (`Dark` / `Light`), 5 color accents (`Electric`, `Mint`, `Ion`, `Solar`, `Plasma`), motion preference, **Glass Mode**, **Application Background (Wallpaper)**, Focus & Notifications, Backup & Data, **About ORBIT** (`Feito por STONKSS07`), and **Windows Application** (Launch at Windows startup).

## Liquid Glass Modes

| Mode | PT-MZ | Visual Character |
| --- | --- | --- |
| `Off` | `Desligado` | Crisp opaque surfaces |
| `Balanced` | `Equilibrado` | Subtle translucency |
| `Immersive` | `Imersivo` | Ambient background glows (auto-suppressed when custom wallpaper is active) |
| `Glass` | `Vidro` | High-performance crystalline glass with specular highlights, luminous edges, and **zero blur** |

## Custom Wallpaper

- Supports `PNG`, `JPG/JPEG`, `WebP`, and `BMP`.
- Validates real binary file headers (magic bytes).
- Preserves original file bytes with zero recompression, zero blur, and automatic `cover` aspect-ratio framing plus position adjustment.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` or `/` | Open command palette / global search |
| `C` | Create new task |
| `G` then `O` | Go to Overview |
| `G` then `T` | Go to Tasks |
| `G` then `P` | Go to Projects |
| `G` then `N` | Go to Notes |
| `G` then `G` | Go to Goals |
| `G` then `F` | Go to Focus |
| `G` then `I` | Go to Insights |
| `G` then `S` | Go to Settings |
| `Space` (on Focus) | Start or pause timer |
| `Esc` | Close modal or palette |
