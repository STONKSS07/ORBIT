use serde::{Deserialize, Serialize};

pub const APP_USER_MODEL_ID: &str = "com.orbit.app";
#[cfg(windows)]
const APP_DISPLAY_NAME: &str = "ORBIT";
#[cfg(windows)]
const TOAST_GROUP: &str = "orbit";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeNotificationStatus {
    /// "granted" | "denied" | "unsupported"
    pub state: String,
    /// "enabled" | "disabled_system" | "disabled_app" | "disabled_policy" | "disabled_manifest" | "unavailable"
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendNativeNotificationRequest {
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub silent: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SendNativeNotificationResult {
    pub sent: bool,
    pub status: NativeNotificationStatus,
}

/// Escapes special XML characters and strips control chars forbidden in XML 1.0.
pub fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' | '\n' | '\r' => out.push(ch),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// Builds a valid Windows ToastGeneric XML payload.
pub fn build_toast_xml(title: &str, body: &str, silent: bool) -> Result<String, String> {
    let t = title.trim();
    let b = body.trim();
    if t.is_empty() && b.is_empty() {
        return Err("Notification title and body cannot both be empty".to_string());
    }
    let audio = if silent {
        r#"<audio silent="true"/>"#
    } else {
        ""
    };
    Ok(format!(
        r#"<toast><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual>{}</toast>"#,
        escape_xml(t),
        escape_xml(b),
        audio
    ))
}

/// Windows Toast tags are limited to 16 ASCII characters.
pub fn sanitize_toast_tag(tag: Option<&str>) -> Option<String> {
    let raw = tag?.trim();
    if raw.is_empty() {
        return None;
    }
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(16)
        .collect();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

/// Interprets explicit HKCU Windows notification override DWORDs.
/// Returns `Some(denied)` only when Windows explicitly records `0`.
pub fn evaluate_registry_override(
    system_toast_enabled: Option<u32>,
    app_enabled: Option<u32>,
) -> Option<NativeNotificationStatus> {
    if system_toast_enabled == Some(0) {
        return Some(NativeNotificationStatus {
            state: "denied".to_string(),
            reason: "disabled_system".to_string(),
        });
    }
    if app_enabled == Some(0) {
        return Some(NativeNotificationStatus {
            state: "denied".to_string(),
            reason: "disabled_app".to_string(),
        });
    }
    None
}

#[cfg(windows)]
mod platform {
    use super::{
        build_toast_xml, evaluate_registry_override, sanitize_toast_tag, NativeNotificationStatus,
        SendNativeNotificationRequest, SendNativeNotificationResult, APP_DISPLAY_NAME,
        APP_USER_MODEL_ID, TOAST_GROUP,
    };
    use windows::core::{HSTRING, PCWSTR};
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::UI::Notifications::{
        NotificationSetting, ToastNotification, ToastNotificationManager,
    };
    use windows::Win32::Foundation::{RPC_E_CHANGED_MODE, WIN32_ERROR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, REG_DWORD, REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    const SYSTEM_PUSH_SUBKEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\PushNotifications";
    const APP_NOTIF_SUBKEY: &str =
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Notifications\Settings\com.orbit.app";
    const POLICY_PUSH_SUBKEY: &str =
        r"SOFTWARE\Policies\Microsoft\Windows\CurrentVersion\PushNotifications";
    const AUMID_SUBKEY: &str = r"SOFTWARE\Classes\AppUserModelId\com.orbit.app";

    /// RAII guard initializing WinRT on background/IPC/test worker threads.
    struct WinRtThreadGuard {
        should_uninitialize: bool,
    }

    impl WinRtThreadGuard {
        fn init() -> Result<Self, String> {
            match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
                Ok(()) => Ok(Self {
                    should_uninitialize: true,
                }),
                Err(err) if err.code() == RPC_E_CHANGED_MODE => Ok(Self {
                    should_uninitialize: false,
                }),
                Err(err) => Err(format!("RoInitialize failed: {err}")),
            }
        }
    }

    impl Drop for WinRtThreadGuard {
        fn drop(&mut self) {
            if self.should_uninitialize {
                unsafe {
                    RoUninitialize();
                }
            }
        }
    }

    struct RegKeyGuard(HKEY);

    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn to_wide_null(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn query_dword_value(root: HKEY, subkey: &str, value_name: &str) -> Option<u32> {
        let subkey_w = to_wide_null(subkey);
        let mut hkey = HKEY::default();
        let open_status = unsafe {
            RegOpenKeyExW(
                root,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                KEY_QUERY_VALUE,
                &mut hkey,
            )
        };
        if open_status != WIN32_ERROR(0) {
            return None;
        }
        let guard = RegKeyGuard(hkey);
        let name_w = to_wide_null(value_name);
        let mut value_type = REG_VALUE_TYPE::default();
        let mut data: u32 = 0;
        let mut byte_len: u32 = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            RegQueryValueExW(
                guard.0,
                PCWSTR(name_w.as_ptr()),
                None,
                Some(&mut value_type),
                Some(&mut data as *mut u32 as *mut u8),
                Some(&mut byte_len),
            )
        };
        if status == WIN32_ERROR(0) && value_type == REG_DWORD && byte_len == 4 {
            Some(data)
        } else {
            None
        }
    }

    fn set_reg_sz(hkey: HKEY, value_name: &str, value: &str) {
        let name_w = to_wide_null(value_name);
        let data_w = to_wide_null(value);
        let byte_len = (data_w.len() * std::mem::size_of::<u16>()) as u32;
        let _ = unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(name_w.as_ptr()),
                Some(0),
                REG_SZ,
                Some(std::slice::from_raw_parts(
                    data_w.as_ptr() as *const u8,
                    byte_len as usize,
                )),
            )
        };
    }

    fn set_reg_dword(hkey: HKEY, value_name: &str, value: u32) {
        let name_w = to_wide_null(value_name);
        let bytes = value.to_le_bytes();
        let _ = unsafe { RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_DWORD, Some(&bytes)) };
    }

    fn find_icon_uri() -> Option<String> {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let ico = dir.join("icon.ico");
                if ico.is_file() {
                    return Some(ico.to_string_lossy().into_owned());
                }
                let png = dir.join("icons").join("icon.png");
                if png.is_file() {
                    return Some(png.to_string_lossy().into_owned());
                }
            }
            return Some(exe.to_string_lossy().into_owned());
        }
        None
    }

    /// Registers `com.orbit.app` as an AppUserModelId under HKCU so Windows 11
    /// displays "ORBIT" cleanly in toasts and Settings -> System -> Notifications.
    pub fn ensure_aumid_registered() {
        let subkey_w = to_wide_null(AUMID_SUBKEY);
        let mut hkey = HKEY::default();
        let status = unsafe {
            RegCreateKeyW(HKEY_CURRENT_USER, PCWSTR(subkey_w.as_ptr()), &mut hkey)
        };
        if status != WIN32_ERROR(0) {
            return;
        }
        let guard = RegKeyGuard(hkey);
        set_reg_sz(guard.0, "DisplayName", APP_DISPLAY_NAME);
        set_reg_dword(guard.0, "ShowInSettings", 1);
        if let Some(icon) = find_icon_uri() {
            set_reg_sz(guard.0, "IconUri", &icon);
        }
    }

    pub fn init_process_aumid() {
        let aumid_w = to_wide_null(APP_USER_MODEL_ID);
        let _ = unsafe { SetCurrentProcessExplicitAppUserModelID(PCWSTR(aumid_w.as_ptr())) };
        ensure_aumid_registered();
    }

    fn map_setting(setting: NotificationSetting) -> NativeNotificationStatus {
        match setting {
            NotificationSetting::Enabled => NativeNotificationStatus {
                state: "granted".to_string(),
                reason: "enabled".to_string(),
            },
            NotificationSetting::DisabledForUser => NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_system".to_string(),
            },
            NotificationSetting::DisabledForApplication => NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_app".to_string(),
            },
            NotificationSetting::DisabledByGroupPolicy => NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_policy".to_string(),
            },
            NotificationSetting::DisabledByManifest => NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_manifest".to_string(),
            },
            _ => NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "unavailable".to_string(),
            },
        }
    }

    pub fn get_os_status() -> NativeNotificationStatus {
        ensure_aumid_registered();

        // Check explicit Windows group policy, global user toggle, and per-app toggle first.
        if query_dword_value(HKEY_LOCAL_MACHINE, POLICY_PUSH_SUBKEY, "NoToastApplicationNotification") == Some(1)
            || query_dword_value(HKEY_CURRENT_USER, POLICY_PUSH_SUBKEY, "NoToastApplicationNotification") == Some(1)
        {
            return NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_policy".to_string(),
            };
        }

        let sys_enabled = query_dword_value(HKEY_CURRENT_USER, SYSTEM_PUSH_SUBKEY, "ToastEnabled");
        let app_enabled = query_dword_value(HKEY_CURRENT_USER, APP_NOTIF_SUBKEY, "Enabled");
        if let Some(override_status) = evaluate_registry_override(sys_enabled, app_enabled) {
            return override_status;
        }

        let Ok(_winrt) = WinRtThreadGuard::init() else {
            return NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "unavailable".to_string(),
            };
        };

        match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_USER_MODEL_ID))
        {
            Ok(notifier) => match notifier.Setting() {
                Ok(setting) => map_setting(setting),
                // Unpackaged desktop AUMIDs may omit Setting() metadata until first toast;
                // registry overrides above already verified system, app, and policy toggles.
                Err(_) => NativeNotificationStatus {
                    state: "granted".to_string(),
                    reason: "enabled".to_string(),
                },
            },
            Err(err) => {
                eprintln!("[notifications] CreateToastNotifierWithId error: {err}");
                NativeNotificationStatus {
                    state: "denied".to_string(),
                    reason: "unavailable".to_string(),
                }
            }
        }
    }

    pub fn send_os_toast(
        req: &SendNativeNotificationRequest,
    ) -> Result<SendNativeNotificationResult, String> {
        let xml = build_toast_xml(&req.title, &req.body, req.silent.unwrap_or(false))?;
        let status = get_os_status();
        if status.state != "granted" {
            return Ok(SendNativeNotificationResult {
                sent: false,
                status,
            });
        }

        let _winrt = WinRtThreadGuard::init()?;

        let doc = XmlDocument::new().map_err(|e| format!("XmlDocument init failed: {e}"))?;
        doc.LoadXml(&HSTRING::from(xml))
            .map_err(|e| format!("Toast XML load failed: {e}"))?;

        let toast = ToastNotification::CreateToastNotification(&doc)
            .map_err(|e| format!("ToastNotification creation failed: {e}"))?;
        let _ = toast.SetGroup(&HSTRING::from(TOAST_GROUP));
        if let Some(tag) = sanitize_toast_tag(req.tag.as_deref()) {
            let _ = toast.SetTag(&HSTRING::from(tag));
        }

        let notifier =
            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_USER_MODEL_ID))
                .map_err(|e| format!("CreateToastNotifierWithId failed: {e}"))?;
        notifier
            .Show(&toast)
            .map_err(|e| format!("Toast Show failed: {e}"))?;

        Ok(SendNativeNotificationResult { sent: true, status })
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{
        NativeNotificationStatus, SendNativeNotificationRequest, SendNativeNotificationResult,
    };

    pub fn init_process_aumid() {}

    pub fn get_os_status() -> NativeNotificationStatus {
        NativeNotificationStatus {
            state: "unsupported".to_string(),
            reason: "unavailable".to_string(),
        }
    }

    pub fn send_os_toast(
        _req: &SendNativeNotificationRequest,
    ) -> Result<SendNativeNotificationResult, String> {
        Ok(SendNativeNotificationResult {
            sent: false,
            status: get_os_status(),
        })
    }
}

pub fn init_process_aumid() {
    platform::init_process_aumid();
}

#[tauri::command]
pub fn notification_get_status() -> NativeNotificationStatus {
    platform::get_os_status()
}

#[tauri::command]
pub fn notification_request_permission() -> NativeNotificationStatus {
    platform::get_os_status()
}

#[tauri::command]
pub fn notification_send(
    request: SendNativeNotificationRequest,
) -> Result<SendNativeNotificationResult, String> {
    platform::send_os_toast(&request)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_xml_and_strips_control_chars() {
        let escaped = escape_xml("Focus <A> & \"B\" 'C'\u{0007}\nOK");
        assert_eq!(escaped, "Focus &lt;A&gt; &amp; &quot;B&quot; &apos;C&apos;\nOK");
    }

    #[test]
    fn builds_valid_toast_xml_and_rejects_empty() {
        let xml = build_toast_xml("ORBIT", "Sessão concluída", false).expect("valid xml");
        assert!(xml.contains(r#"template="ToastGeneric""#));
        assert!(xml.contains("<text>ORBIT</text>"));
        assert!(xml.contains("<text>Sessão concluída</text>"));
        assert!(!xml.contains("audio"));

        let silent = build_toast_xml("ORBIT", "Silent test", true).expect("valid xml");
        assert!(silent.contains(r#"<audio silent="true"/>"#));

        assert!(build_toast_xml("   ", "", false).is_err());
    }

    #[test]
    fn sanitizes_toast_tag_to_16_ascii_chars() {
        assert_eq!(sanitize_toast_tag(None), None);
        assert_eq!(sanitize_toast_tag(Some("  ")), None);
        assert_eq!(
            sanitize_toast_tag(Some("orbit-focus:1234567890")),
            Some("orbit-focus12345".to_string())
        );
    }

    #[test]
    fn evaluates_registry_overrides_without_faking_granted() {
        assert_eq!(
            evaluate_registry_override(Some(0), Some(1)),
            Some(NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_system".to_string(),
            })
        );
        assert_eq!(
            evaluate_registry_override(Some(1), Some(0)),
            Some(NativeNotificationStatus {
                state: "denied".to_string(),
                reason: "disabled_app".to_string(),
            })
        );
        assert_eq!(evaluate_registry_override(Some(1), Some(1)), None);
        assert_eq!(evaluate_registry_override(None, None), None);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "live Windows 11 toast smoke test; run with --ignored --nocapture"]
    fn live_windows_toast_status_and_send() {
        init_process_aumid();
        let status = notification_get_status();
        println!("LIVE_STATUS={status:?}");
        let res = notification_send(SendNativeNotificationRequest {
            title: "ORBIT".to_string(),
            body: "Notificação nativa de teste do Windows 11.".to_string(),
            tag: Some("orbit-smoke".to_string()),
            silent: Some(false),
        })
        .expect("send toast succeeded");
        println!("LIVE_SEND={res:?}");
        assert_eq!(status.state, "granted");
        assert!(res.sent);
    }
}
