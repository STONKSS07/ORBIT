// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Utilitários ZIP (fflate)
// Criação e leitura de arquivos .orbitbackup sem compressão
// dispendiosa dos binários GLB (nível 0 = armazenamento puro).
// ─────────────────────────────────────────────────────────────

import { zip as fflateZip, unzip as fflateUnzip, strToU8, strFromU8 } from 'fflate';
import type { Unzipped } from 'fflate';

/** Opções de criação ZIP: sem compressão (level 0) para proteger os GLBs. */
const ZIP_OPTS = { level: 0 as const };

/** Cria um arquivo ZIP em memória a partir de um dicionário caminho → bytes. */
export async function createZip(files: Record<string, Uint8Array>): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    fflateZip(files, ZIP_OPTS, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

/** Lê um arquivo ZIP e retorna um dicionário caminho → bytes descomprimidos. */
export async function readZip(data: Uint8Array): Promise<Unzipped> {
  return new Promise<Unzipped>((resolve, reject) => {
    fflateUnzip(data, (err, files) => {
      if (err) reject(err);
      else resolve(files);
    });
  });
}

/** Converte uma string para Uint8Array (UTF-8). */
export function toBytes(text: string): Uint8Array {
  return strToU8(text);
}

/** Converte Uint8Array para string (UTF-8). */
export function toText(bytes: Uint8Array): string {
  return strFromU8(bytes);
}

/** Caminhos esperados no arquivo .orbitbackup. */
export const BACKUP_ENTRY_NAMES = {
  manifest: 'manifest.json',
  data: 'data.json',
} as const;

/** Prefixo da pasta de ativos dentro do arquivo. */
export const ASSETS_PREFIX = 'assets/';

/** Extensão esperada para ficheiros de ativo. */
export const ASSET_EXTENSION = '.glb';

/**
 * Valida que um caminho de entrada não é malicioso nem inválido.
 * Rejeita: traversal (..), caminhos absolutos, barras invertidas, bytes nulos,
 * caminhos vazios e segmentos "." ou "..".
 */
export function isValidEntryPath(path: string): boolean {
  if (!path || typeof path !== 'string') return false;
  if (path.includes('\0')) return false;
  if (path.startsWith('/') || path.startsWith('\\')) return false;
  if (path.includes('\\')) return false;

  const segments = path.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return false;
  }
  return true;
}

/**
 * Verifica se um caminho pertence à pasta de ativos e segue o padrão
 * assets/NNNNNN.glb (caminho gerado por índice).
 */
export function isAssetPath(path: string): boolean {
  if (!path.startsWith(ASSETS_PREFIX)) return false;
  const rest = path.slice(ASSETS_PREFIX.length);
  return rest.endsWith(ASSET_EXTENSION) && /^\d{6}\.glb$/.test(rest);
}

/** Nome do ficheiro de saída do backup. */
export function backupFileName(): string {
  const today = new Date().toISOString().slice(0, 10);
  return `orbit-backup-${today}.orbitbackup`;
}
