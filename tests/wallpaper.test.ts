import { describe, expect, it } from 'vitest';
import {
  MAX_WALLPAPER_BYTES,
  clampWallpaperPos,
  formatWallpaperSize,
  validateWallpaperBytes,
  WallpaperValidationError,
} from '../src/lib/wallpaper';
import { buildExport } from '../src/data/schema';
import { emptyData } from '../src/data/types';
import { sha256 } from '../src/lib/backup/crypto';
import { createZip, toBytes } from '../src/lib/backup/zip';
import { readAndParseBackup } from '../src/lib/backup/read';
import { validateBackup } from '../src/lib/backup/validate';
import { BACKUP_APP, BACKUP_FORMAT_VERSION, BACKUP_SCHEMA_VERSION } from '../src/lib/backup/types';

function makePng(w: number, h: number): Uint8Array {
  const b = new Uint8Array(29);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(8, 13, false);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  dv.setUint32(16, w, false);
  dv.setUint32(20, h, false);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}

function makeJpeg(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 0);
  b.set([0xff, 0xc0, 0x00, 0x0b, 0x08], 20);
  const dv = new DataView(b.buffer);
  dv.setUint16(25, h, false);
  dv.setUint16(27, w, false);
  b.set([0x01, 0x01, 0x11, 0x00], 29);
  return b;
}

function makeWebpVp8x(w: number, h: number): Uint8Array {
  const wm = w - 1;
  const hm = h - 1;
  const b = new Uint8Array(30);
  const dv = new DataView(b.buffer);
  b.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  dv.setUint32(4, 22, true);
  b.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  b.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  dv.setUint32(16, 10, true);
  b[24] = wm & 0xff;
  b[25] = (wm >> 8) & 0xff;
  b[26] = (wm >> 16) & 0xff;
  b[27] = hm & 0xff;
  b[28] = (hm >> 8) & 0xff;
  b[29] = (hm >> 16) & 0xff;
  return b;
}

function makeBmp(w: number, h: number): Uint8Array {
  const b = new Uint8Array(54);
  const dv = new DataView(b.buffer);
  b[0] = 0x42; // B
  b[1] = 0x4d; // M
  dv.setUint32(14, 40, true);
  dv.setInt32(18, w, true);
  dv.setInt32(22, h, true);
  return b;
}

describe('Custom Wallpaper binary validation & helpers', () => {
  it('accepts valid PNG, JPEG, WebP, and BMP across landscape, portrait, square, and ultrawide', () => {
    expect(validateWallpaperBytes(makePng(1920, 1080))).toEqual({
      ext: 'png',
      mime: 'image/png',
      width: 1920,
      height: 1080,
    });
    expect(validateWallpaperBytes(makeJpeg(1080, 1920))).toEqual({
      ext: 'jpg',
      mime: 'image/jpeg',
      width: 1080,
      height: 1920,
    });
    expect(validateWallpaperBytes(makeWebpVp8x(3440, 1440))).toEqual({
      ext: 'webp',
      mime: 'image/webp',
      width: 3440,
      height: 1440,
    });
    expect(validateWallpaperBytes(makeBmp(512, 512))).toEqual({
      ext: 'bmp',
      mime: 'image/bmp',
      width: 512,
      height: 512,
    });
  });

  it('rejects empty, fake extensions, corrupted headers, and oversized payloads', () => {
    expect(() => validateWallpaperBytes(new Uint8Array(0))).toThrowError(WallpaperValidationError);
    expect(() => validateWallpaperBytes(new TextEncoder().encode('fake png text'))).toThrowError(
      WallpaperValidationError,
    );
    expect(() => validateWallpaperBytes(makePng(0, 100))).toThrowError(WallpaperValidationError);
    expect(() => validateWallpaperBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x02]))).toThrowError(
      WallpaperValidationError,
    );
    const oversized = new Uint8Array(MAX_WALLPAPER_BYTES + 1);
    oversized.set(makePng(10, 10), 0);
    expect(() => validateWallpaperBytes(oversized)).toThrowError(WallpaperValidationError);
  });

  it('clamps framing position and formats sizes cleanly', () => {
    expect(clampWallpaperPos(-10)).toBe(0);
    expect(clampWallpaperPos(150)).toBe(100);
    expect(clampWallpaperPos(37.6)).toBe(38);
    expect(clampWallpaperPos(Number.NaN)).toBe(50);
    expect(formatWallpaperSize(512)).toBe('512 B');
    expect(formatWallpaperSize(2048)).toBe('2.0 KB');
    expect(formatWallpaperSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('validates .orbitbackup both without wallpaper (legacy) and with exact wallpaper bytes', async () => {
    const exportFile = buildExport(emptyData());
    const dataJson = JSON.stringify(exportFile, null, 2);
    const dataBytes = toBytes(dataJson);
    const dataSha = await sha256(dataBytes);

    // 1. Legacy backup without wallpaper remains valid
    const legacyManifest = {
      app: BACKUP_APP,
      formatVersion: BACKUP_FORMAT_VERSION,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appVersion: '1.0.0',
      createdAt: new Date().toISOString(),
      data: { size: dataBytes.length, sha256: dataSha },
      assets: [],
    };
    const legacyZip = await createZip({
      'manifest.json': toBytes(JSON.stringify(legacyManifest)),
      'data.json': dataBytes,
    });
    const parsedLegacy = await readAndParseBackup(new Blob([legacyZip]));
    const validatedLegacy = await validateBackup(parsedLegacy);
    expect(validatedLegacy.wallpaper).toBeUndefined();

    // 2. Backup with wallpaper preserves exact original bytes & framing
    const wpBytes = makePng(2560, 1440);
    const wpSha = await sha256(wpBytes);
    const wpManifest = {
      ...legacyManifest,
      wallpaper: {
        filename: 'desktop-hero.png',
        path: 'wallpaper/current.png',
        mime: 'image/png',
        size: wpBytes.byteLength,
        width: 2560,
        height: 1440,
        sha256: wpSha,
        positionX: 25,
        positionY: 75,
      },
    };
    const wpZip = await createZip({
      'manifest.json': toBytes(JSON.stringify(wpManifest)),
      'data.json': dataBytes,
      'wallpaper/current.png': wpBytes,
    });
    const parsedWp = await readAndParseBackup(new Blob([wpZip]));
    const validatedWp = await validateBackup(parsedWp);
    expect(validatedWp.wallpaper?.entry.filename).toBe('desktop-hero.png');
    expect(validatedWp.wallpaper?.entry.positionX).toBe(25);
    expect(validatedWp.wallpaper?.entry.positionY).toBe(75);
    expect(new Uint8Array(validatedWp.wallpaper!.buffer)).toEqual(wpBytes);
  });
});
