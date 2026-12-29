use std::path::Path;

#[cfg(windows)]
const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
#[cfg(windows)]
const VALUE_NAME: &str = "ORBIT";

/// Formats an executable path into a quoted Windows Run command line,
/// stripping any Win32 verbatim `\\?\` prefix.
#[allow(dead_code)]
pub fn format_launch_command(exe_path: &Path) -> String {
    let raw = exe_path.to_string_lossy();
    let clean = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    format!("\"{clean}\"")
}

/// Extracts the executable path from a Windows Run `REG_SZ` value.
#[allow(dead_code)]
pub fn extract_exe_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return rest[..end].to_string();
        }
    }
    trimmed
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_string()
}

#[cfg(windows)]
mod platform {
    use super::{extract_exe_path, format_launch_command, RUN_SUBKEY, VALUE_NAME};
    use std::path::Path;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, WIN32_ERROR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ, REG_VALUE_TYPE,
    };

    struct RegKeyGuard(HKEY);

    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            // SAFETY: handle was opened by RegOpenKeyExW and is owned by this guard.
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn to_wide_null(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn open_run_key(access: windows::Win32::System::Registry::REG_SAM_FLAGS) -> Result<RegKeyGuard, String> {
        let subkey = to_wide_null(RUN_SUBKEY);
        let mut hkey = HKEY::default();
        // SAFETY: subkey is NUL-terminated UTF-16 and hkey is a valid out pointer.
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                access,
                &mut hkey,
            )
        };
        if status != WIN32_ERROR(0) {
            return Err(format!("Failed to open HKCU Run key: Win32 error {}", status.0));
        }
        Ok(RegKeyGuard(hkey))
    }

    pub fn is_enabled_in_os() -> Result<bool, String> {
        let key = open_run_key(KEY_QUERY_VALUE)?;
        let value_name = to_wide_null(VALUE_NAME);
        let mut value_type = REG_VALUE_TYPE::default();
        let mut byte_len: u32 = 0;

        // First query: check existence and required buffer size.
        // SAFETY: key handle is valid, value_name is NUL-terminated UTF-16.
        let status = unsafe {
            RegQueryValueExW(
                key.0,
                PCWSTR(value_name.as_ptr()),
                None,
                Some(&mut value_type),
                None,
                Some(&mut byte_len),
            )
        };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(false);
        }
        if status != WIN32_ERROR(0) {
            return Err(format!("Failed to query autostart value: Win32 error {}", status.0));
        }
        if byte_len == 0 || value_type != REG_SZ {
            return Ok(false);
        }

        let mut buf = vec![0u16; (byte_len as usize).div_ceil(2)];
        // SAFETY: buffer is allocated with byte_len capacity.
        let status = unsafe {
            RegQueryValueExW(
                key.0,
                PCWSTR(value_name.as_ptr()),
                None,
                Some(&mut value_type),
                Some(buf.as_mut_ptr() as *mut u8),
                Some(&mut byte_len),
            )
        };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(false);
        }
        if status != WIN32_ERROR(0) {
            return Err(format!("Failed to read autostart value: Win32 error {}", status.0));
        }

        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let raw = String::from_utf16_lossy(&buf[..end]);
        let exe = extract_exe_path(&raw);
        Ok(!exe.is_empty() && Path::new(&exe).exists())
    }

    pub fn enable_in_os() -> Result<bool, String> {
        let exe_path = std::env::current_exe()
            .map_err(|e| format!("Failed to resolve current executable path: {e}"))?;
        let command = format_launch_command(&exe_path);
        let wide_val = to_wide_null(&command);
        let byte_slice: &[u8] = unsafe {
            std::slice::from_raw_parts(wide_val.as_ptr() as *const u8, wide_val.len() * 2)
        };

        let key = open_run_key(KEY_SET_VALUE)?;
        let value_name = to_wide_null(VALUE_NAME);
        // SAFETY: key handle is writable, value_name and wide_val are NUL-terminated UTF-16.
        let status = unsafe {
            RegSetValueExW(
                key.0,
                PCWSTR(value_name.as_ptr()),
                Some(0),
                REG_SZ,
                Some(byte_slice),
            )
        };
        if status != WIN32_ERROR(0) {
            return Err(format!("Failed to write autostart value: Win32 error {}", status.0));
        }
        drop(key);
        let _ = PWSTR::null();
        is_enabled_in_os()
    }

    pub fn disable_in_os() -> Result<bool, String> {
        let key = open_run_key(KEY_SET_VALUE)?;
        let value_name = to_wide_null(VALUE_NAME);
        // SAFETY: key handle is writable and value_name is NUL-terminated UTF-16.
        let status = unsafe { RegDeleteValueW(key.0, PCWSTR(value_name.as_ptr())) };
        if status != WIN32_ERROR(0) && status != ERROR_FILE_NOT_FOUND {
            return Err(format!("Failed to remove autostart value: Win32 error {}", status.0));
        }
        drop(key);
        is_enabled_in_os()
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn is_enabled_in_os() -> Result<bool, String> {
        Ok(false)
    }

    pub fn enable_in_os() -> Result<bool, String> {
        Err("Windows autostart is only supported on Windows.".to_string())
    }

    pub fn disable_in_os() -> Result<bool, String> {
        Ok(false)
    }
}

#[tauri::command]
pub fn autostart_is_enabled() -> Result<bool, String> {
    platform::is_enabled_in_os()
}

#[tauri::command]
pub fn autostart_enable() -> Result<bool, String> {
    platform::enable_in_os()
}

#[tauri::command]
pub fn autostart_disable() -> Result<bool, String> {
    platform::disable_in_os()
}

#[cfg(test)]
mod tests {
    use super::{extract_exe_path, format_launch_command};
    use std::path::Path;

    #[test]
    fn formats_quoted_launch_command_with_spaces_and_strips_verbatim_prefix() {
        let p = Path::new(r"\\?\C:\Users\Test User\AppData\Local\ORBIT\ORBIT.exe");
        assert_eq!(
            format_launch_command(p),
            r#""C:\Users\Test User\AppData\Local\ORBIT\ORBIT.exe""#
        );
    }

    #[test]
    fn extracts_quoted_and_unquoted_executable_paths() {
        assert_eq!(
            extract_exe_path(r#""C:\Program Files\ORBIT\ORBIT.exe" --silent"#),
            r"C:\Program Files\ORBIT\ORBIT.exe"
        );
        assert_eq!(
            extract_exe_path(r"C:\ORBIT\ORBIT.exe"),
            r"C:\ORBIT\ORBIT.exe"
        );
        assert_eq!(extract_exe_path("   "), "");
    }
}
