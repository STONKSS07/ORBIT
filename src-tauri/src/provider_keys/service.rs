use std::sync::{Arc, Condvar, Mutex};

use crate::ai::credentials::validate_api_key_format;
use crate::ai::{AiProvider, ProviderCredentialStatus};
use crate::auth::{AiAuthError, AuthSessionController, WindowAnchor};

use super::dialog::{
    CredentialDialogPrompter, KeyEntryDialogOutcome, MainThreadRunner, RemoveConfirmDialogOutcome,
    TauriMainThreadRunner,
};
use super::store::{map_gateway_store_error, CredentialStore, KeyringCredentialStore};
use super::win32_dialog::Win32CredentialDialogPrompter;

struct DialogSync {
    in_progress: Mutex<bool>,
    idle_cv: Condvar,
}

impl DialogSync {
    fn new() -> Self {
        Self {
            in_progress: Mutex::new(false),
            idle_cv: Condvar::new(),
        }
    }
}

/// Exclusive RAII lease guaranteeing at most one native modal credential dialog is active
/// at a time. Owned by the UI-thread dialog closure while the modal window is open, then
/// transferred back to the async service through the completion channel so dropping the
/// outer IPC future never clears the lease prematurely and never commits a detached secret.
struct DialogLease {
    sync: Arc<DialogSync>,
    released: bool,
}

impl DialogLease {
    fn try_acquire(sync: &Arc<DialogSync>) -> Result<Self, AiAuthError> {
        let mut active = sync.in_progress.lock().unwrap_or_else(|e| e.into_inner());
        if *active {
            return Err(AiAuthError::DialogInProgress);
        }
        *active = true;
        Ok(Self {
            sync: Arc::clone(sync),
            released: false,
        })
    }

    fn release(mut self) {
        if !self.released {
            let mut active = self
                .sync
                .in_progress
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            *active = false;
            self.released = true;
            drop(active);
            self.sync.idle_cv.notify_all();
        }
    }
}

impl Drop for DialogLease {
    fn drop(&mut self) {
        if !self.released {
            let mut active = self
                .sync
                .in_progress
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            *active = false;
            self.released = true;
            drop(active);
            self.sync.idle_cv.notify_all();
        }
    }
}

/// Native Rust service coordinating provider credential status, modal Win32 key entry,
/// modal Win32 removal confirmation, and atomic `AuthSessionController` commit revalidation.
pub(crate) struct ProviderKeyService {
    auth: Arc<AuthSessionController>,
    store: Arc<dyn CredentialStore>,
    prompter: Arc<dyn CredentialDialogPrompter>,
    runner: Arc<dyn MainThreadRunner>,
    dialog_sync: Arc<DialogSync>,
}

impl ProviderKeyService {
    /// Creates the production service wired to Windows Credential Manager (`keyring`),
    /// `Win32CredentialDialogPrompter`, and `TauriMainThreadRunner`.
    /// Performs zero startup dialogs, zero keyring accesses, and zero network calls.
    pub(crate) fn new_system(app: tauri::AppHandle, auth: Arc<AuthSessionController>) -> Self {
        Self::new(
            auth,
            Arc::new(KeyringCredentialStore),
            Arc::new(Win32CredentialDialogPrompter::new()),
            Arc::new(TauriMainThreadRunner::new(app)),
        )
    }

    pub(crate) fn new(
        auth: Arc<AuthSessionController>,
        store: Arc<dyn CredentialStore>,
        prompter: Arc<dyn CredentialDialogPrompter>,
        runner: Arc<dyn MainThreadRunner>,
    ) -> Self {
        Self {
            auth,
            store,
            prompter,
            runner,
            dialog_sync: Arc::new(DialogSync::new()),
        }
    }

    /// Queries non-sensitive credential status for `provider`.
    /// Requires an `Unlocked` session with `AiInference` OR `AiProviderManage` (no step-up).
    /// Fails closed with `Locked` or `CapabilityDenied` without touching the credential store.
    /// Never updates `last_used_at`.
    pub(crate) async fn status(
        &self,
        provider: AiProvider,
    ) -> Result<ProviderCredentialStatus, AiAuthError> {
        self.auth.require_provider_status_access()?;

        let store = Arc::clone(&self.store);
        tauri::async_runtime::spawn_blocking(move || store.status(provider))
            .await
            .map_err(|_| AiAuthError::CredentialStoreUnavailable)
    }

    /// Runs the native modal Win32 key-entry flow for `provider` and persists directly to
    /// Windows Credential Manager without any secret crossing WebView or IPC.
    pub(crate) async fn set_key(
        &self,
        anchor: WindowAnchor,
        provider: AiProvider,
    ) -> Result<ProviderCredentialStatus, AiAuthError> {
        // Pre-dialog authorization: requires Unlocked + AiProviderManage + valid step-up (<= 300s).
        let start_epoch = self.auth.require_provider_manage_step_up()?;

        // Acquire exclusive modal dialog lease without holding AuthSessionController's mutex.
        let dialog_lease = DialogLease::try_acquire(&self.dialog_sync)?;

        let (tx, mut rx) = tauri::async_runtime::channel(1);
        let prompter = Arc::clone(&self.prompter);
        let dispatch_result = self.runner.run_on_main_thread(Box::new(move || {
            let outcome = prompter.prompt_for_api_key(anchor, provider);
            // Move both `outcome` (including Zeroizing<String>) and `dialog_lease` across the channel.
            // If the outer IPC future was dropped while the dialog was open, `try_send` fails and
            // immediately drops & zeroizes any submitted secret while releasing `dialog_lease`.
            let _ = tx.try_send((outcome, dialog_lease));
        }));

        if dispatch_result.is_err() {
            return Err(AiAuthError::DialogUnavailable);
        }

        let Some((outcome, dialog_lease)) = rx.recv().await else {
            return Err(AiAuthError::DialogUnavailable);
        };

        let secret = match outcome {
            KeyEntryDialogOutcome::Submitted(secret) => secret,
            KeyEntryDialogOutcome::Cancelled => {
                dialog_lease.release();
                return Err(AiAuthError::DialogCancelled);
            }
            KeyEntryDialogOutcome::Unavailable => {
                dialog_lease.release();
                return Err(AiAuthError::DialogUnavailable);
            }
            KeyEntryDialogOutcome::UnsupportedPlatform => {
                dialog_lease.release();
                return Err(AiAuthError::UnsupportedPlatform);
            }
        };

        // Validate key length & character rules in Rust before touching Credential Manager.
        if validate_api_key_format(secret.as_str()).is_err() {
            drop(secret);
            dialog_lease.release();
            return Err(AiAuthError::InvalidRequest);
        }

        // Atomic commit: re-validates session state, `start_epoch`, `AiProviderManage`, and
        // `step_up <= 300s` under `AuthSessionController`'s mutex while executing the short
        // synchronous Credential Manager write. Prevents any race between revocation and write.
        let auth = Arc::clone(&self.auth);
        let store = Arc::clone(&self.store);
        let commit_result = tauri::async_runtime::spawn_blocking(move || {
            let res = auth.commit_provider_manage_operation(start_epoch, || {
                store
                    .store_key(provider, secret.as_str())
                    .map_err(map_gateway_store_error)
            });
            drop(secret);
            res
        })
        .await;

        dialog_lease.release();

        match commit_result {
            Ok(Ok(())) => Ok(ProviderCredentialStatus::Configured),
            Ok(Err(err)) => Err(err),
            Err(_) => Err(AiAuthError::CredentialStoreUnavailable),
        }
    }

    /// Runs the native modal Win32 removal confirmation flow for `provider` and idempotently
    /// deletes the credential from Windows Credential Manager.
    pub(crate) async fn remove_key(
        &self,
        anchor: WindowAnchor,
        provider: AiProvider,
    ) -> Result<ProviderCredentialStatus, AiAuthError> {
        let start_epoch = self.auth.require_provider_manage_step_up()?;
        let dialog_lease = DialogLease::try_acquire(&self.dialog_sync)?;

        let (tx, mut rx) = tauri::async_runtime::channel(1);
        let prompter = Arc::clone(&self.prompter);
        let dispatch_result = self.runner.run_on_main_thread(Box::new(move || {
            let outcome = prompter.confirm_remove_api_key(anchor, provider);
            let _ = tx.try_send((outcome, dialog_lease));
        }));

        if dispatch_result.is_err() {
            return Err(AiAuthError::DialogUnavailable);
        }

        let Some((outcome, dialog_lease)) = rx.recv().await else {
            return Err(AiAuthError::DialogUnavailable);
        };

        match outcome {
            RemoveConfirmDialogOutcome::Confirmed => {}
            RemoveConfirmDialogOutcome::Cancelled => {
                dialog_lease.release();
                return Err(AiAuthError::DialogCancelled);
            }
            RemoveConfirmDialogOutcome::Unavailable => {
                dialog_lease.release();
                return Err(AiAuthError::DialogUnavailable);
            }
            RemoveConfirmDialogOutcome::UnsupportedPlatform => {
                dialog_lease.release();
                return Err(AiAuthError::UnsupportedPlatform);
            }
        }

        let auth = Arc::clone(&self.auth);
        let store = Arc::clone(&self.store);
        let commit_result = tauri::async_runtime::spawn_blocking(move || {
            auth.commit_provider_manage_operation(start_epoch, || {
                store.remove_key(provider).map_err(map_gateway_store_error)
            })
        })
        .await;

        dialog_lease.release();

        match commit_result {
            Ok(Ok(())) => Ok(ProviderCredentialStatus::Missing),
            Ok(Err(err)) => Err(err),
            Err(_) => Err(AiAuthError::CredentialStoreUnavailable),
        }
    }

    #[cfg(test)]
    pub(crate) fn is_dialog_in_progress(&self) -> bool {
        *self
            .dialog_sync
            .in_progress
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    #[cfg(test)]
    pub(crate) fn wait_for_dialog_idle_for_test(&self, timeout: std::time::Duration) -> bool {
        let guard = self
            .dialog_sync
            .in_progress
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let (_guard, timeout_res) = self
            .dialog_sync
            .idle_cv
            .wait_timeout_while(guard, timeout, |active| *active)
            .unwrap_or_else(|e| e.into_inner());
        !timeout_res.timed_out()
    }
}
