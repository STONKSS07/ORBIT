use super::dialog::{CredentialDialogPrompter, KeyEntryDialogOutcome, RemoveConfirmDialogOutcome};

/// Screen-space rectangle in virtual-desktop pixel coordinates (`left < right`, `top < bottom`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ScreenRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl ScreenRect {
    pub(crate) const fn new(left: i32, top: i32, right: i32, bottom: i32) -> Self {
        Self {
            left,
            top,
            right,
            bottom,
        }
    }

    pub(crate) fn width_i64(self) -> i64 {
        i64::from(self.right) - i64::from(self.left)
    }

    pub(crate) fn height_i64(self) -> i64 {
        i64::from(self.bottom) - i64::from(self.top)
    }

    pub(crate) fn is_valid(self) -> bool {
        self.width_i64() > 0 && self.height_i64() > 0
    }

    pub(crate) fn intersects(self, other: Self) -> bool {
        self.is_valid()
            && other.is_valid()
            && self.left < other.right
            && self.right > other.left
            && self.top < other.bottom
            && self.bottom > other.top
    }

    #[cfg(test)]
    pub(crate) fn contains_rect(self, inner: Self) -> bool {
        self.is_valid()
            && inner.is_valid()
            && inner.left >= self.left
            && inner.top >= self.top
            && inner.right <= self.right
            && inner.bottom <= self.bottom
    }
}

/// Computes a safe `(x, y)` top-left position for a dialog of `(dialog_width, dialog_height)`
/// inside the selected monitor's `work_area`.
///
/// - Centers relative to `owner_rect` when `owner_rect` is valid and intersects `work_area`.
/// - Falls back to centering inside `work_area` when `owner_rect` is unavailable, degenerate,
///   or completely outside `work_area` (for example, a minimized/parked Win32 window at
///   `-25600` or `-32000`).
/// - Clamps the resulting position so the entire dialog fits inside `work_area` whenever its
///   dimensions permit. If a dialog dimension exceeds `work_area`, anchors to `work_area.left`
///   or `work_area.top` so the title bar and controls remain accessible without panicking.
/// - Uses `i64` intermediates so negative or extreme virtual-desktop coordinates never overflow.
pub(crate) fn compute_dialog_position(
    dialog_width: i32,
    dialog_height: i32,
    owner_rect: Option<ScreenRect>,
    work_area: ScreenRect,
) -> Option<(i32, i32)> {
    if dialog_width <= 0 || dialog_height <= 0 || !work_area.is_valid() {
        return None;
    }

    let dlg_w = i64::from(dialog_width);
    let dlg_h = i64::from(dialog_height);

    let anchor = match owner_rect {
        Some(owner) if owner.is_valid() && owner.intersects(work_area) => owner,
        _ => work_area,
    };

    let raw_x = i64::from(anchor.left) + (anchor.width_i64() - dlg_w) / 2;
    let raw_y = i64::from(anchor.top) + (anchor.height_i64() - dlg_h) / 2;

    let min_x = i64::from(work_area.left);
    let max_x = i64::from(work_area.right) - dlg_w;
    let clamped_x = if max_x < min_x {
        min_x
    } else {
        raw_x.clamp(min_x, max_x)
    };

    let min_y = i64::from(work_area.top);
    let max_y = i64::from(work_area.bottom) - dlg_h;
    let clamped_y = if max_y < min_y {
        min_y
    } else {
        raw_y.clamp(min_y, max_y)
    };

    Some((
        i32::try_from(clamped_x).ok()?,
        i32::try_from(clamped_y).ok()?,
    ))
}

#[cfg(target_os = "windows")]
mod imp {
    use core::ffi::c_void;
    use core::mem::{size_of, zeroed};

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, MONITORINFO,
        MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        DialogBoxIndirectParamW, EndDialog, GetDlgItem, GetWindowLongPtrW, GetWindowRect,
        GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow,
        IsWindowVisible, MessageBoxW, SendMessageW, SetWindowLongPtrW, SetWindowPos,
        SetWindowTextW, SystemParametersInfoW, BS_DEFPUSHBUTTON, BS_PUSHBUTTON, DLGTEMPLATE,
        DS_CENTER, DS_MODALFRAME, DS_SETFONT, ES_AUTOHSCROLL, ES_PASSWORD, GWLP_USERDATA, IDCANCEL,
        IDOK, IDYES, MB_APPLMODAL, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO, SPI_GETWORKAREA,
        SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WM_CLOSE,
        WM_COMMAND, WM_DESTROY, WM_INITDIALOG, WS_BORDER, WS_CAPTION, WS_CHILD, WS_POPUP,
        WS_SYSMENU, WS_TABSTOP, WS_VISIBLE,
    };
    use zeroize::Zeroizing;

    use crate::ai::credentials::MAX_KEY_LENGTH;
    use crate::ai::AiProvider;
    use crate::auth::{is_supported_windows_build, WindowAnchor};

    use super::{
        compute_dialog_position, CredentialDialogPrompter, KeyEntryDialogOutcome,
        RemoveConfirmDialogOutcome, ScreenRect,
    };

    const IDC_STATIC_LABEL: u16 = 1000;
    const IDC_API_KEY_EDIT: i32 = 1001;
    const EM_SETLIMITTEXT: u32 = 0x00C5;
    const EM_SETPASSWORDCHAR: u32 = 0x00CC;
    /// Bullet mask character (`●`) enforced explicitly in addition to `ES_PASSWORD`.
    const PASSWORD_MASK_CHAR: usize = 0x25CF;
    /// Slightly above `MAX_KEY_LENGTH` (4096) so overly long keys are caught and rejected as
    /// `InvalidRequest` instead of being silently truncated inside the EDIT control.
    const EDIT_CONTROL_CHAR_LIMIT: usize = MAX_KEY_LENGTH + 64;

    const ATOM_BUTTON: u16 = 0x0080;
    const ATOM_EDIT: u16 = 0x0081;
    const ATOM_STATIC: u16 = 0x0082;

    #[repr(C)]
    #[allow(non_snake_case)]
    struct OsVersionInfoW {
        dwOSVersionInfoSize: u32,
        dwMajorVersion: u32,
        dwMinorVersion: u32,
        dwBuildNumber: u32,
        dwPlatformId: u32,
        szCSDVersion: [u16; 128],
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(lp_version_information: *mut OsVersionInfoW) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    fn current_windows_build() -> Option<u32> {
        let mut info: OsVersionInfoW = unsafe { zeroed() };
        info.dwOSVersionInfoSize = size_of::<OsVersionInfoW>() as u32;
        let status = unsafe { RtlGetVersion(&mut info) };
        (status == 0).then_some(info.dwBuildNumber)
    }

    /// Validates that `anchor` references a live Win32 window owned by the *current* UI thread.
    ///
    /// Running a modal dialog owned by `main_hwnd` on a different thread (such as a Tokio
    /// `spawn_blocking` worker) implicitly attaches cross-thread input queues (`AttachThreadInput`),
    /// risks synchronous cross-thread `SendMessageW` deadlocks, and leaves USER32 GUI state on
    /// non-pumping pool threads. Failing closed whenever `owner_tid != GetCurrentThreadId()`
    /// enforces same-thread Win32 owner modality.
    fn validate_owner_hwnd_on_current_thread(anchor: WindowAnchor) -> Option<HWND> {
        let raw_hwnd = anchor.raw_hwnd()?;
        let hwnd = HWND(raw_hwnd as *mut c_void);
        if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
            return None;
        }
        let owner_tid = unsafe { GetWindowThreadProcessId(hwnd, None) };
        let current_tid = unsafe { GetCurrentThreadId() };
        if owner_tid == 0 || owner_tid != current_tid {
            return None;
        }
        Some(hwnd)
    }

    pub(crate) fn key_entry_dialog_title(provider: AiProvider) -> String {
        format!("ORBIT — Configurar chave API ({})", provider.display_name())
    }

    pub(crate) fn key_entry_dialog_instruction(provider: AiProvider) -> String {
        format!(
            "Introduza a chave API de {}.\r\nA chave será guardada diretamente no Gestor de Credenciais do Windows sem passar pelo WebView.",
            provider.display_name()
        )
    }

    pub(crate) fn remove_confirm_strings(provider: AiProvider) -> (String, String) {
        let title = format!("ORBIT — Remover chave API ({})", provider.display_name());
        let body = format!(
            "Pretende remover a chave API guardada para {} do Gestor de Credenciais do Windows?\n\nEsta ação desativa o fornecedor até configurar uma nova chave.",
            provider.display_name()
        );
        (title, body)
    }

    fn push_u32_le(words: &mut Vec<u16>, value: u32) {
        words.push((value & 0xFFFF) as u16);
        words.push((value >> 16) as u16);
    }

    fn push_utf16_nul(words: &mut Vec<u16>, text: &str) {
        words.extend(text.encode_utf16());
        words.push(0);
    }

    fn align_dword(words: &mut Vec<u16>) {
        if words.len() % 2 != 0 {
            words.push(0);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn push_dlg_item(
        words: &mut Vec<u16>,
        style: u32,
        ex_style: u32,
        x: i16,
        y: i16,
        cx: i16,
        cy: i16,
        id: u16,
        class_atom: u16,
        title: &str,
    ) {
        align_dword(words);
        push_u32_le(words, style);
        push_u32_le(words, ex_style);
        words.push(x as u16);
        words.push(y as u16);
        words.push(cx as u16);
        words.push(cy as u16);
        words.push(id);
        words.push(0xFFFF);
        words.push(class_atom);
        push_utf16_nul(words, title);
        words.push(0); // extra creation data count = 0
    }

    /// Builds a `DWORD`-aligned in-memory Win32 `DLGTEMPLATE` buffer (`Vec<u32>` guarantees
    /// strict 4-byte alignment for `DialogBoxIndirectParamW`).
    pub(crate) fn build_key_entry_dialog_template(provider: AiProvider) -> Vec<u32> {
        let mut words: Vec<u16> = Vec::with_capacity(256);

        let dlg_style = WS_POPUP.0
            | WS_CAPTION.0
            | WS_SYSMENU.0
            | (DS_MODALFRAME as u32)
            | (DS_CENTER as u32)
            | (DS_SETFONT as u32);

        // DLGTEMPLATE header (18 bytes = 9 u16 words)
        push_u32_le(&mut words, dlg_style);
        push_u32_le(&mut words, 0); // dwExtendedStyle
        words.push(4); // cdit = 4 controls
        words.push(0); // x
        words.push(0); // y
        words.push(270); // cx (dialog units)
        words.push(106); // cy (dialog units)

        words.push(0); // menu: none
        words.push(0); // window class: standard dialog box
        push_utf16_nul(&mut words, &key_entry_dialog_title(provider));
        words.push(9); // font point size (DS_SETFONT)
        push_utf16_nul(&mut words, "Segoe UI");

        // Item 1: Static label describing the selected provider (no WS_TABSTOP)
        push_dlg_item(
            &mut words,
            WS_CHILD.0 | WS_VISIBLE.0,
            0,
            12,
            10,
            246,
            34,
            IDC_STATIC_LABEL,
            ATOM_STATIC,
            &key_entry_dialog_instruction(provider),
        );

        // Item 2: Password EDIT control (first WS_TABSTOP control -> receives initial focus)
        push_dlg_item(
            &mut words,
            WS_CHILD.0
                | WS_VISIBLE.0
                | WS_BORDER.0
                | WS_TABSTOP.0
                | (ES_PASSWORD as u32)
                | (ES_AUTOHSCROLL as u32),
            0,
            12,
            48,
            246,
            14,
            IDC_API_KEY_EDIT as u16,
            ATOM_EDIT,
            "",
        );

        // Item 3: Default "Guardar" button (IDOK)
        push_dlg_item(
            &mut words,
            WS_CHILD.0 | WS_VISIBLE.0 | WS_TABSTOP.0 | (BS_DEFPUSHBUTTON as u32),
            0,
            148,
            78,
            52,
            16,
            IDOK.0 as u16,
            ATOM_BUTTON,
            "Guardar",
        );

        // Item 4: "Cancelar" button (IDCANCEL)
        push_dlg_item(
            &mut words,
            WS_CHILD.0 | WS_VISIBLE.0 | WS_TABSTOP.0 | (BS_PUSHBUTTON as u32),
            0,
            206,
            78,
            52,
            16,
            IDCANCEL.0 as u16,
            ATOM_BUTTON,
            "Cancelar",
        );

        align_dword(&mut words);
        words
            .chunks_exact(2)
            .map(|pair| u32::from(pair[0]) | (u32::from(pair[1]) << 16))
            .collect()
    }

    /// Converts a UTF-16 slice captured from Win32 `EDIT` into a `Zeroizing<String>`.
    /// Rejects malformed UTF-16 fail-closed without panicking.
    pub(crate) fn decode_utf16_secret(units: &[u16]) -> Result<Zeroizing<String>, ()> {
        String::from_utf16(units)
            .map(Zeroizing::new)
            .map_err(|_| ())
    }

    /// Overwrites the `EDIT` control text buffer in-place before clearing it to reduce
    /// plaintext retention inside USER32's control memory.
    ///
    /// Note on limits: Win32 `EDIT` internal reallocations, IME/clipboard buffers, and
    /// downstream `keyring`/Credential Manager buffers are outside Rust's allocator and
    /// cannot be guaranteed zeroized by application code.
    unsafe fn scrub_edit_control(hdlg: HWND) {
        if let Ok(edit_hwnd) = GetDlgItem(Some(hdlg), IDC_API_KEY_EDIT) {
            let len = GetWindowTextLengthW(edit_hwnd);
            if len > 0 {
                let mut overwrite = Zeroizing::new(vec![b'X' as u16; (len as usize) + 1]);
                overwrite[len as usize] = 0;
                let _ = SetWindowTextW(edit_hwnd, PCWSTR(overwrite.as_ptr()));
            }
            let empty = [0u16];
            let _ = SetWindowTextW(edit_hwnd, PCWSTR(empty.as_ptr()));
        }
    }

    fn screen_rect_from_win32(rect: RECT) -> ScreenRect {
        ScreenRect::new(rect.left, rect.top, rect.right, rect.bottom)
    }

    /// Resolves the working area (`rcWork`) of the monitor associated with `owner_hwnd`,
    /// preferring `MonitorFromWindow(..., MONITOR_DEFAULTTONEAREST)` + `GetMonitorInfoW`, with
    /// checked fallbacks to the primary monitor and `SPI_GETWORKAREA`.
    unsafe fn resolve_monitor_work_area(owner_hwnd: HWND) -> Option<ScreenRect> {
        let mut hmon = MonitorFromWindow(owner_hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_invalid() {
            hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        }

        if !hmon.is_invalid() {
            let mut monitor_info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(hmon, &mut monitor_info).as_bool() {
                let work_area = screen_rect_from_win32(monitor_info.rcWork);
                if work_area.is_valid() {
                    return Some(work_area);
                }
            }
        }

        let mut fallback_work = RECT::default();
        if SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some((&mut fallback_work as *mut RECT).cast::<c_void>()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
        {
            let work_area = screen_rect_from_win32(fallback_work);
            if work_area.is_valid() {
                return Some(work_area);
            }
        }

        None
    }

    /// Returns `owner_hwnd`'s screen rectangle only when the owner window is visible, not
    /// minimized (`!IsIconic`), and reports valid non-degenerate coordinates.
    unsafe fn resolve_usable_owner_rect(owner_hwnd: HWND) -> Option<ScreenRect> {
        if IsIconic(owner_hwnd).as_bool() || !IsWindowVisible(owner_hwnd).as_bool() {
            return None;
        }

        let mut owner_rect = RECT::default();
        GetWindowRect(owner_hwnd, &mut owner_rect).ok()?;
        let rect = screen_rect_from_win32(owner_rect);
        rect.is_valid().then_some(rect)
    }

    /// Positions `hdlg` before it becomes visible (during `WM_INITDIALOG`), centered on
    /// `owner_hwnd` when usable and always clamped within the owner monitor's working area.
    /// Returns `false` if any required Win32 query or `SetWindowPos` call fails.
    unsafe fn position_dialog_on_owner_monitor(hdlg: HWND, owner_hwnd: HWND) -> bool {
        let mut dlg_rect = RECT::default();
        if GetWindowRect(hdlg, &mut dlg_rect).is_err() {
            return false;
        }

        let dlg_screen_rect = screen_rect_from_win32(dlg_rect);
        let (Ok(dlg_w), Ok(dlg_h)) = (
            i32::try_from(dlg_screen_rect.width_i64()),
            i32::try_from(dlg_screen_rect.height_i64()),
        ) else {
            return false;
        };

        let Some(work_area) = resolve_monitor_work_area(owner_hwnd) else {
            return false;
        };

        let owner_rect = resolve_usable_owner_rect(owner_hwnd);
        let Some((x, y)) = compute_dialog_position(dlg_w, dlg_h, owner_rect, work_area) else {
            return false;
        };

        SetWindowPos(
            hdlg,
            None,
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        )
        .is_ok()
    }

    struct DialogContext {
        owner_hwnd: HWND,
        submitted: Option<Result<Zeroizing<String>, ()>>,
    }

    unsafe extern "system" fn key_entry_dlg_proc(
        hdlg: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> isize {
        match msg {
            WM_INITDIALOG => {
                SetWindowLongPtrW(hdlg, GWLP_USERDATA, lparam.0);
                if let Ok(edit_hwnd) = GetDlgItem(Some(hdlg), IDC_API_KEY_EDIT) {
                    let _ = SendMessageW(
                        edit_hwnd,
                        EM_SETPASSWORDCHAR,
                        Some(WPARAM(PASSWORD_MASK_CHAR)),
                        Some(LPARAM(0)),
                    );
                    let _ = SendMessageW(
                        edit_hwnd,
                        EM_SETLIMITTEXT,
                        Some(WPARAM(EDIT_CONTROL_CHAR_LIMIT)),
                        Some(LPARAM(0)),
                    );
                }
                let ctx_ptr = lparam.0 as *mut DialogContext;
                if ctx_ptr.is_null()
                    || !position_dialog_on_owner_monitor(hdlg, (*ctx_ptr).owner_hwnd)
                {
                    scrub_edit_control(hdlg);
                    let _ = EndDialog(hdlg, -1);
                    return 0;
                }
                // Returning TRUE instructs Windows to focus the first WS_TABSTOP control (the password EDIT).
                1
            }
            WM_COMMAND => {
                let control_id = (wparam.0 & 0xFFFF) as i32;
                if control_id == IDOK.0 {
                    let ctx_ptr = GetWindowLongPtrW(hdlg, GWLP_USERDATA) as *mut DialogContext;
                    if !ctx_ptr.is_null() {
                        let captured =
                            if let Ok(edit_hwnd) = GetDlgItem(Some(hdlg), IDC_API_KEY_EDIT) {
                                let len = GetWindowTextLengthW(edit_hwnd).max(0) as usize;
                                let mut utf16_buf = Zeroizing::new(vec![0u16; len + 1]);
                                let copied = if len > 0 {
                                    GetWindowTextW(edit_hwnd, &mut utf16_buf).max(0) as usize
                                } else {
                                    0
                                };
                                scrub_edit_control(hdlg);
                                decode_utf16_secret(&utf16_buf[..copied.min(len)])
                            } else {
                                Err(())
                            };
                        (*ctx_ptr).submitted = Some(captured);
                    } else {
                        scrub_edit_control(hdlg);
                    }
                    let _ = EndDialog(hdlg, IDOK.0 as isize);
                    1
                } else if control_id == IDCANCEL.0 {
                    scrub_edit_control(hdlg);
                    let _ = EndDialog(hdlg, IDCANCEL.0 as isize);
                    1
                } else {
                    0
                }
            }
            WM_CLOSE => {
                scrub_edit_control(hdlg);
                let _ = EndDialog(hdlg, IDCANCEL.0 as isize);
                1
            }
            WM_DESTROY => {
                scrub_edit_control(hdlg);
                0
            }
            _ => 0,
        }
    }

    /// Production Windows 11+ native modal credential dialog adapter.
    /// Must be invoked on the UI thread owning the Tauri `main` window HWND.
    pub(crate) struct Win32CredentialDialogPrompter {
        build_probe: fn() -> Option<u32>,
    }

    impl Win32CredentialDialogPrompter {
        pub(crate) const fn new() -> Self {
            Self {
                build_probe: current_windows_build,
            }
        }

        #[cfg(test)]
        pub(crate) const fn with_build_probe(build_probe: fn() -> Option<u32>) -> Self {
            Self { build_probe }
        }
    }

    impl CredentialDialogPrompter for Win32CredentialDialogPrompter {
        fn prompt_for_api_key(
            &self,
            anchor: WindowAnchor,
            provider: AiProvider,
        ) -> KeyEntryDialogOutcome {
            if !is_supported_windows_build((self.build_probe)()) {
                return KeyEntryDialogOutcome::UnsupportedPlatform;
            }

            let Some(owner_hwnd) = validate_owner_hwnd_on_current_thread(anchor) else {
                return KeyEntryDialogOutcome::Unavailable;
            };

            let template = build_key_entry_dialog_template(provider);
            let mut ctx = DialogContext {
                owner_hwnd,
                submitted: None,
            };

            let result = unsafe {
                DialogBoxIndirectParamW(
                    None,
                    template.as_ptr() as *const DLGTEMPLATE,
                    Some(owner_hwnd),
                    Some(key_entry_dlg_proc),
                    LPARAM(&mut ctx as *mut DialogContext as isize),
                )
            };

            if result == IDOK.0 as isize {
                match ctx.submitted.take() {
                    Some(Ok(secret)) => KeyEntryDialogOutcome::Submitted(secret),
                    _ => KeyEntryDialogOutcome::Unavailable,
                }
            } else if result == IDCANCEL.0 as isize {
                KeyEntryDialogOutcome::Cancelled
            } else {
                KeyEntryDialogOutcome::Unavailable
            }
        }

        fn confirm_remove_api_key(
            &self,
            anchor: WindowAnchor,
            provider: AiProvider,
        ) -> RemoveConfirmDialogOutcome {
            if !is_supported_windows_build((self.build_probe)()) {
                return RemoveConfirmDialogOutcome::UnsupportedPlatform;
            }

            let Some(owner_hwnd) = validate_owner_hwnd_on_current_thread(anchor) else {
                return RemoveConfirmDialogOutcome::Unavailable;
            };

            let (title, body) = remove_confirm_strings(provider);
            let title_w: Vec<u16> = title.encode_utf16().chain(core::iter::once(0)).collect();
            let body_w: Vec<u16> = body.encode_utf16().chain(core::iter::once(0)).collect();

            let result = unsafe {
                MessageBoxW(
                    Some(owner_hwnd),
                    PCWSTR(body_w.as_ptr()),
                    PCWSTR(title_w.as_ptr()),
                    MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_APPLMODAL,
                )
            };

            if result == IDYES {
                RemoveConfirmDialogOutcome::Confirmed
            } else if result.0 == 0 {
                RemoveConfirmDialogOutcome::Unavailable
            } else {
                RemoveConfirmDialogOutcome::Cancelled
            }
        }
    }

    #[cfg(test)]
    mod win32_tests {
        use super::*;

        fn read_u16(words: &[u16], idx: &mut usize) -> u16 {
            let v = words[*idx];
            *idx += 1;
            v
        }

        fn read_u32(words: &[u16], idx: &mut usize) -> u32 {
            let lo = u32::from(read_u16(words, idx));
            let hi = u32::from(read_u16(words, idx));
            lo | (hi << 16)
        }

        fn read_utf16_nul(words: &[u16], idx: &mut usize) -> String {
            let start = *idx;
            while words[*idx] != 0 {
                *idx += 1;
            }
            let s = String::from_utf16(&words[start..*idx]).expect("valid utf-16 in template");
            *idx += 1; // skip NUL terminator
            s
        }

        #[test]
        fn dialog_template_binary_layout_is_valid_for_google_and_nvidia() {
            for (provider, expected_name) in [
                (AiProvider::Google, "Google Gemini"),
                (AiProvider::Nvidia, "NVIDIA NIM"),
            ] {
                let dwords = build_key_entry_dialog_template(provider);
                assert!(!dwords.is_empty());
                assert_eq!(dwords.as_ptr().align_offset(4), 0);

                let words: Vec<u16> = dwords
                    .iter()
                    .flat_map(|&dw| [(dw & 0xFFFF) as u16, (dw >> 16) as u16])
                    .collect();

                let mut idx = 0usize;
                let style = read_u32(&words, &mut idx);
                let _ex_style = read_u32(&words, &mut idx);
                let cdit = read_u16(&words, &mut idx);
                let _x = read_u16(&words, &mut idx);
                let _y = read_u16(&words, &mut idx);
                let cx = read_u16(&words, &mut idx);
                let cy = read_u16(&words, &mut idx);

                assert_eq!(cdit, 4);
                assert!(cx > 0 && cy > 0);
                assert_ne!(style & (DS_MODALFRAME as u32), 0);
                assert_ne!(style & (DS_SETFONT as u32), 0);
                assert_ne!(style & (DS_CENTER as u32), 0);
                assert_eq!(read_u16(&words, &mut idx), 0); // no menu
                assert_eq!(read_u16(&words, &mut idx), 0); // standard class

                let title = read_utf16_nul(&words, &mut idx);
                assert!(title.contains(expected_name));

                let font_pt = read_u16(&words, &mut idx);
                let font_face = read_utf16_nul(&words, &mut idx);
                assert_eq!(font_pt, 9);
                assert_eq!(font_face, "Segoe UI");

                let mut items = Vec::new();
                for _ in 0..cdit {
                    if idx % 2 != 0 {
                        assert_eq!(read_u16(&words, &mut idx), 0);
                    }
                    assert_eq!(idx % 2, 0, "DLGITEMTEMPLATE must be DWORD-aligned");
                    let item_style = read_u32(&words, &mut idx);
                    let _item_ex = read_u32(&words, &mut idx);
                    let _ix = read_u16(&words, &mut idx);
                    let _iy = read_u16(&words, &mut idx);
                    let _icx = read_u16(&words, &mut idx);
                    let _icy = read_u16(&words, &mut idx);
                    let id = read_u16(&words, &mut idx);
                    assert_eq!(read_u16(&words, &mut idx), 0xFFFF);
                    let class_atom = read_u16(&words, &mut idx);
                    let item_text = read_utf16_nul(&words, &mut idx);
                    assert_eq!(read_u16(&words, &mut idx), 0);
                    items.push((item_style, id, class_atom, item_text));
                }

                // Item 1: provider label
                assert_eq!(items[0].2, ATOM_STATIC);
                assert!(items[0].3.contains(expected_name));
                assert_eq!(items[0].0 & WS_TABSTOP.0, 0);

                // Item 2: masked EDIT control with ES_PASSWORD & WS_TABSTOP
                assert_eq!(items[1].1, IDC_API_KEY_EDIT as u16);
                assert_eq!(items[1].2, ATOM_EDIT);
                assert_ne!(items[1].0 & (ES_PASSWORD as u32), 0);
                assert_ne!(items[1].0 & WS_TABSTOP.0, 0);
                assert!(items[1].3.is_empty());

                // Item 3: default Guardar button (IDOK)
                assert_eq!(items[2].1, IDOK.0 as u16);
                assert_eq!(items[2].2, ATOM_BUTTON);
                assert_ne!(items[2].0 & (BS_DEFPUSHBUTTON as u32), 0);
                assert_eq!(items[2].3, "Guardar");

                // Item 4: Cancelar button (IDCANCEL)
                assert_eq!(items[3].1, IDCANCEL.0 as u16);
                assert_eq!(items[3].2, ATOM_BUTTON);
                assert_eq!(items[3].3, "Cancelar");
            }
        }

        #[test]
        fn remove_confirmation_copy_identifies_provider_explicitly() {
            let (g_title, g_body) = remove_confirm_strings(AiProvider::Google);
            assert!(g_title.contains("Google Gemini"));
            assert!(g_body.contains("Google Gemini"));

            let (n_title, n_body) = remove_confirm_strings(AiProvider::Nvidia);
            assert!(n_title.contains("NVIDIA NIM"));
            assert!(n_body.contains("NVIDIA NIM"));
        }

        #[test]
        fn decode_utf16_secret_converts_valid_text_and_rejects_unpaired_surrogates() {
            let sample = "sk-test-fake-provider-key-0123456789";
            let units: Vec<u16> = sample.encode_utf16().collect();
            let decoded = decode_utf16_secret(&units).expect("valid UTF-16 decodes");
            assert_eq!(decoded.as_str(), sample);

            // Unpaired high surrogate fails closed.
            let invalid = [0xD800u16, b'a' as u16];
            assert!(decode_utf16_secret(&invalid).is_err());
        }

        #[test]
        fn win32_prompter_fails_closed_on_win10_missing_hwnd_and_invalid_hwnd() {
            let win10 = Win32CredentialDialogPrompter::with_build_probe(|| Some(19045));
            assert!(matches!(
                win10.prompt_for_api_key(WindowAnchor::test_valid(), AiProvider::Google),
                KeyEntryDialogOutcome::UnsupportedPlatform
            ));
            assert_eq!(
                win10.confirm_remove_api_key(WindowAnchor::test_valid(), AiProvider::Nvidia),
                RemoveConfirmDialogOutcome::UnsupportedPlatform
            );

            let win11 = Win32CredentialDialogPrompter::with_build_probe(|| Some(22631));
            assert!(matches!(
                win11.prompt_for_api_key(WindowAnchor::test_missing(), AiProvider::Google),
                KeyEntryDialogOutcome::Unavailable
            ));
            assert_eq!(
                win11.confirm_remove_api_key(WindowAnchor::test_missing(), AiProvider::Nvidia),
                RemoveConfirmDialogOutcome::Unavailable
            );

            // Fabricated non-window HWND fails IsWindow() / owner-thread check without opening UI.
            let fake_hwnd = WindowAnchor::from_raw_hwnd(0x00DE_AD00).expect("non-zero");
            assert!(matches!(
                win11.prompt_for_api_key(fake_hwnd, AiProvider::Google),
                KeyEntryDialogOutcome::Unavailable
            ));
            assert_eq!(
                win11.confirm_remove_api_key(fake_hwnd, AiProvider::Nvidia),
                RemoveConfirmDialogOutcome::Unavailable
            );
        }

        #[test]
        #[ignore = "live Windows smoke test; run explicitly with --ignored --nocapture --test-threads=1"]
        fn live_win32_modal_dialog_smoke_google_and_nvidia() {
            use std::thread;
            use std::time::{Duration, Instant};

            use windows::Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, FindWindowW, PostMessageW, ShowWindow, SW_MINIMIZE,
                SW_RESTORE, WINDOW_EX_STYLE, WS_OVERLAPPEDWINDOW,
            };

            use crate::ai::ProviderCredentialStatus;
            use crate::provider_keys::store::{CredentialStore, KeyringCredentialStore};

            let store = KeyringCredentialStore;
            assert_eq!(
                store.status(AiProvider::Google),
                ProviderCredentialStatus::Missing,
                "precondition failed: Google credential must already be Missing before smoke test"
            );
            assert_eq!(
                store.status(AiProvider::Nvidia),
                ProviderCredentialStatus::Missing,
                "precondition failed: NVIDIA credential must already be Missing before smoke test"
            );

            let class_w: Vec<u16> = "STATIC".encode_utf16().chain(core::iter::once(0)).collect();
            let owner_title_w: Vec<u16> = "ORBIT Smoke Owner"
                .encode_utf16()
                .chain(core::iter::once(0))
                .collect();

            let owner_hwnd = unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    PCWSTR(class_w.as_ptr()),
                    PCWSTR(owner_title_w.as_ptr()),
                    WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                    120,
                    100,
                    960,
                    640,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .expect("create temporary top-level owner HWND");

            let owner_tid = unsafe { GetCurrentThreadId() };
            let owner_raw = owner_hwnd.0 as isize;
            let anchor = WindowAnchor::from_raw_hwnd(owner_raw).expect("non-zero owner HWND");
            let prompter = Win32CredentialDialogPrompter::new();

            for (scenario, minimize_owner, provider) in [
                ("normal_owner", false, AiProvider::Google),
                ("minimized_owner", true, AiProvider::Google),
                ("normal_owner", false, AiProvider::Nvidia),
                ("minimized_owner", true, AiProvider::Nvidia),
            ] {
                unsafe {
                    let _ = ShowWindow(
                        owner_hwnd,
                        if minimize_owner {
                            SW_MINIMIZE
                        } else {
                            SW_RESTORE
                        },
                    );
                }
                let mut raw_owner_rect = RECT::default();
                let _ = unsafe { GetWindowRect(owner_hwnd, &mut raw_owner_rect) };
                let owner_iconic = unsafe { IsIconic(owner_hwnd).as_bool() };

                let expected_title = key_entry_dialog_title(provider);
                let title_w: Vec<u16> = expected_title
                    .encode_utf16()
                    .chain(core::iter::once(0))
                    .collect();

                let watcher = thread::spawn(move || {
                    let deadline = Instant::now() + Duration::from_secs(5);
                    let owner = HWND(owner_raw as *mut c_void);
                    while Instant::now() < deadline {
                        if let Ok(dlg_hwnd) = unsafe { FindWindowW(None, PCWSTR(title_w.as_ptr())) }
                        {
                            let dlg_tid = unsafe { GetWindowThreadProcessId(dlg_hwnd, None) };
                            let visible = unsafe { IsWindowVisible(dlg_hwnd).as_bool() };
                            if dlg_tid == owner_tid && visible {
                                let mut dlg_rect = RECT::default();
                                let rect_ok =
                                    unsafe { GetWindowRect(dlg_hwnd, &mut dlg_rect).is_ok() };
                                let work_area = unsafe { resolve_monitor_work_area(owner) };
                                let _ = unsafe {
                                    PostMessageW(
                                        Some(dlg_hwnd),
                                        WM_COMMAND,
                                        WPARAM(IDCANCEL.0 as usize),
                                        LPARAM(0),
                                    )
                                };
                                return Some((
                                    visible,
                                    rect_ok.then(|| screen_rect_from_win32(dlg_rect)),
                                    work_area,
                                ));
                            }
                        }
                        thread::sleep(Duration::from_millis(20));
                    }
                    None
                });

                let outcome = prompter.prompt_for_api_key(anchor, provider);
                let observed = watcher
                    .join()
                    .expect("watcher thread completed cleanly")
                    .expect("live dialog became visible on screen within timeout");

                assert!(
                    matches!(outcome, KeyEntryDialogOutcome::Cancelled),
                    "expected Cancelled for {scenario}/{provider:?}, got {outcome:?}"
                );
                let (visible, maybe_dlg_rect, maybe_work_area) = observed;
                assert!(
                    visible,
                    "dialog must be visible for {scenario}/{provider:?}"
                );
                let dlg_rect = maybe_dlg_rect.expect("GetWindowRect succeeded on live dialog");
                let work_area = maybe_work_area.expect("monitor work area resolved");
                println!(
                    "SMOKE scenario={scenario} provider={provider:?} owner_iconic={owner_iconic} owner_rect=({},{},{},{}) dlg_rect=({},{},{},{}) work_area=({},{},{},{})",
                    raw_owner_rect.left,
                    raw_owner_rect.top,
                    raw_owner_rect.right,
                    raw_owner_rect.bottom,
                    dlg_rect.left,
                    dlg_rect.top,
                    dlg_rect.right,
                    dlg_rect.bottom,
                    work_area.left,
                    work_area.top,
                    work_area.right,
                    work_area.bottom
                );
                assert!(
                    work_area.contains_rect(dlg_rect),
                    "live dialog rect {dlg_rect:?} must stay inside work_area {work_area:?} for {scenario}/{provider:?}"
                );
            }

            let _ = unsafe { DestroyWindow(owner_hwnd) };

            assert_eq!(
                store.status(AiProvider::Google),
                ProviderCredentialStatus::Missing,
                "Google status must remain Missing after cancelled smoke dialogs"
            );
            assert_eq!(
                store.status(AiProvider::Nvidia),
                ProviderCredentialStatus::Missing,
                "NVIDIA status must remain Missing after cancelled smoke dialogs"
            );
        }
    }
}

#[cfg(test)]
mod geometry_tests {
    use super::{compute_dialog_position, ScreenRect};

    #[test]
    fn normal_centered_positioning_inside_monitor_work_area() {
        let work_area = ScreenRect::new(0, 0, 1920, 1040);
        let owner = ScreenRect::new(260, 120, 1460, 920);
        let (x, y) = compute_dialog_position(480, 260, Some(owner), work_area)
            .expect("valid centered position");
        assert_eq!((x, y), (620, 390));
        assert!(work_area.contains_rect(ScreenRect::new(x, y, x + 480, y + 260)));
    }

    #[test]
    fn owner_partially_outside_monitor_clamps_dialog_inside_work_area() {
        let work_area = ScreenRect::new(0, 0, 1536, 816);
        let dlg_w = 485;
        let dlg_h = 256;

        // Partially off left edge
        let left_owner = ScreenRect::new(-300, 100, 400, 700);
        let (lx, ly) = compute_dialog_position(dlg_w, dlg_h, Some(left_owner), work_area)
            .expect("clamped left position");
        assert_eq!(lx, 0);
        assert_eq!(ly, 272);
        assert!(work_area.contains_rect(ScreenRect::new(lx, ly, lx + dlg_w, ly + dlg_h)));

        // Partially off right & bottom edges
        let bottom_right_owner = ScreenRect::new(1300, 680, 2100, 1200);
        let (rx, ry) = compute_dialog_position(dlg_w, dlg_h, Some(bottom_right_owner), work_area)
            .expect("clamped bottom-right position");
        assert_eq!(rx, work_area.right - dlg_w);
        assert_eq!(ry, work_area.bottom - dlg_h);
        assert!(work_area.contains_rect(ScreenRect::new(rx, ry, rx + dlg_w, ry + dlg_h)));

        // Partially off top edge
        let top_owner = ScreenRect::new(400, -240, 1100, 120);
        let (tx, ty) = compute_dialog_position(dlg_w, dlg_h, Some(top_owner), work_area)
            .expect("clamped top position");
        assert_eq!(tx, 507);
        assert_eq!(ty, 0);
        assert!(work_area.contains_rect(ScreenRect::new(tx, ty, tx + dlg_w, ty + dlg_h)));
    }

    #[test]
    fn owner_completely_outside_visible_desktop_centers_within_work_area() {
        let work_area = ScreenRect::new(0, 0, 1536, 864);
        let dlg_w = 485;
        let dlg_h = 256;

        // Exact minimized/parked coordinates at 125% DPI that previously yielded (-25743, -25711),
        // standard 100% DPI minimized (-32000, -32000), far-right off-screen, and unavailable None.
        let offscreen_owners = [
            Some(ScreenRect::new(-25600, -25600, -25401, -25566)),
            Some(ScreenRect::new(-32000, -32000, -31840, -31972)),
            Some(ScreenRect::new(9000, 4000, 9800, 4600)),
            Some(ScreenRect::new(100, 100, 100, 100)), // degenerate zero-size owner
            None,
        ];

        let expected = ((1536 - dlg_w) / 2, (864 - dlg_h) / 2);
        for owner in offscreen_owners {
            let pos = compute_dialog_position(dlg_w, dlg_h, owner, work_area)
                .expect("off-screen owner falls back to work_area center");
            assert_eq!(pos, expected);
            assert!(work_area.contains_rect(ScreenRect::new(
                pos.0,
                pos.1,
                pos.0 + dlg_w,
                pos.1 + dlg_h
            )));
        }
    }

    #[test]
    fn negative_virtual_desktop_monitor_coordinates_are_preserved_and_clamped() {
        // Secondary monitor located to the left and slightly above the primary monitor.
        let work_area = ScreenRect::new(-1920, -200, 0, 840);
        let dlg_w = 480;
        let dlg_h = 260;

        // Normal owner on negative monitor
        let owner = ScreenRect::new(-1600, -100, -400, 700);
        let (cx, cy) = compute_dialog_position(dlg_w, dlg_h, Some(owner), work_area)
            .expect("centered on negative monitor");
        assert_eq!((cx, cy), (-1240, 170));
        assert!(work_area.contains_rect(ScreenRect::new(cx, cy, cx + dlg_w, cy + dlg_h)));

        // Owner partially overflowing left/top of negative monitor
        let overflow_owner = ScreenRect::new(-2200, -500, -1600, 100);
        let (ox, oy) = compute_dialog_position(dlg_w, dlg_h, Some(overflow_owner), work_area)
            .expect("clamped on negative monitor");
        assert_eq!((ox, oy), (-1920, -200));
        assert!(work_area.contains_rect(ScreenRect::new(ox, oy, ox + dlg_w, oy + dlg_h)));

        // Owner parked off-screen on negative monitor falls back to negative monitor center
        let parked_owner = ScreenRect::new(-25600, -25600, -25401, -25566);
        let (fx, fy) = compute_dialog_position(dlg_w, dlg_h, Some(parked_owner), work_area)
            .expect("centered on negative monitor work_area");
        assert_eq!((fx, fy), (-1200, 190));
        assert!(work_area.contains_rect(ScreenRect::new(fx, fy, fx + dlg_w, fy + dlg_h)));
    }

    #[test]
    fn dialog_larger_than_available_work_area_anchors_top_left_without_panicking() {
        let work_area = ScreenRect::new(-800, 40, -400, 240); // 400 x 200 work area

        // Dialog wider than work area, height fits
        let (wx, wy) =
            compute_dialog_position(600, 120, None, work_area).expect("wider dialog anchors left");
        assert_eq!(wx, work_area.left);
        assert_eq!(wy, 80);

        // Dialog taller than work area, width fits
        let (hx, hy) =
            compute_dialog_position(300, 350, None, work_area).expect("taller dialog anchors top");
        assert_eq!(hx, -750);
        assert_eq!(hy, work_area.top);

        // Dialog larger in both dimensions
        let (bx, by) = compute_dialog_position(700, 500, None, work_area)
            .expect("oversized dialog anchors top-left");
        assert_eq!((bx, by), (work_area.left, work_area.top));
    }

    #[test]
    fn final_dialog_rect_always_stays_inside_work_area_when_dimensions_permit() {
        let work_areas = [
            ScreenRect::new(0, 0, 1536, 816),
            ScreenRect::new(-1920, -1080, 0, -40),
            ScreenRect::new(1920, 0, 3840, 1040),
            ScreenRect::new(0, 40, 800, 600),
        ];
        let dialog_sizes = [(485, 256), (1, 1), (800, 560)];
        let owner_candidates = [
            None,
            Some(ScreenRect::new(-32000, -32000, -31840, -31972)),
            Some(ScreenRect::new(-25600, -25600, -25401, -25566)),
            Some(ScreenRect::new(-2500, -1400, -1500, -800)),
            Some(ScreenRect::new(-200, -100, 300, 200)),
            Some(ScreenRect::new(1400, 700, 2200, 1300)),
            Some(ScreenRect::new(3600, 800, 4200, 1200)),
            Some(ScreenRect::new(
                i32::MIN / 2,
                i32::MIN / 2,
                i32::MAX / 2,
                i32::MAX / 2,
            )),
        ];

        for work in work_areas {
            for (dw, dh) in dialog_sizes {
                if i64::from(dw) > work.width_i64() || i64::from(dh) > work.height_i64() {
                    continue;
                }
                for owner in owner_candidates {
                    let (x, y) = compute_dialog_position(dw, dh, owner, work)
                        .expect("position computed for fitting dialog");
                    let final_rect = ScreenRect::new(x, y, x + dw, y + dh);
                    assert!(
                        work.contains_rect(final_rect),
                        "dialog {final_rect:?} escaped work area {work:?} for owner {owner:?}"
                    );
                }
            }
        }

        // Invalid dialog or work area fails closed with None
        assert_eq!(
            compute_dialog_position(0, 200, None, ScreenRect::new(0, 0, 800, 600)),
            None
        );
        assert_eq!(
            compute_dialog_position(200, -10, None, ScreenRect::new(0, 0, 800, 600)),
            None
        );
        assert_eq!(
            compute_dialog_position(200, 100, None, ScreenRect::new(100, 100, 100, 500)),
            None
        );
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use crate::ai::AiProvider;
    use crate::auth::WindowAnchor;

    use super::{CredentialDialogPrompter, KeyEntryDialogOutcome, RemoveConfirmDialogOutcome};

    /// Fail-closed stub for non-Windows platforms.
    pub(crate) struct Win32CredentialDialogPrompter;

    impl Win32CredentialDialogPrompter {
        pub(crate) const fn new() -> Self {
            Self
        }
    }

    impl CredentialDialogPrompter for Win32CredentialDialogPrompter {
        fn prompt_for_api_key(
            &self,
            _anchor: WindowAnchor,
            _provider: AiProvider,
        ) -> KeyEntryDialogOutcome {
            KeyEntryDialogOutcome::UnsupportedPlatform
        }

        fn confirm_remove_api_key(
            &self,
            _anchor: WindowAnchor,
            _provider: AiProvider,
        ) -> RemoveConfirmDialogOutcome {
            RemoveConfirmDialogOutcome::UnsupportedPlatform
        }
    }
}

pub(crate) use imp::Win32CredentialDialogPrompter;
