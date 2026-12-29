# ORBIT — Windows Installation Guide

## System Requirements

- **Operating System:** Windows 10 (64-bit) or Windows 11 (64-bit)
- **Architecture:** `x64`
- **WebView2 Runtime:** Microsoft Edge WebView2 Runtime (pre-installed on Windows 11). If missing on Windows 10, `ORBIT-Setup.exe` downloads and runs the official Microsoft WebView2 bootstrapper automatically.
- **No developer tools required:** Node.js, npm, Rust, and Vite are **not** required to install or use ORBIT.

## Download & Verify

1. Download **`ORBIT-Setup.exe`** and **`SHA256SUMS.txt`** from the official GitHub Releases page:
   [https://github.com/KelvinStonks/ORBIT/releases/latest](https://github.com/KelvinStonks/ORBIT/releases/latest)
2. Open PowerShell in your Downloads folder and verify the checksum:
   ```powershell
   Get-FileHash .\ORBIT-Setup.exe -Algorithm SHA256
   Get-Content .\SHA256SUMS.txt
   ```
   Both SHA-256 values must match identically.

## Standard Installation

1. Double-click `ORBIT-Setup.exe`.
2. ORBIT installs per-user under `%LOCALAPPDATA%\ORBIT\ORBIT.exe` (no administrator privileges required).
3. Launch **ORBIT** from the Start Menu or desktop shortcut.

## Digital Signature & Windows SmartScreen

ORBIT `v1.0.0` is **not signed with a commercial Authenticode certificate** yet. Windows SmartScreen may show a blue prompt saying *"Windows protected your PC"*:

1. Confirm you downloaded `ORBIT-Setup.exe` from `https://github.com/KelvinStonks/ORBIT/releases`.
2. Verify the SHA-256 hash matches `SHA256SUMS.txt`.
3. Click **More info** → **Run anyway**.

## Upgrading Existing Installations

1. Close ORBIT completely before upgrading.
2. *(Recommended)* Create a quick backup via **Settings → Data** (`.orbitbackup` or JSON export).
3. Run the new `ORBIT-Setup.exe`.
4. Your workspace data in **`%LOCALAPPDATA%\com.orbit.app`** is preserved across upgrades.

## Silent Install (Optional)

```powershell
Start-Process -FilePath .\ORBIT-Setup.exe -ArgumentList "/S", "/D=$env:LOCALAPPDATA\ORBIT" -Wait
```

## Uninstalling

Uninstall ORBIT via **Windows Settings → Apps → Installed apps → ORBIT → Uninstall**.
To also remove local data after exporting any backup you want to keep, delete `%LOCALAPPDATA%\com.orbit.app`.
