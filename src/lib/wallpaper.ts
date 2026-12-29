// ─────────────────────────────────────────────────────────────
// ORBIT Custom Wallpaper — binary validation & Tauri v2 bridge
// Preserves original file bytes verbatim (zero recompression,
// zero Base64 in localStorage).
// ─────────────────────────────────────────────────────────────

import { isTauriDesktop } from './desktop';

export const MAX_WALLPAPER_BYTES = 50 * 1024 * 1024; // 50 MiB
export const WALLPAPER_UPDATED_EVENT = 'orbit:wallpaper-updated';

export type WallpaperErrorCode =
  | 'INVALID_EMPTY'
  | 'INVALID_TOO_LARGE'
  | 'INVALID_FORMAT'
  | 'INVALID_CORRUPT'
  | 'SAVE_FAILED';

export interface WallpaperDetected {
  ext: 'png' | 'jpg' | 'webp' | 'bmp';
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/bmp';
  width: number;
  height: number;
}

export interface WallpaperMeta {
  filename: string;
  storedName: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  sha256: string;
  positionX: number;
  positionY: number;
  updatedAt: number;
}

export class WallpaperValidationError extends Error {
  constructor(public code: WallpaperErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'WallpaperValidationError';
  }
}

export function normalizeWallpaperError(err: unknown): WallpaperErrorCode {
  if (err instanceof WallpaperValidationError) return err.code;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('INVALID_TOO_LARGE')) return 'INVALID_TOO_LARGE';
  if (msg.includes('INVALID_EMPTY')) return 'INVALID_EMPTY';
  if (msg.includes('INVALID_FORMAT')) return 'INVALID_FORMAT';
  if (msg.includes('INVALID_CORRUPT')) return 'INVALID_CORRUPT';
  return 'SAVE_FAILED';
}

function readU16BE(b: Uint8Array, i: number): number {
  return (b[i] << 8) | b[i + 1];
}

function readU32BE(b: Uint8Array, i: number): number {
  return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
}

function readU16LE(b: Uint8Array, i: number): number {
  return b[i] | (b[i + 1] << 8);
}

function readU32LE(b: Uint8Array, i: number): number {
  return (b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + ((b[i + 3] << 24) >>> 0)) >>> 0;
}

function readI32LE(b: Uint8Array, i: number): number {
  return b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
}

function asciiEq(b: Uint8Array, offset: number, s: string): boolean {
  if (offset + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) {
    if (b[offset + i] !== s.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Validates real binary image headers (never trusts file extension alone)
 * and extracts intrinsic pixel dimensions.
 */
export function validateWallpaperBytes(bytes: Uint8Array): WallpaperDetected {
  if (bytes.length === 0) {
    throw new WallpaperValidationError('INVALID_EMPTY');
  }
  if (bytes.length > MAX_WALLPAPER_BYTES) {
    throw new WallpaperValidationError('INVALID_TOO_LARGE');
  }

  // PNG
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    if (!asciiEq(bytes, 12, 'IHDR')) {
      throw new WallpaperValidationError('INVALID_CORRUPT');
    }
    const width = readU32BE(bytes, 16);
    const height = readU32BE(bytes, 20);
    if (width <= 0 || height <= 0) {
      throw new WallpaperValidationError('INVALID_CORRUPT');
    }
    return { ext: 'png', mime: 'image/png', width, height };
  }

  // JPEG
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let i = 2;
    while (i + 1 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        if (marker === 0xd9) break;
        continue;
      }
      if (marker === 0xda) break;
      if (i + 2 > bytes.length) {
        throw new WallpaperValidationError('INVALID_CORRUPT');
      }
      const segLen = readU16BE(bytes, i);
      if (segLen < 2 || i + segLen > bytes.length) {
        throw new WallpaperValidationError('INVALID_CORRUPT');
      }
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (segLen < 7) throw new WallpaperValidationError('INVALID_CORRUPT');
        const height = readU16BE(bytes, i + 3);
        const width = readU16BE(bytes, i + 5);
        if (width <= 0 || height <= 0) throw new WallpaperValidationError('INVALID_CORRUPT');
        return { ext: 'jpg', mime: 'image/jpeg', width, height };
      }
      i += segLen;
    }
    throw new WallpaperValidationError('INVALID_CORRUPT');
  }

  // WebP
  if (bytes.length >= 16 && asciiEq(bytes, 0, 'RIFF') && asciiEq(bytes, 8, 'WEBP')) {
    if (asciiEq(bytes, 12, 'VP8X') && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (width > 0 && height > 0) {
        return { ext: 'webp', mime: 'image/webp', width, height };
      }
    } else if (asciiEq(bytes, 12, 'VP8L') && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      if (width > 0 && height > 0) {
        return { ext: 'webp', mime: 'image/webp', width, height };
      }
    } else if (asciiEq(bytes, 12, 'VP8 ') && bytes.length >= 30) {
      if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const width = readU16LE(bytes, 26) & 0x3fff;
        const height = readU16LE(bytes, 28) & 0x3fff;
        if (width > 0 && height > 0) {
          return { ext: 'webp', mime: 'image/webp', width, height };
        }
      }
    }
    throw new WallpaperValidationError('INVALID_CORRUPT');
  }

  // BMP
  if (bytes.length >= 54 && asciiEq(bytes, 0, 'BM')) {
    const dibSize = readU32LE(bytes, 14);
    if (dibSize < 40) throw new WallpaperValidationError('INVALID_CORRUPT');
    const width = readI32LE(bytes, 18);
    const height = readI32LE(bytes, 22);
    if (width <= 0 || height === 0) throw new WallpaperValidationError('INVALID_CORRUPT');
    return { ext: 'bmp', mime: 'image/bmp', width, height: Math.abs(height) };
  }

  throw new WallpaperValidationError('INVALID_FORMAT');
}

/**
 * Verifies the browser/WebView2 can actually decode the image without altering bytes.
 */
export async function verifyImageDecodable(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const dims = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      if (dims.width <= 0 || dims.height <= 0) {
        throw new WallpaperValidationError('INVALID_CORRUPT');
      }
      return dims;
    } catch {
      throw new WallpaperValidationError('INVALID_CORRUPT');
    }
  }
  return new Promise((resolve, reject) => {
    const tempUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(tempUrl);
      if (dims.width <= 0 || dims.height <= 0) {
        reject(new WallpaperValidationError('INVALID_CORRUPT'));
      } else {
        resolve(dims);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      reject(new WallpaperValidationError('INVALID_CORRUPT'));
    };
    img.src = tempUrl;
  });
}

export function clampWallpaperPos(v: number): number {
  if (!Number.isFinite(v)) return 50;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function formatWallpaperSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ─── Tauri v2 Desktop IPC Wrappers ───────────────────────────

export async function pickDesktopWallpaper(): Promise<WallpaperMeta | null> {
  if (!isTauriDesktop()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<WallpaperMeta | null>('wallpaper_pick_and_save');
}

export async function getDesktopWallpaperMeta(): Promise<WallpaperMeta | null> {
  if (!isTauriDesktop()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<WallpaperMeta | null>('wallpaper_get_meta');
}

export async function readDesktopWallpaperBytes(): Promise<Uint8Array | null> {
  if (!isTauriDesktop()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('wallpaper_read_bytes');
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (raw instanceof Uint8Array) return raw;
  if (Array.isArray(raw)) return new Uint8Array(raw);
  return null;
}

export async function readDesktopWallpaperBlob(mime: string): Promise<Blob | null> {
  const bytes = await readDesktopWallpaperBytes();
  if (!bytes || bytes.byteLength === 0) return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mime || 'application/octet-stream' });
}

export async function saveDesktopWallpaperBytes(
  filename: string,
  bytes: Uint8Array,
  positionX = 50,
  positionY = 50,
): Promise<WallpaperMeta> {
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<WallpaperMeta>('wallpaper_save_bytes', {
    filename,
    bytes: Array.from(bytes),
    positionX: clampWallpaperPos(positionX),
    positionY: clampWallpaperPos(positionY),
  });
}

export async function setDesktopWallpaperPosition(
  positionX: number,
  positionY: number,
): Promise<WallpaperMeta | null> {
  if (!isTauriDesktop()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<WallpaperMeta | null>('wallpaper_set_position', {
    positionX: clampWallpaperPos(positionX),
    positionY: clampWallpaperPos(positionY),
  });
}

export async function clearDesktopWallpaper(): Promise<void> {
  if (!isTauriDesktop()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('wallpaper_clear');
}

export function notifyWallpaperUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(WALLPAPER_UPDATED_EVENT));
  }
}
