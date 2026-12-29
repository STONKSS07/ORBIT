// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Validação de arquivo .orbitbackup
// Todas as validações de integridade e segurança.
// Não modifica qualquer dado até todas as validações passarem.
// ─────────────────────────────────────────────────────────────

import { parseExportFile, ValidationError } from '../../data/schema';
import { validateGlb } from '../../graphics3d/glb-validator';
import { MAX_WALLPAPER_BYTES, validateWallpaperBytes } from '../wallpaper';
import { sha256 } from './crypto';
import { isValidEntryPath, isAssetPath } from './zip';
import {
  BACKUP_APP,
  BACKUP_FORMAT_VERSION,
  BACKUP_SCHEMA_VERSION,
  BACKUP_LIMITS,
  type ParsedBackup,
  type RawManifest,
  type AssetEntry,
  type Manifest,
  type ValidatedAsset,
  type ValidatedBackup,
  type ValidatedWallpaper,
  type WallpaperBackupEntry,
} from './types';

const ALLOWED_WALLPAPER_PATHS = /^wallpaper\/current\.(png|jpg|webp|bmp)$/;

type ValidationIssue = string;

/** Erro tipificado para falhas de validação de backup. */
export class BackupValidationError extends Error {
  constructor(public issues: ValidationIssue[]) {
    super(issues[0] ?? 'Backup inválido');
    this.name = 'BackupValidationError';
  }
}

/**
 * Valida e tipifica o manifesto bruto.
 * Não modifica dados.
 */
function validateManifest(raw: RawManifest): Manifest {
  const issues: ValidationIssue[] = [];

  if (raw.app !== BACKUP_APP) {
    issues.push(`O campo "app" deve ser "${BACKUP_APP}".`);
  }
  if (raw.formatVersion !== BACKUP_FORMAT_VERSION) {
    issues.push(`Versão do formato não suportada (esperado ${BACKUP_FORMAT_VERSION}).`);
  }
  if (raw.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    issues.push(`Versão do esquema não suportada (esperado ${BACKUP_SCHEMA_VERSION}).`);
  }
  if (typeof raw.appVersion !== 'string' || !raw.appVersion.trim()) {
    issues.push('O campo "appVersion" é obrigatório.');
  }
  if (typeof raw.createdAt !== 'string' || !raw.createdAt.trim()) {
    issues.push('O campo "createdAt" é obrigatório.');
  }
  if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) {
    issues.push('O campo "data" é obrigatório.');
  } else {
    const d = raw.data as { size?: unknown; sha256?: unknown };
    if (typeof d.size !== 'number' || !Number.isFinite(d.size)) {
      issues.push('O campo "data.size" deve ser um número.');
    }
    if (typeof d.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.sha256)) {
      issues.push('O campo "data.sha256" deve ser um hash SHA-256 hexadecimal.');
    }
  }
  if (!Array.isArray(raw.assets)) {
    issues.push('O campo "assets" deve ser uma lista.');
  }

  if (issues.length) throw new BackupValidationError(issues);

  // A partir de aqui, raw.data e raw.assets são seguros (validados acima).
  const dataInfo = raw.data as { size: number; sha256: string };
  const rawAssets = raw.assets as Array<Record<string, unknown>>;

  const assets: AssetEntry[] = [];
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();

  for (let i = 0; i < rawAssets.length; i++) {
    const a = rawAssets[i];
    const path = `assets[${i}]`;
    const assetIssues: ValidationIssue[] = [];

    if (typeof a.id !== 'string' || !a.id.trim()) {
      assetIssues.push(`${path}.id é obrigatório.`);
    } else {
      if (seenIds.has(a.id)) assetIssues.push(`${path}.id é duplicado ("${a.id}").`);
      else seenIds.add(a.id);
    }

    if (typeof a.path !== 'string' || !isValidEntryPath(a.path)) {
      assetIssues.push(`${path}.caminho inválido.`);
    } else {
      if (!isAssetPath(a.path)) {
        assetIssues.push(`${path}.caminho deve seguir o padrão assets/NNNNNN.glb.`);
      } else {
        if (seenPaths.has(a.path)) assetIssues.push(`${path}.caminho é duplicado ("${a.path}").`);
        else seenPaths.add(a.path);
      }
    }

    if (typeof a.size !== 'number' || !Number.isFinite(a.size) || a.size < 0) {
      assetIssues.push(`${path}.size deve ser um número não negativo.`);
    }
    if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) {
      assetIssues.push(`${path}.sha256 deve ser um hash SHA-256 hexadecimal.`);
    }
    if (!a.metadata || typeof a.metadata !== 'object') {
      assetIssues.push(`${path}.metadados são obrigatórios.`);
    }

    if (assetIssues.length) throw new BackupValidationError(assetIssues);

    assets.push({
      index: i,
      id: a.id as string,
      path: a.path as string,
      size: a.size as number,
      sha256: a.sha256 as string,
      metadata: a.metadata as import('./types').AssetEntry['metadata'],
    });
  }

  let wallpaper: WallpaperBackupEntry | undefined;
  if (raw.wallpaper !== undefined) {
    if (!raw.wallpaper || typeof raw.wallpaper !== 'object' || Array.isArray(raw.wallpaper)) {
      throw new BackupValidationError(['O campo "wallpaper" deve ser um objeto válido.']);
    }
    const w = raw.wallpaper as Record<string, unknown>;
    if (
      typeof w.filename !== 'string' ||
      !w.filename.trim() ||
      typeof w.path !== 'string' ||
      !isValidEntryPath(w.path) ||
      !ALLOWED_WALLPAPER_PATHS.test(w.path) ||
      typeof w.mime !== 'string' ||
      typeof w.size !== 'number' ||
      !Number.isFinite(w.size) ||
      w.size <= 0 ||
      w.size > MAX_WALLPAPER_BYTES ||
      typeof w.width !== 'number' ||
      w.width <= 0 ||
      typeof w.height !== 'number' ||
      w.height <= 0 ||
      typeof w.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(w.sha256)
    ) {
      throw new BackupValidationError(['Os metadados de "wallpaper" no manifesto são inválidos.']);
    }
    wallpaper = {
      filename: w.filename,
      path: w.path,
      mime: w.mime,
      size: w.size,
      width: w.width,
      height: w.height,
      sha256: w.sha256,
      positionX: typeof w.positionX === 'number' && Number.isFinite(w.positionX) ? Math.max(0, Math.min(100, Math.round(w.positionX))) : 50,
      positionY: typeof w.positionY === 'number' && Number.isFinite(w.positionY) ? Math.max(0, Math.min(100, Math.round(w.positionY))) : 50,
    };
  }

  return {
    app: BACKUP_APP,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: raw.appVersion as string,
    createdAt: raw.createdAt as string,
    data: dataInfo,
    assets,
    ...(wallpaper ? { wallpaper } : {}),
  };
}

/**
 * Verifica se existem entradas inesperadas no arquivo (além de
 * manifest.json, data.json e as entradas de ativos declaradas).
 */
function checkUnexpectedEntries(
  parsed: ParsedBackup,
  manifest: Manifest,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const declaredAssetPaths = new Set(manifest.assets.map((a) => a.path));
  const allowed = new Set(['manifest.json', 'data.json']);
  declaredAssetPaths.forEach((p) => allowed.add(p));
  if (manifest.wallpaper) allowed.add(manifest.wallpaper.path);

  for (const name of Object.keys(parsed.assets.reduce((acc, a) => { acc[a.path] = true; return acc; }, {} as Record<string, boolean>))) {
    if (!allowed.has(name)) {
      issues.push(`Entrada inesperada no arquivo: "${name}".`);
    }
  }

  // Verificar que todos os ativos declarados no manifesto existem no arquivo.
  const presentPaths = new Set(
    Object.keys(
      parsed.assets.reduce((acc, a) => { acc[a.path] = true; return acc; }, {} as Record<string, boolean>),
    ),
  );
  for (const asset of manifest.assets) {
    if (!presentPaths.has(asset.path)) {
      issues.push(`Ativo declarado no manifesto não encontrado no arquivo: "${asset.path}".`);
    }
  }

  return issues;
}

/**
 * Validações de proteção contra ZIP bombs e limites de tamanho.
 */
function checkLimits(parsed: ParsedBackup, manifest: Manifest): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const totalUncompressed = parsed.assets.reduce(
    (sum, a) => sum + a.buffer.byteLength,
    0,
  );

  if (parsed.dataJson.length > BACKUP_LIMITS.MAX_JSON_BYTES) {
    issues.push(`O ficheiro data.json excede o tamanho máximo (${(BACKUP_LIMITS.MAX_JSON_BYTES / 1024 / 1024).toFixed(0)} MiB).`);
  }
  if (totalUncompressed > BACKUP_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES) {
    issues.push(`O tamanho total descomprimido excede o limite (${(BACKUP_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES / 1024 / 1024).toFixed(0)} MiB).`);
  }
  if (manifest.assets.length + 2 > BACKUP_LIMITS.MAX_ENTRIES) {
    issues.push(`O número de entradas excede o limite (${BACKUP_LIMITS.MAX_ENTRIES}).`);
  }
  if (manifest.assets.length === 0 && parsed.assets.length === 0) {
    // É válido ter zero ativos (workspace sem modelos).
  }

  return issues;
}

/**
 * Valida completamente um arquivo .orbitbackup analisado.
 * Verifica integridade, versão, caminhos, hashes, GLBs e consistência.
 * Não modifica qualquer dado.
 */
export async function validateBackup(
  parsed: ParsedBackup,
): Promise<ValidatedBackup> {
  const manifest = validateManifest(parsed.manifest);

  // ── 1. Entradas inesperadas / ausentes ─────────────────────────────
  const structureIssues = checkUnexpectedEntries(parsed, manifest);
  if (structureIssues.length) throw new BackupValidationError(structureIssues);

  // ── 2. Limites de tamanho ──────────────────────────────────────────
  const limitIssues = checkLimits(parsed, manifest);
  if (limitIssues.length) throw new BackupValidationError(limitIssues);

  // ── 3. Integridade do data.json (SHA-256) ──────────────────────────
  const dataBytes = new TextEncoder().encode(parsed.dataJson);
  const actualDataSize = dataBytes.length;
  const actualDataSha = await sha256(dataBytes);

  if (actualDataSize !== manifest.data.size) {
    throw new BackupValidationError([
      `O tamanho do data.json (${actualDataSize}) difere do manifesto (${manifest.data.size}).`,
    ]);
  }
  if (actualDataSha !== manifest.data.sha256) {
    throw new BackupValidationError([
      'O hash SHA-256 do data.json não confere com o manifesto.',
    ]);
  }

  // ── 4. Validar data.json com o validador existente ─────────────────
  let exportFile: import('../../data/types').ExportFile;
  try {
    exportFile = parseExportFile(parsed.dataJson);
  } catch (err) {
    if (err instanceof ValidationError) throw new BackupValidationError(err.issues);
    throw new BackupValidationError([`data.json inválido: ${(err as Error).message}`]);
  }

  // ── 5. Validar cada ativo GLB ──────────────────────────────────────
  const validatedAssets: ValidatedAsset[] = [];
  const assetBuffers = new Map<string, ArrayBuffer>();
  for (const a of parsed.assets) {
    assetBuffers.set(a.path, a.buffer);
  }

  for (const entry of manifest.assets) {
    const buffered = assetBuffers.get(entry.path);
    if (!buffered) {
      throw new BackupValidationError([`Ficheiro de ativo ausente: "${entry.path}".`]);
    }

    // Tamanho declarado vs. real
    if (buffered.byteLength !== entry.size) {
      throw new BackupValidationError([
        `O tamanho de "${entry.path}" (${buffered.byteLength}) difere do manifesto (${entry.size}).`,
      ]);
    }
    if (buffered.byteLength > BACKUP_LIMITS.MAX_GLB_BYTES) {
      throw new BackupValidationError([
        `O ficheiro "${entry.path}" excede o tamanho máximo de GLB (${(BACKUP_LIMITS.MAX_GLB_BYTES / 1024 / 1024).toFixed(0)} MiB).`,
      ]);
    }

    // SHA-256 do binário
    const actualSha = await sha256(buffered);
    if (actualSha !== entry.sha256) {
      throw new BackupValidationError([
        `O hash SHA-256 de "${entry.path}" não confere com o manifesto.`,
      ]);
    }

    // Validar estrutura GLB com o validador existente
    let glbResult: ReturnType<typeof validateGlb>;
    try {
      glbResult = validateGlb(buffered);
    } catch (err) {
      throw new BackupValidationError([
        `Falha ao validar "${entry.path}": ${(err as Error).message}`,
      ]);
    }
    if (!glbResult.valid || !glbResult.metadata) {
      throw new BackupValidationError([
        `O ficheiro "${entry.path}" não é um GLB válido: ${glbResult.errors.join('; ') || 'erro desconhecido'}`,
      ]);
    }

    validatedAssets.push({
      index: entry.index,
      id: entry.id,
      path: entry.path,
      buffer: buffered,
      size: entry.size,
      sha256: entry.sha256,
      metadata: entry.metadata,
    });
  }

  // ── 6. Consistência entre modelAssetId e os ativos incluídos ───────
  const includedIds = new Set(validatedAssets.map((a) => a.id));
  const referencedIds = new Set<string>();
  for (const project of exportFile.data.projects) {
    if (project.modelAssetId) referencedIds.add(project.modelAssetId);
  }

  for (const id of referencedIds) {
    if (!includedIds.has(id)) {
      throw new BackupValidationError([
        `O projeto referencia o modelo "${id}", que não está incluído no backup.`,
      ]);
    }
  }

  let validatedWallpaper: ValidatedWallpaper | undefined;
  if (manifest.wallpaper) {
    const wpBuf = assetBuffers.get(manifest.wallpaper.path);
    if (!wpBuf) {
      throw new BackupValidationError([`Ficheiro de wallpaper ausente: "${manifest.wallpaper.path}".`]);
    }
    if (wpBuf.byteLength !== manifest.wallpaper.size) {
      throw new BackupValidationError([
        `O tamanho do wallpaper (${wpBuf.byteLength}) difere do manifesto (${manifest.wallpaper.size}).`,
      ]);
    }
    const actualWpSha = await sha256(wpBuf);
    if (actualWpSha !== manifest.wallpaper.sha256) {
      throw new BackupValidationError(['O hash SHA-256 do wallpaper não confere com o manifesto.']);
    }
    try {
      validateWallpaperBytes(new Uint8Array(wpBuf));
    } catch {
      throw new BackupValidationError(['O ficheiro de wallpaper incluído no backup é inválido ou corrompido.']);
    }
    validatedWallpaper = {
      entry: manifest.wallpaper,
      buffer: wpBuf,
    };
  }

  return {
    manifest,
    data: exportFile,
    assets: validatedAssets,
    ...(validatedWallpaper ? { wallpaper: validatedWallpaper } : {}),
  };
}
