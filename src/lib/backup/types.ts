// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Backup portátil (.orbitbackup)
// Tipos partilhados pelos módulos de construção, leitura,
// validação e restauro de arquivos de backup.
// ─────────────────────────────────────────────────────────────

import type { AssetMetadata } from '../../graphics3d/asset-storage';
import type { ExportFile } from '../../data/types';

export const BACKUP_APP = 'orbit';
export const BACKUP_FORMAT_VERSION = 1;

/** Versão do esquema de dados (appData) contido no backup. */
export const BACKUP_SCHEMA_VERSION = 1;

/** Limites de proteção contra ficheiros ZIP maliciosos / "zip bombs". */
export const BACKUP_LIMITS = {
  /** Tamanho total descomprimido máximo de todo o arquivo. */
  MAX_TOTAL_UNCOMPRESSED_BYTES: 100 * 1024 * 1024, // 100 MiB
  /** Número máximo de entradas no arquivo. */
  MAX_ENTRIES: 1000,
  /** Tamanho máximo de cada GLB (reutiliza a regra existente). */
  MAX_GLB_BYTES: 10 * 1024 * 1024, // 10 MiB
  /** Tamanho máximo do data.json. */
  MAX_JSON_BYTES: 50 * 1024 * 1024, // 50 MiB
} as const;

/** Entrada de ativo no inventário do manifesto. O caminho é gerado por índice. */
export interface AssetEntry {
  index: number;
  /** ID original do ativo na base orbit-assets. */
  id: string;
  /** Caminho gerado dentro do arquivo, ex.: assets/000001.glb */
  path: string;
  size: number;
  sha256: string;
  metadata: AssetMetadata;
}

/** Entrada opcional de wallpaper personalizado no manifesto (retrocompatível). */
export interface WallpaperBackupEntry {
  filename: string;
  path: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  sha256: string;
  positionX: number;
  positionY: number;
}

/** Manifesto bruto lido do arquivo (antes da validação completa). */
export interface RawManifest {
  app?: unknown;
  formatVersion?: unknown;
  schemaVersion?: unknown;
  appVersion?: unknown;
  createdAt?: unknown;
  data?: { size?: unknown; sha256?: unknown };
  assets?: unknown;
  wallpaper?: unknown;
}

/** Manifesto validado e tipado. */
export interface Manifest {
  app: 'orbit';
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  data: { size: number; sha256: string };
  assets: AssetEntry[];
  wallpaper?: WallpaperBackupEntry;
}

/** Resultado da leitura bruta do arquivo (estrutura apenas, sem efeitos colaterais). */
export interface ParsedBackup {
  manifest: RawManifest;
  dataJson: string;
  assets: Array<{ index: number; path: string; buffer: ArrayBuffer }>;
}

/** Ativo validado, pronto para ser restaurado. */
export interface ValidatedAsset {
  index: number;
  id: string;
  path: string;
  buffer: ArrayBuffer;
  size: number;
  sha256: string;
  metadata: AssetMetadata;
}

/** Wallpaper validado e pronto para restauro opcional. */
export interface ValidatedWallpaper {
  entry: WallpaperBackupEntry;
  buffer: ArrayBuffer;
}

/** Backup totalmente validado. Nenhum dado foi modificado até este ponto. */
export interface ValidatedBackup {
  manifest: Manifest;
  data: ExportFile;
  assets: ValidatedAsset[];
  wallpaper?: ValidatedWallpaper;
}

/** Resumo para exibir ao utilizador antes de confirmar o restauro. */
export interface BackupPreview {
  createdAt: string;
  tasks: number;
  projects: number;
  notes: number;
  goals: number;
  sessions: number;
  memories: number;
  models: number;
  totalSize: number;
}
