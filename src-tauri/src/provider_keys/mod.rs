//! Secure native provider key management (`ANTIGRAVITY-03B`).
//!
//! Coordinates native Win32 modal key entry/confirmation on the main window's UI thread,
//! strict Rust-side `AuthSessionController` authorization & atomic commit-time epoch
//! revalidation, and Windows Credential Manager persistence via `keyring`.
//! Secrets never traverse WebView, DOM, V8, or Tauri IPC.

pub(crate) mod commands;
mod dialog;
mod service;
mod store;
mod win32_dialog;

pub(crate) use service::ProviderKeyService;

#[cfg(test)]
mod tests;
