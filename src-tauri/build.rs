fn main() {
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "ai_auth_status",
            "ai_auth_unlock",
            "ai_auth_lock",
            "ai_provider_status",
            "ai_provider_set_key",
            "ai_provider_remove_key",
            "ai_chat_complete",
            "autostart_is_enabled",
            "autostart_enable",
            "autostart_disable",
            "notification_get_status",
            "notification_request_permission",
            "notification_send",
            "wallpaper_pick_and_save",
            "wallpaper_save_bytes",
            "wallpaper_get_meta",
            "wallpaper_read_bytes",
            "wallpaper_set_position",
            "wallpaper_clear",
        ]));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
