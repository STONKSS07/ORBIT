use std::sync::Arc;

use tauri::{State, WebviewWindow};

use crate::ai::{AiChatRequest, AiChatResponse, AiInferenceError, AiInferenceService};
use crate::auth::ensure_main_window;

/// Executes a bounded, registry-validated, locally cancellable AI text completion using
/// native Windows Hello `AiInference` authorization and OS-vault credentials.
///
/// Restricted to the local `main` window via Tauri ACL and Rust window-label verification.
/// Never accepts provider endpoint overrides, raw API keys, or frontend profile claims, and
/// never returns stored credentials across IPC.
#[tauri::command]
pub(crate) async fn ai_chat_complete(
    window: WebviewWindow,
    service: State<'_, Arc<AiInferenceService>>,
    request: AiChatRequest,
) -> Result<AiChatResponse, AiInferenceError> {
    ensure_main_window(&window)?;
    service.complete(request).await
}

#[cfg(test)]
pub(crate) fn ai_command_metadata_for_test() -> [tauri::ipc::CommandMetadata; 1] {
    [__cmd__ai_chat_complete!(@metadata)]
}
