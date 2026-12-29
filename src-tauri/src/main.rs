#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use tauri::Manager;

#[allow(dead_code)]
// Gateway inference remains private until approved in a later phase.
mod ai;
mod auth;
mod autostart;
mod notifications;
mod provider_keys;
mod wallpaper;

fn main() {
    notifications::init_process_aumid();
    let ai_gateway = Arc::new(ai::AiGateway::new().expect("failed to initialize ORBIT AI gateway"));
    let auth_controller = Arc::new(auth::AuthSessionController::new_system());
    let ai_inference_service = Arc::new(ai::AiInferenceService::new_system(
        Arc::clone(&auth_controller),
        Arc::clone(&ai_gateway),
    ));
    let setup_auth_controller = Arc::clone(&auth_controller);
    let window_auth_controller = Arc::clone(&auth_controller);

    tauri::Builder::default()
        .manage(ai_gateway)
        .manage(auth_controller)
        .manage(ai_inference_service)
        .setup(move |app| {
            let key_service = Arc::new(provider_keys::ProviderKeyService::new_system(
                app.handle().clone(),
                setup_auth_controller,
            ));
            app.manage(key_service);
            Ok(())
        })
        .on_window_event(move |window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::CloseRequested { .. } => {
                        window_auth_controller.on_window_close_requested();
                    }
                    tauri::WindowEvent::Destroyed => {
                        window_auth_controller.on_window_destroyed();
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            auth::commands::ai_auth_status,
            auth::commands::ai_auth_unlock,
            auth::commands::ai_auth_lock,
            provider_keys::commands::ai_provider_status,
            provider_keys::commands::ai_provider_set_key,
            provider_keys::commands::ai_provider_remove_key,
            ai::commands::ai_chat_complete,
            autostart::autostart_is_enabled,
            autostart::autostart_enable,
            autostart::autostart_disable,
            notifications::notification_get_status,
            notifications::notification_request_permission,
            notifications::notification_send,
            wallpaper::wallpaper_pick_and_save,
            wallpaper::wallpaper_save_bytes,
            wallpaper::wallpaper_get_meta,
            wallpaper::wallpaper_read_bytes,
            wallpaper::wallpaper_set_position,
            wallpaper::wallpaper_clear,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run ORBIT application");
}
