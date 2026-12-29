use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

pub const MAX_WALLPAPER_BYTES: usize = 50 * 1024 * 1024; // 50 MiB
const WALLPAPER_SUBDIR: &str = "wallpaper";
const META_FILENAME: &str = "meta.json";
const KNOWN_EXTENSIONS: [&str; 4] = ["png", "jpg", "webp", "bmp"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectedImage {
    pub ext: &'static str,
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperMeta {
    pub filename: String,
    pub stored_name: String,
    pub mime: String,
    pub size: usize,
    pub width: u32,
    pub height: u32,
    pub sha256: String,
    pub position_x: u8,
    pub position_y: u8,
    pub updated_at: u64,
}

/// Validates real binary image signatures and extracts intrinsic pixel dimensions.
/// Supports PNG, JPEG, WebP (VP8/VP8L/VP8X), and BMP.
pub fn validate_image_bytes(bytes: &[u8]) -> Result<DetectedImage, String> {
    if bytes.is_empty() {
        return Err("INVALID_EMPTY".to_string());
    }
    if bytes.len() > MAX_WALLPAPER_BYTES {
        return Err("INVALID_TOO_LARGE".to_string());
    }

    // PNG: 8-byte signature + IHDR chunk (length 13, type "IHDR", width u32be, height u32be)
    if bytes.len() >= 24 && bytes[0..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        if &bytes[12..16] != b"IHDR" {
            return Err("INVALID_CORRUPT".to_string());
        }
        let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if width == 0 || height == 0 {
            return Err("INVALID_CORRUPT".to_string());
        }
        return Ok(DetectedImage {
            ext: "png",
            mime: "image/png",
            width,
            height,
        });
    }

    // JPEG: SOI (FF D8 FF) + SOF marker containing height/width
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        let mut i = 2usize;
        while i + 1 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            while i < bytes.len() && bytes[i] == 0xFF {
                i += 1;
            }
            if i >= bytes.len() {
                break;
            }
            let marker = bytes[i];
            i += 1;
            // Standalone markers without length field
            if marker == 0xD8 || marker == 0xD9 || marker == 0x01 || (0xD0..=0xD7).contains(&marker)
            {
                if marker == 0xD9 {
                    break;
                }
                continue;
            }
            // Start of scan without SOF means malformed/truncated header
            if marker == 0xDA {
                break;
            }
            if i + 2 > bytes.len() {
                return Err("INVALID_CORRUPT".to_string());
            }
            let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
            if seg_len < 2 || i + seg_len > bytes.len() {
                return Err("INVALID_CORRUPT".to_string());
            }
            let is_sof = matches!(
                marker,
                0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
            );
            if is_sof {
                if seg_len < 7 {
                    return Err("INVALID_CORRUPT".to_string());
                }
                let height = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
                let width = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                if width == 0 || height == 0 {
                    return Err("INVALID_CORRUPT".to_string());
                }
                return Ok(DetectedImage {
                    ext: "jpg",
                    mime: "image/jpeg",
                    width,
                    height,
                });
            }
            i += seg_len;
        }
        return Err("INVALID_CORRUPT".to_string());
    }

    // WebP: RIFF <size> WEBP + VP8X / VP8L / VP8 chunk
    if bytes.len() >= 16 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let chunk = &bytes[12..16];
        if chunk == b"VP8X" && bytes.len() >= 30 {
            let width =
                1 + (bytes[24] as u32 | ((bytes[25] as u32) << 8) | ((bytes[26] as u32) << 16));
            let height =
                1 + (bytes[27] as u32 | ((bytes[28] as u32) << 8) | ((bytes[29] as u32) << 16));
            if width > 0 && height > 0 {
                return Ok(DetectedImage {
                    ext: "webp",
                    mime: "image/webp",
                    width,
                    height,
                });
            }
        } else if chunk == b"VP8L" && bytes.len() >= 25 && bytes[20] == 0x2F {
            let b0 = bytes[21] as u32;
            let b1 = bytes[22] as u32;
            let b2 = bytes[23] as u32;
            let b3 = bytes[24] as u32;
            let width = 1 + (b0 | ((b1 & 0x3F) << 8));
            let height = 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0F) << 10));
            if width > 0 && height > 0 {
                return Ok(DetectedImage {
                    ext: "webp",
                    mime: "image/webp",
                    width,
                    height,
                });
            }
        } else if chunk == b"VP8 " && bytes.len() >= 30 {
            // Frame tag starts at byte 20; keyframe start code at bytes 23..26 = 9D 01 2A
            if bytes[23] == 0x9D && bytes[24] == 0x01 && bytes[25] == 0x2A {
                let width = u16::from_le_bytes([bytes[26], bytes[27]]) as u32 & 0x3FFF;
                let height = u16::from_le_bytes([bytes[28], bytes[29]]) as u32 & 0x3FFF;
                if width > 0 && height > 0 {
                    return Ok(DetectedImage {
                        ext: "webp",
                        mime: "image/webp",
                        width,
                        height,
                    });
                }
            }
        }
        return Err("INVALID_CORRUPT".to_string());
    }

    // BMP: "BM" + 14-byte file header + DIB header (>= 40 bytes for BITMAPINFOHEADER)
    if bytes.len() >= 54 && &bytes[0..2] == b"BM" {
        let dib_size = u32::from_le_bytes([bytes[14], bytes[15], bytes[16], bytes[17]]);
        if dib_size < 40 {
            return Err("INVALID_CORRUPT".to_string());
        }
        let width_i = i32::from_le_bytes([bytes[18], bytes[19], bytes[20], bytes[21]]);
        let height_i = i32::from_le_bytes([bytes[22], bytes[23], bytes[24], bytes[25]]);
        if width_i <= 0 || height_i == 0 {
            return Err("INVALID_CORRUPT".to_string());
        }
        return Ok(DetectedImage {
            ext: "bmp",
            mime: "image/bmp",
            width: width_i as u32,
            height: height_i.unsigned_abs(),
        });
    }

    Err("INVALID_FORMAT".to_string())
}

/// Pure-Rust FIPS 180-4 SHA-256 hex digest (zero extra crate dependencies).
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() + 8) % 64 != 0 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 64];
    for chunk in msg.chunks_exact(64) {
        for (i, word) in w.iter_mut().take(16).enumerate() {
            let j = i * 4;
            *word = u32::from_be_bytes([chunk[j], chunk[j + 1], chunk[j + 2], chunk[j + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

fn wallpaper_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Failed to resolve local data directory: {e}"))?;
    Ok(base.join(WALLPAPER_SUBDIR))
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sanitize_display_filename(raw: &str, fallback_ext: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim();
    if base.is_empty() {
        return format!("wallpaper.{fallback_ext}");
    }
    base.chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(180)
        .collect::<String>()
}

fn is_allowed_stored_name(name: &str) -> bool {
    KNOWN_EXTENSIONS
        .iter()
        .any(|ext| name == format!("current.{ext}"))
}

fn write_atomic(target: &Path, data: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Invalid wallpaper storage path".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("SAVE_FAILED: {e}"))?;
    let tmp = parent.join(format!(
        ".tmp-{}-{}.part",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file"),
        now_millis()
    ));
    fs::write(&tmp, data).map_err(|e| format!("SAVE_FAILED: {e}"))?;
    if target.exists() {
        let _ = fs::remove_file(target);
    }
    if let Err(e) = fs::rename(&tmp, target) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("SAVE_FAILED: {e}"));
    }
    Ok(())
}

pub fn save_wallpaper_in_dir(
    dir: &Path,
    filename: &str,
    bytes: &[u8],
    position_x: u8,
    position_y: u8,
) -> Result<WallpaperMeta, String> {
    let detected = validate_image_bytes(bytes)?;
    fs::create_dir_all(dir).map_err(|e| format!("SAVE_FAILED: {e}"))?;

    let stored_name = format!("current.{}", detected.ext);
    let image_path = dir.join(&stored_name);

    // Copy original bytes verbatim — zero recompression or resizing.
    write_atomic(&image_path, bytes)?;

    // Remove stale files from previously used extensions.
    for ext in KNOWN_EXTENSIONS {
        let candidate_name = format!("current.{ext}");
        if candidate_name != stored_name {
            let old = dir.join(candidate_name);
            if old.exists() {
                let _ = fs::remove_file(old);
            }
        }
    }

    let meta = WallpaperMeta {
        filename: sanitize_display_filename(filename, detected.ext),
        stored_name,
        mime: detected.mime.to_string(),
        size: bytes.len(),
        width: detected.width,
        height: detected.height,
        sha256: sha256_hex(bytes),
        position_x: position_x.min(100),
        position_y: position_y.min(100),
        updated_at: now_millis(),
    };

    let meta_json =
        serde_json::to_vec_pretty(&meta).map_err(|e| format!("SAVE_FAILED: {e}"))?;
    write_atomic(&dir.join(META_FILENAME), &meta_json)?;

    Ok(meta)
}

pub fn get_meta_in_dir(dir: &Path) -> Result<Option<WallpaperMeta>, String> {
    let meta_path = dir.join(META_FILENAME);
    if !meta_path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&meta_path).map_err(|e| format!("READ_FAILED: {e}"))?;
    let meta: WallpaperMeta =
        serde_json::from_str(&raw).map_err(|e| format!("READ_FAILED: {e}"))?;
    if !is_allowed_stored_name(&meta.stored_name) {
        return Ok(None);
    }
    if !dir.join(&meta.stored_name).exists() {
        return Ok(None);
    }
    Ok(Some(meta))
}

pub fn read_bytes_in_dir(dir: &Path) -> Result<Vec<u8>, String> {
    let meta = get_meta_in_dir(dir)?.ok_or_else(|| "NOT_FOUND".to_string())?;
    let path = dir.join(&meta.stored_name);
    let bytes = fs::read(&path).map_err(|e| format!("READ_FAILED: {e}"))?;
    if bytes.len() > MAX_WALLPAPER_BYTES {
        return Err("INVALID_TOO_LARGE".to_string());
    }
    Ok(bytes)
}

pub fn set_position_in_dir(
    dir: &Path,
    position_x: u8,
    position_y: u8,
) -> Result<Option<WallpaperMeta>, String> {
    let Some(mut meta) = get_meta_in_dir(dir)? else {
        return Ok(None);
    };
    meta.position_x = position_x.min(100);
    meta.position_y = position_y.min(100);
    meta.updated_at = now_millis();
    let meta_json =
        serde_json::to_vec_pretty(&meta).map_err(|e| format!("SAVE_FAILED: {e}"))?;
    write_atomic(&dir.join(META_FILENAME), &meta_json)?;
    Ok(Some(meta))
}

pub fn clear_in_dir(dir: &Path) -> Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }
    for ext in KNOWN_EXTENSIONS {
        let p = dir.join(format!("current.{ext}"));
        if p.exists() {
            fs::remove_file(&p).map_err(|e| format!("CLEAR_FAILED: {e}"))?;
        }
    }
    let meta_path = dir.join(META_FILENAME);
    if meta_path.exists() {
        fs::remove_file(&meta_path).map_err(|e| format!("CLEAR_FAILED: {e}"))?;
    }
    Ok(())
}

#[cfg(windows)]
fn pick_image_dialog(parent_hwnd: Option<isize>) -> Result<Option<PathBuf>, String> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST, OPENFILENAMEW,
    };

    let filter: Vec<u16> = "Imagens (*.png;*.jpg;*.jpeg;*.webp;*.bmp)\0*.png;*.jpg;*.jpeg;*.webp;*.bmp\0\0"
        .encode_utf16()
        .collect();
    let title: Vec<u16> = "Escolher Wallpaper\0".encode_utf16().collect();
    let mut file_buf = vec![0u16; 32768];

    let mut ofn = OPENFILENAMEW::default();
    ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    ofn.hwndOwner = parent_hwnd.map(|h| HWND(h as *mut core::ffi::c_void)).unwrap_or_default();
    ofn.lpstrFilter = PCWSTR(filter.as_ptr());
    ofn.lpstrFile = PWSTR(file_buf.as_mut_ptr());
    ofn.nMaxFile = file_buf.len() as u32;
    ofn.lpstrTitle = PCWSTR(title.as_ptr());
    ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

    // SAFETY: all pointers outlive GetOpenFileNameW and buffer capacity matches nMaxFile.
    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if !ok.as_bool() {
        return Ok(None);
    }

    let end = file_buf.iter().position(|&c| c == 0).unwrap_or(0);
    if end == 0 {
        return Ok(None);
    }
    Ok(Some(PathBuf::from(String::from_utf16_lossy(&file_buf[..end]))))
}

#[cfg(not(windows))]
fn pick_image_dialog(_parent_hwnd: Option<isize>) -> Result<Option<PathBuf>, String> {
    Err("Native file picker is only supported on Windows.".to_string())
}

#[tauri::command]
pub async fn wallpaper_pick_and_save(
    window: tauri::Window,
    app: AppHandle,
) -> Result<Option<WallpaperMeta>, String> {
    #[cfg(windows)]
    let parent_hwnd = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(windows))]
    let parent_hwnd: Option<isize> = {
        let _ = window;
        None
    };

    let selected = tauri::async_runtime::spawn_blocking(move || pick_image_dialog(parent_hwnd))
        .await
        .map_err(|e| format!("PICK_FAILED: {e}"))??;

    let Some(path) = selected else {
        return Ok(None);
    };

    let metadata = fs::metadata(&path).map_err(|e| format!("READ_FAILED: {e}"))?;
    if metadata.len() as usize > MAX_WALLPAPER_BYTES {
        return Err("INVALID_TOO_LARGE".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("READ_FAILED: {e}"))?;
    let filename = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("wallpaper")
        .to_string();

    let dir = wallpaper_dir(&app)?;
    let meta = save_wallpaper_in_dir(&dir, &filename, &bytes, 50, 50)?;
    Ok(Some(meta))
}

#[tauri::command]
pub fn wallpaper_save_bytes(
    app: AppHandle,
    filename: String,
    bytes: Vec<u8>,
    position_x: Option<u8>,
    position_y: Option<u8>,
) -> Result<WallpaperMeta, String> {
    let dir = wallpaper_dir(&app)?;
    save_wallpaper_in_dir(
        &dir,
        &filename,
        &bytes,
        position_x.unwrap_or(50),
        position_y.unwrap_or(50),
    )
}

#[tauri::command]
pub fn wallpaper_get_meta(app: AppHandle) -> Result<Option<WallpaperMeta>, String> {
    let dir = wallpaper_dir(&app)?;
    get_meta_in_dir(&dir)
}

#[tauri::command]
pub fn wallpaper_read_bytes(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let dir = wallpaper_dir(&app)?;
    let bytes = read_bytes_in_dir(&dir)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn wallpaper_set_position(
    app: AppHandle,
    position_x: u8,
    position_y: u8,
) -> Result<Option<WallpaperMeta>, String> {
    let dir = wallpaper_dir(&app)?;
    set_position_in_dir(&dir, position_x, position_y)
}

#[tauri::command]
pub fn wallpaper_clear(app: AppHandle) -> Result<(), String> {
    let dir = wallpaper_dir(&app)?;
    clear_in_dir(&dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_png(w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
        out.extend_from_slice(&13u32.to_be_bytes());
        out.extend_from_slice(b"IHDR");
        out.extend_from_slice(&w.to_be_bytes());
        out.extend_from_slice(&h.to_be_bytes());
        out.extend_from_slice(&[8, 6, 0, 0, 0]);
        out.extend_from_slice(&[0, 0, 0, 0]); // dummy CRC
        out
    }

    fn make_jpeg(w: u16, h: u16) -> Vec<u8> {
        let mut out = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        out.extend_from_slice(&[0u8; 14]);
        out.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x0B, 0x08]);
        out.extend_from_slice(&h.to_be_bytes());
        out.extend_from_slice(&w.to_be_bytes());
        out.extend_from_slice(&[0x01, 0x01, 0x11, 0x00, 0xFF, 0xD9]);
        out
    }

    fn make_webp_vp8x(w: u32, h: u32) -> Vec<u8> {
        let wm = w - 1;
        let hm = h - 1;
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&22u32.to_le_bytes());
        out.extend_from_slice(b"WEBP");
        out.extend_from_slice(b"VP8X");
        out.extend_from_slice(&10u32.to_le_bytes());
        out.extend_from_slice(&[0, 0, 0, 0]);
        out.extend_from_slice(&[wm as u8, (wm >> 8) as u8, (wm >> 16) as u8]);
        out.extend_from_slice(&[hm as u8, (hm >> 8) as u8, (hm >> 16) as u8]);
        out
    }

    fn make_bmp(w: i32, h: i32) -> Vec<u8> {
        let mut out = vec![0u8; 54];
        out[0] = b'B';
        out[1] = b'M';
        out[14..18].copy_from_slice(&40u32.to_le_bytes());
        out[18..22].copy_from_slice(&w.to_le_bytes());
        out[22..26].copy_from_slice(&h.to_le_bytes());
        out
    }

    #[test]
    fn validates_png_jpeg_webp_and_bmp_real_headers() {
        let png = validate_image_bytes(&make_png(1920, 1080)).unwrap();
        assert_eq!((png.ext, png.width, png.height), ("png", 1920, 1080));

        let jpg = validate_image_bytes(&make_jpeg(1080, 1920)).unwrap();
        assert_eq!((jpg.ext, jpg.width, jpg.height), ("jpg", 1080, 1920));

        let webp = validate_image_bytes(&make_webp_vp8x(3440, 1440)).unwrap();
        assert_eq!((webp.ext, webp.width, webp.height), ("webp", 3440, 1440));

        let bmp = validate_image_bytes(&make_bmp(512, 512)).unwrap();
        assert_eq!((bmp.ext, bmp.width, bmp.height), ("bmp", 512, 512));
    }

    #[test]
    fn rejects_empty_fake_extension_and_corrupted_images() {
        assert_eq!(validate_image_bytes(&[]).unwrap_err(), "INVALID_EMPTY");
        assert_eq!(validate_image_bytes(b"not an image at all").unwrap_err(), "INVALID_FORMAT");
        assert_eq!(validate_image_bytes(&make_png(0, 100)).unwrap_err(), "INVALID_CORRUPT");
        assert_eq!(
            validate_image_bytes(&[0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x02]).unwrap_err(),
            "INVALID_CORRUPT"
        );
    }

    #[test]
    fn sha256_matches_standard_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn persists_exact_bytes_replaces_old_extension_updates_position_and_clears() {
        let dir = std::env::temp_dir().join(format!("orbit-wallpaper-test-{}", now_millis()));
        let _ = fs::remove_dir_all(&dir);

        let png_bytes = make_png(2560, 1440);
        let meta1 = save_wallpaper_in_dir(&dir, "meu-fundo.png", &png_bytes, 30, 70).unwrap();
        assert_eq!(meta1.stored_name, "current.png");
        assert_eq!(meta1.position_x, 30);
        assert_eq!(meta1.position_y, 70);
        assert_eq!(read_bytes_in_dir(&dir).unwrap(), png_bytes);

        let meta_pos = set_position_in_dir(&dir, 120, 40).unwrap().unwrap();
        assert_eq!(meta_pos.position_x, 100);
        assert_eq!(meta_pos.position_y, 40);

        let jpg_bytes = make_jpeg(1080, 1920);
        let meta2 = save_wallpaper_in_dir(&dir, "vertical.jpg", &jpg_bytes, 50, 50).unwrap();
        assert_eq!(meta2.stored_name, "current.jpg");
        assert!(!dir.join("current.png").exists());
        assert_eq!(read_bytes_in_dir(&dir).unwrap(), jpg_bytes);

        clear_in_dir(&dir).unwrap();
        assert!(get_meta_in_dir(&dir).unwrap().is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}
