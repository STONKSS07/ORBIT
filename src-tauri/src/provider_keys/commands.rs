use std::sync::Arc;

use tauri::{AppHandle, State, WebviewWindow};

use crate::ai::{AiProvider, ProviderCredentialStatus};
use crate::auth::{ensure_main_window, resolve_main_window_anchor, AiAuthError};

use super::service::ProviderKeyService;

/// Returns non-sensitive credential status for `provider`.
/// Requires an unlocked session with `AiInference` OR `AiProviderManage`.
/// Never accepts or returns secrets and never updates `last_used_at`.
#[tauri::command]
pub(crate) async fn ai_provider_status(
    window: WebviewWindow,
    service: State<'_, Arc<ProviderKeyService>>,
    provider: AiProvider,
) -> Result<ProviderCredentialStatus, AiAuthError> {
    ensure_main_window(&window)?;
    service.status(provider).await
}

/// Opens a native Win32 modal password dialog anchored to the `main` window to configure
/// `provider`'s API key directly in Windows Credential Manager.
/// Deliberately accepts ONLY `provider: AiProvider` — zero secret parameters cross IPC.
#[tauri::command]
pub(crate) async fn ai_provider_set_key(
    app: AppHandle,
    window: WebviewWindow,
    service: State<'_, Arc<ProviderKeyService>>,
    provider: AiProvider,
) -> Result<ProviderCredentialStatus, AiAuthError> {
    ensure_main_window(&window)?;
    let anchor = resolve_main_window_anchor(&app)?;
    service.set_key(anchor, provider).await
}

/// Opens a native Win32 modal confirmation dialog anchored to the `main` window and
/// idempotently removes `provider`'s credential from Windows Credential Manager.
#[tauri::command]
pub(crate) async fn ai_provider_remove_key(
    app: AppHandle,
    window: WebviewWindow,
    service: State<'_, Arc<ProviderKeyService>>,
    provider: AiProvider,
) -> Result<ProviderCredentialStatus, AiAuthError> {
    ensure_main_window(&window)?;
    let anchor = resolve_main_window_anchor(&app)?;
    service.remove_key(anchor, provider).await
}

#[cfg(test)]
pub(crate) fn provider_command_metadata_for_test() -> [tauri::ipc::CommandMetadata; 3] {
    [
        __cmd__ai_provider_status!(@metadata),
        __cmd__ai_provider_set_key!(@metadata),
        __cmd__ai_provider_remove_key!(@metadata),
    ]
}
