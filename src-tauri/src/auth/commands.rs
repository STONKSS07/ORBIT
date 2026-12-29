use std::sync::Arc;

use tauri::{AppHandle, Manager, State, WebviewWindow};

use super::controller::AuthSessionController;
use super::types::{AiAuthError, AuthStatusDto, UnlockRequestDto, WindowAnchor};

const MAIN_WINDOW_LABEL: &str = "main";

pub(crate) fn ensure_main_window(window: &WebviewWindow) -> Result<(), AiAuthError> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err(AiAuthError::CapabilityDenied);
    }
    Ok(())
}

pub(crate) fn resolve_main_window_anchor(app: &AppHandle) -> Result<WindowAnchor, AiAuthError> {
    let main_window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or(AiAuthError::AuthUnavailable)?;

    #[cfg(target_os = "windows")]
    {
        let hwnd = main_window
            .hwnd()
            .map_err(|_| AiAuthError::AuthUnavailable)?;
        WindowAnchor::from_raw_hwnd(hwnd.0 as isize).ok_or(AiAuthError::AuthUnavailable)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = main_window;
        Ok(WindowAnchor::unsupported())
    }
}

/// Returns non-sensitive Advanced authorization state without touching the keyring or network.
#[tauri::command]
pub(crate) async fn ai_auth_status(
    window: WebviewWindow,
    controller: State<'_, Arc<AuthSessionController>>,
) -> Result<AuthStatusDto, AiAuthError> {
    ensure_main_window(&window)?;
    Ok(controller.status().await)
}

/// Requests native OS user-presence verification for the validated capability subset,
/// anchored to the Tauri `main` window.
#[tauri::command]
pub(crate) async fn ai_auth_unlock(
    app: AppHandle,
    window: WebviewWindow,
    controller: State<'_, Arc<AuthSessionController>>,
    request: UnlockRequestDto,
) -> Result<AuthStatusDto, AiAuthError> {
    ensure_main_window(&window)?;
    let anchor = resolve_main_window_anchor(&app)?;
    controller.unlock(anchor, request).await
}

/// Safely and idempotently locks the native Advanced session and invalidates pending prompts.
#[tauri::command]
pub(crate) async fn ai_auth_lock(
    window: WebviewWindow,
    controller: State<'_, Arc<AuthSessionController>>,
) -> Result<AuthStatusDto, AiAuthError> {
    ensure_main_window(&window)?;
    Ok(controller.lock().await)
}
