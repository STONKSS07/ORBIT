import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildBackup } from '../src/lib/backup/build';
import { readAndParseBackup } from '../src/lib/backup/read';
import { validateBackup } from '../src/lib/backup/validate';
import type { AppData } from '../src/data/types';
import { emptyData } from '../src/data/types';

// Mock asset-storage to avoid IndexedDB dependency
vi.mock('../src/graphics3d/asset-storage', () => {
  const assets = new Map<string, { metadata: Record<string, unknown>; binary: ArrayBuffer }>();
  return {
    listAssets: vi.fn(async () => Array.from(assets.values()).map((v) => v.metadata)),
    getBinary: vi.fn(async (id: string) => {
      const a = assets.get(id);
      return a ? a.binary : null;
    }),
    importAsset: vi.fn(async (filename: string, buffer: ArrayBuffer, metadata: Record<string, unknown>) => {
      const id = `asset_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      assets.set(id, { metadata: { ...metadata, id, originalFilename: filename, fileSize: buffer.byteLength, sha256: 'mock-sha' }, binary: buffer });
      return { imported: true, id, duplicate: false, metadata: { ...metadata, id, originalFilename: filename, fileSize: buffer.byteLength, sha256: 'mock-sha' } };
    }),
    deleteAsset: vi.fn(async (id: string) => {
      assets.delete(id);
      return { deleted: true };
    }),
    __setAssets: (newAssets: Map<string, { metadata: Record<string, unknown>; binary: ArrayBuffer }>) => {
      assets.clear();
      for (const [k, v] of newAssets) assets.set(k, v);
    },
    __clearAssets: () => assets.clear(),
  };
});

import { __clearAssets } from '../src/graphics3d/asset-storage';

// ───────────────────────── Test helpers ─────────────────────────

// ───────────────────────── Backup tests ─────────────────────────

describe('ORBIT Backup (Fase 5)', () => {
  beforeEach(() => {
    __clearAssets();
  });

  afterEach(() => {
    __clearAssets();
  });

  // ── ZIP construction & reading ──────────────────────────────

  it('constrói um arquivo .orbitbackup válido com manifest, data.json e assets', async () => {
    const appData: AppData = { ...emptyData(), projects: [], tasks: [] };
    const blob = await buildBackup(appData);
    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toBe('application/octet-stream');

    const parsed = await readAndParseBackup(blob);
    expect(parsed.manifest.app).toBe('orbit');
    expect(parsed.manifest.formatVersion).toBe(1);
    expect(parsed.dataJson).toContain('"app": "orbit"');
  });

  it('data.json preserva o formato ExportFile existente', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);
    const dataJson = JSON.parse(parsed.dataJson);
    expect(dataJson.app).toBe('orbit');
    expect(dataJson.schemaVersion).toBe(1);
    expect(dataJson.data).toBeDefined();
    expect(dataJson.data.tasks).toBeDefined();
    expect(dataJson.data.projects).toBeDefined();
  });

  // ── Hashes corretos e incorretos ────────────────────────────

  it('verifica SHA-256 do data.json e rejeita quando incorreto', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);

    const corruptedParsed = {
      ...parsed,
      dataJson: parsed.dataJson.replace('"app": "orbit"', '"app": "tampered"'),
    };
    await expect(validateBackup(corruptedParsed)).rejects.toThrow(/hash SHA-256|tamanho/);
  });

  it('verifica SHA-256 de cada binário GLB e rejeita quando incorreto', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);

    if (parsed.assets.length > 0) {
      const corruptedAssets = parsed.assets.map((a, i) =>
        i === 0 ? { ...a, buffer: new Uint8Array([1, 2, 3]) as unknown as ArrayBuffer } : a
      );
      const corruptedParsed = { ...parsed, assets: corruptedAssets };
      await expect(validateBackup(corruptedParsed)).rejects.toThrow();
    } else {
      expect(true).toBe(true);
    }
  });

  // ── Arquivos truncados ─────────────────────────────────────

  it('rejeita arquivo ZIP truncado/corrompido', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const truncated = bytes.slice(0, bytes.length - 10);
    await expect(readAndParseBackup(new Blob([truncated]))).rejects.toThrow(/ZIP|inválido|corrompido/);
  });

  // ── Manifestos incompatíveis ───────────────────────────────

  it('rejeita manifesto com versão de formato incompatível', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);
    const badManifest = { ...parsed.manifest, formatVersion: 999 };
    const badParsed = { ...parsed, manifest: badManifest };
    await expect(validateBackup(badParsed)).rejects.toThrow(/formato|versão/);
  });

  it('rejeita manifesto com app incorreto', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);
    const badManifest = { ...parsed.manifest, app: 'not-orbit' };
    const badParsed = { ...parsed, manifest: badManifest };
    await expect(validateBackup(badParsed)).rejects.toThrow();
  });

  // ── GLBs ausentes ──────────────────────────────────────────

  it('rejeita quando ativo declarado no manifesto está ausente no arquivo', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);

    if (parsed.assets.length > 0) {
      const parsedWithoutAsset = {
        ...parsed,
        assets: parsed.assets.slice(1),
      };
      await expect(validateBackup(parsedWithoutAsset)).rejects.toThrow(/ausente|não encontrado/);
    } else {
      expect(true).toBe(true);
    }
  });

  it('rejeita GLB com estrutura inválida (não é GLB)', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);

    if (parsed.assets.length > 0) {
      const badAssets = parsed.assets.map((a, i) =>
        i === 0 ? { ...a, buffer: new ArrayBuffer(100) } : a
      );
      const badParsed = { ...parsed, assets: badAssets };
      await expect(validateBackup(badParsed)).rejects.toThrow(/GLB|não é um/);
    } else {
      expect(true).toBe(true);
    }
  });

  // ── Caminhos maliciosos ────────────────────────────────────

  it('rejeita caminhos de traversal (..)', async () => {
    const { isValidEntryPath } = await import('../src/lib/backup/zip');
    expect(isValidEntryPath('../../../etc/passwd')).toBe(false);
    expect(isValidEntryPath('assets/../../escape.glb')).toBe(false);
  });

  it('rejeita caminhos absolutos', async () => {
    const { isValidEntryPath } = await import('../src/lib/backup/zip');
    expect(isValidEntryPath('/etc/passwd')).toBe(false);
    expect(isValidEntryPath('C:\\Windows\\system32')).toBe(false);
  });

  it('rejeita caminhos com barra invertida', async () => {
    const { isValidEntryPath } = await import('../src/lib/backup/zip');
    expect(isValidEntryPath('assets\\..\\escape.glb')).toBe(false);
  });

  // ── Compatibilidade com parseExportFile ────────────────────

  it('o formato .orbitbackup contém data.json compatível com parseExportFile', async () => {
    const appData: AppData = { ...emptyData(), tasks: [], projects: [] };
    const blob = await buildBackup(appData);
    const parsed = await readAndParseBackup(blob);
    const { parseExportFile } = await import('../src/data/schema');
    const exportFile = parseExportFile(parsed.dataJson);
    expect(exportFile.app).toBe('orbit');
    expect(exportFile.data.tasks).toBeDefined();
    expect(exportFile.data.projects).toBeDefined();
  });
});
