// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Construção de arquivo de backup .orbitbackup
// Lê todos os ativos de orbit-assets e empacota manifest.json,
// data.json (formato ExportFile) e os binários GLB.
// ─────────────────────────────────────────────────────────────

import { buildExport } from '../../data/schema';
import type { AppData, ExportFile } from '../../data/types';
import { listAssets, getBinary } from '../../graphics3d/asset-storage';
import { getDesktopWallpaperMeta, readDesktopWallpaperBytes } from '../wallpaper';
import { sha256 } from './crypto';
import { createZip, toBytes, ASSETS_PREFIX, backupFileName } from './zip';
import {
  BACKUP_APP,
  BACKUP_FORMAT_VERSION,
  BACKUP_SCHEMA_VERSION,
  type AssetEntry,
  type Manifest,
  type WallpaperBackupEntry,
} from './types';

/** Versão da aplicação (package.json). Mantida como constante para evitar import circular. */
const APP_VERSION = '1.0.0';

function assetPathForIndex(index: number): string {
  return `${ASSETS_PREFIX}${String(index).padStart(6, '0')}.glb`;
}

/**
 * Constrói um Blob .orbitbackup contendo todos os dados e todos os ativos GLB
 * existentes na base orbit-assets (não apenas os referenciados por projetos).
 *
 * Não comprime os GLBs (level 0) para evitar CPU dispendiosa.
 */
export async function buildBackup(data: AppData): Promise<Blob> {
  const createdAt = new Date().toISOString();

  // ── data.json — formato ExportFile preservado ──────────────────────
  const exportFile: ExportFile = buildExport(data);
  const dataJson = JSON.stringify(exportFile, null, 2);
  const dataBytes = toBytes(dataJson);
  const dataSha = await sha256(dataBytes);

  // ── Ativos — todos os existentes em orbit-assets ───────────────────
  const allAssets = await listAssets();

  const assetEntries: AssetEntry[] = [];
  const files: Record<string, Uint8Array> = {};

  for (let i = 0; i < allAssets.length; i++) {
    const asset = allAssets[i];
    const index = i + 1;
    const path = assetPathForIndex(index);

    const binary = await getBinary(asset.id);
    if (!binary) {
      // Um ativo sem binário não pode ser incluído com integridade. Salta.
      continue;
    }

    const buffer = binary;
    const size = buffer.byteLength;
    const sha = await sha256(buffer);

    assetEntries.push({
      index,
      id: asset.id,
      path,
      size,
      sha256: sha,
      metadata: asset,
    });

    files[path] = new Uint8Array(buffer);
  }

  // ── Wallpaper personalizado opcional (apenas quando disponível) ────
  let wallpaperEntry: WallpaperBackupEntry | undefined;
  try {
    const wpMeta = await getDesktopWallpaperMeta();
    if (wpMeta && ['current.png', 'current.jpg', 'current.webp', 'current.bmp'].includes(wpMeta.storedName)) {
      const wpBytes = await readDesktopWallpaperBytes();
      if (wpBytes && wpBytes.byteLength > 0) {
        const wpPath = `wallpaper/${wpMeta.storedName}`;
        const wpSha = await sha256(wpBytes);
        files[wpPath] = wpBytes;
        wallpaperEntry = {
          filename: wpMeta.filename,
          path: wpPath,
          mime: wpMeta.mime,
          size: wpBytes.byteLength,
          width: wpMeta.width,
          height: wpMeta.height,
          sha256: wpSha,
          positionX: wpMeta.positionX,
          positionY: wpMeta.positionY,
        };
      }
    }
  } catch {
    // Non-fatal: backups remain fully valid without wallpaper data.
  }

  // ── Manifesto ──────────────────────────────────────────────────────
  const manifest: Manifest = {
    app: BACKUP_APP,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    createdAt,
    data: { size: dataBytes.length, sha256: dataSha },
    assets: assetEntries,
    ...(wallpaperEntry ? { wallpaper: wallpaperEntry } : {}),
  };

  const manifestBytes = toBytes(JSON.stringify(manifest, null, 2));

  files['manifest.json'] = manifestBytes;
  files['data.json'] = dataBytes;

  // ── ZIP (sem compressão de GLBs) ───────────────────────────────────
  const zipBytes = await createZip(files);
  return new Blob([zipBytes], { type: 'application/octet-stream' });
}

/**
 * Faz download de um Blob como ficheiro .orbitbackup.
 */
export function downloadBackup(blob: Blob, fileName?: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName ?? backupFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
