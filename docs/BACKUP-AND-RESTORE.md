# ORBIT — Backup and Restore Guide

ORBIT is a **local-first** application. Your data is stored only on your computer and is never uploaded to a cloud account. Regular backups protect your workspace against accidental deletion or hardware failure.

## Where Data Lives (Windows Desktop)

- **Workspace & WebView2 state:** `%LOCALAPPDATA%\com.orbit.app`
- **Databases:** IndexedDB `orbit` (object store `kv`, schema `v1`) and `orbit-assets` (optional 3D GLB assets)

## 1. Portable Archive (`.orbitbackup`) — Recommended

From **Settings → Data**:
- **Export `.orbitbackup`:** Saves workspace records, optional 3D GLB models, and exact custom wallpaper bytes into one portable archive.
- **Restore `.orbitbackup`:** Previews the archive contents and validates structure before applying changes.

## 2. JSON Export / Import

From **Settings → Data**:
- **Export JSON:** Downloads `orbit-export-YYYY-MM-DD.json` (`schemaVersion: 1`).
- **Import JSON:** Strictly validates types, required fields, enums, dates, duplicate IDs, and references before modifying anything. Malformed files are rejected with detailed errors.
  - **Replace:** Replaces current data (including settings) with the file.
  - **Merge:** Keeps existing data and settings; for conflicting IDs, the more recently updated record wins.

## 3. Automatic Safety Snapshot

Before any replace import, merge import, reset, or sample workspace load, ORBIT automatically saves a recovery snapshot of your previous state. Use **Settings → Data → Restore backup** to roll back (restoring swaps current and snapshot data so a restore itself can be undone).

## 4. Manual Folder Backup (Windows)

1. Close ORBIT completely (so WebView2 releases file locks).
2. Copy `%LOCALAPPDATA%\com.orbit.app` to a safe external folder or drive.

> **Privacy Reminder:** Local JSON exports and `.orbitbackup` archives are **not** encrypted by default. Store backups securely.
