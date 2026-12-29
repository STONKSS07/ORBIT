use zeroize::Zeroizing;

use crate::ai::AiProvider;
use crate::auth::WindowAnchor;

/// Result of a native modal API-key entry dialog.
/// Custom `Debug` always redacts submitted secrets so they can never appear in logs or panic output.
pub(crate) enum KeyEntryDialogOutcome {
    Submitted(Zeroizing<String>),
    Cancelled,
    Unavailable,
    UnsupportedPlatform,
}

impl core::fmt::Debug for KeyEntryDialogOutcome {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::Submitted(_) => f.write_str("Submitted([REDACTED])"),
            Self::Cancelled => f.write_str("Cancelled"),
            Self::Unavailable => f.write_str("Unavailable"),
            Self::UnsupportedPlatform => f.write_str("UnsupportedPlatform"),
        }
    }
}

/// Result of a native modal credential-removal confirmation dialog.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RemoveConfirmDialogOutcome {
    Confirmed,
    Cancelled,
    Unavailable,
    UnsupportedPlatform,
}

/// Injectable abstraction over native modal dialogs for API-key entry and removal confirmation.
pub(crate) trait CredentialDialogPrompter: Send + Sync + 'static {
    fn prompt_for_api_key(
        &self,
        anchor: WindowAnchor,
        provider: AiProvider,
    ) -> KeyEntryDialogOutcome;

    fn confirm_remove_api_key(
        &self,
        anchor: WindowAnchor,
        provider: AiProvider,
    ) -> RemoveConfirmDialogOutcome;
}

/// Dispatches native UI closures onto the thread owning the Tauri `main` window HWND.
pub(crate) trait MainThreadRunner: Send + Sync + 'static {
    fn run_on_main_thread(&self, task: Box<dyn FnOnce() + Send + 'static>) -> Result<(), ()>;
}

/// Production dispatcher backed by `tauri::AppHandle::run_on_main_thread`.
pub(crate) struct TauriMainThreadRunner {
    app: tauri::AppHandle,
}

impl TauriMainThreadRunner {
    pub(crate) fn new(app: tauri::AppHandle) -> Self {
        Self { app }
    }
}

impl MainThreadRunner for TauriMainThreadRunner {
    fn run_on_main_thread(&self, task: Box<dyn FnOnce() + Send + 'static>) -> Result<(), ()> {
        self.app.run_on_main_thread(task).map_err(|_| ())
    }
}
