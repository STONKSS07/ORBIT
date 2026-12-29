# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.0.x` | Yes |

## Security & Privacy Architecture

- **Local-first by default:** User data lives in local `IndexedDB` (`%LOCALAPPDATA%\com.orbit.app` on Windows desktop). ORBIT sends zero analytics, telemetry, or network requests during normal operation.
- **Strict Content Security Policy (CSP):** Enforced in `src-tauri/tauri.conf.json` (`default-src 'self'`, `frame-src 'none'`, `connect-src 'self' blob:`).
- **Least-privilege Tauri v2 capabilities:** Only explicit window, autostart, notification, and wallpaper commands are granted to the main window; no unrestricted shell or filesystem access is exposed.
- **Wallpaper validation:** Local images are checked by file signature (magic bytes) rather than file extension alone.
- **Optional AI credentials:** When optional provider-key support is used, secrets are stored in the OS credential vault (`keyring` / Windows Credential Manager) rather than plain-text JSON exports or `IndexedDB`, and protected with Windows Hello gating where configured.
- **Unencrypted local workspace notice:** Tasks, projects, notes, goals, and local backups (`.orbitbackup` / JSON) are **not** encrypted at rest by default. Protect your Windows account and backup archives accordingly.

## Reporting a Vulnerability

If you discover a security issue in ORBIT, please report it responsibly without posting secrets or exploit details publicly:

- Open a minimal issue on [GitHub Issues](https://github.com/KelvinStonks/ORBIT/issues) asking for a private contact channel, or use GitHub's private vulnerability reporting if enabled on the repository.
- Never attach real API keys, tokens, passwords, or private `.orbitbackup` archives.
