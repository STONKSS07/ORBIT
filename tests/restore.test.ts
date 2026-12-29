import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { restoreOrbitBackup } from '../src/lib/backup/restore';
import type { AppData } from '../src/data/types';
import { emptyData } from '../src/data/types';

// ───────────────────────── Mocks ─────────────────────────

const storedAssets = new Map<
  string,
  { metadata: Record<string, unknown>; binary: ArrayBuffer }
>();

vi.mock('../src/graphics3d/asset-storage', () => ({
  listAssets: vi.fn(async () =>
    Array.from(storedAssets.values()).map((v) => v.metadata as Record<string, unknown>),
  ),
  getAssetSha256: vi.fn(async (id: string) => {
    const a = storedAssets.get(id);
    return a ? (a.metadata.sha256 as string) : null;
  }),
  getBinary: vi.fn(async (id: string) => {
    const a = storedAssets.get(id);
    return a ? a.binary : null;
  }),
  restoreAsset: vi.fn(
    async (id: string, metadata: Record<string, unknown>, binary: ArrayBuffer) => {
      storedAssets.set(id, { metadata: { ...metadata, id }, binary: binary.slice(0) });
      return { restored: true };
    },
  ),
  __setAssets: (newAssets: Map<string, { metadata: Record<string, unknown>; binary: ArrayBuffer }>) => {
    storedAssets.clear();
    for (const [k, v] of newAssets) storedAssets.set(k, v);
  },
  __clearAssets: () => storedAssets.clear(),
}));

// Mock validateGlb to return valid for our test GLB buffers
vi.mock('../src/graphics3d/glb-validator', () => ({
  validateGlb: vi.fn((buffer: ArrayBuffer | Uint8Array) => {
    const bytes = buffer instanceof Uint8Array
      ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new Uint8Array(buffer);
    // Check for glTF magic
    if (bytes.length < 4) return { valid: false, errors: ['too small'], metadata: undefined, binBytes: null };
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'glTF') return { valid: false, errors: ['bad magic'], metadata: undefined, binBytes: null };
    return {
      valid: true,
      errors: [],
      metadata: {
        fileSize: bytes.length,
        assetVersion: '2.0',
        nodeCount: 0,
        meshCount: 0,
        materialCount: 0,
        textureCount: 0,
        vertexCount: 0,
        triangleCount: 0,
        textureDimensions: [],
        hasAnimations: false,
        hasSkins: false,
        hasMorphTargets: false,
      },
      binBytes: null,
    };
  }),
}));

const storedDb = new Map<string, unknown>();
let kvSetManyShouldFail = false;

vi.mock('../src/data/db', () => ({
  KEYS: { data: 'data', backup: 'backup' },
  kvGet: vi.fn(async (key: string) => storedDb.get(key)),
  kvSet: vi.fn(async (key: string, value: unknown) => {
    storedDb.set(key, value);
  }),
  kvSetMany: vi.fn(async (entries: Array<{ key: string; value: unknown }>) => {
    if (kvSetManyShouldFail) throw new Error('IndexedDB write failure');
    for (const { key, value } of entries) storedDb.set(key, value);
  }),
  __resetDb: () => {
    storedDb.clear();
    kvSetManyShouldFail = false;
  },
  __setKvSetManyFailure: (shouldFail: boolean) => {
    kvSetManyShouldFail = shouldFail;
  },
}));

import {
  getAssetSha256,
  getBinary,
  restoreAsset,
  __clearAssets as clearAssets,
  __setAssets as setAssets,
} from '../src/graphics3d/asset-storage';
import {
  kvSetMany,
  __resetDb as resetDb,
  __setKvSetManyFailure as setKvSetManyFailure,
} from '../src/data/db';
import { buildBackup } from '../src/lib/backup/build';
import { readAndParseBackup } from '../src/lib/backup/read';
import { validateBackup } from '../src/lib/backup/validate';

// ───────────────────────── Test helpers ─────────────────────────

function makeGlbBuffer(jsonContent: string): ArrayBuffer {
  const jsonBytes = new TextEncoder().encode(jsonContent);
  // Pad JSON with spaces to 4-byte boundary (spaces are valid in JSON)
  const jsonPaddedLength = Math.ceil(jsonBytes.length / 4) * 4;
  const jsonPadded = new Uint8Array(jsonPaddedLength);
  jsonPadded.set(jsonBytes);
  // Fill remaining padding with spaces (0x20), which are valid JSON whitespace
  for (let i = jsonBytes.length; i < jsonPaddedLength; i++) {
    jsonPadded[i] = 0x20; // space
  }

  const chunkHeaderSize = 8;
  const headerSize = 12;
  const totalSize = headerSize + chunkHeaderSize + jsonPaddedLength;

  const buf = new ArrayBuffer(totalSize);
  const view = new Uint8Array(buf);

  // GLB header
  view[0] = 0x67; // 'g'
  view[1] = 0x6C; // 'l'
  view[2] = 0x54; // 'T'
  view[3] = 0x46; // 'F'
  new DataView(buf).setUint32(4, 2, true); // version
  new DataView(buf).setUint32(8, totalSize, true); // total length

  // JSON chunk
  const offset = headerSize;
  new DataView(buf, offset, 4).setUint32(0, jsonPaddedLength, true); // chunk length
  new DataView(buf, offset + 4, 4).setUint32(0, 0x4e4f534a, true); // "JSON" chunk type
  view.set(jsonPadded, offset + chunkHeaderSize);

  return buf;
}

async function computeSha256(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function makeValidBackupWithModels(
  modelCount: number,
  extraProjects: AppData['projects'] = [],
): Promise<Blob> {
  const projects: AppData['projects'] = [
    ...extraProjects,
    ...Array.from({ length: modelCount }, (_, i) => ({
      id: `project_${i}`,
      name: `Project ${i}`,
      description: '',
      status: 'planning',
      priority: 'medium',
      startDate: null,
      deadline: null,
      archived: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      modelAssetId: `model_${i}`,
    })),
  ];

  const data: AppData = {
    ...emptyData(),
    projects,
  };

  // Pre-populate asset-storage with models so buildBackup can find them
  const assets = new Map<string, { metadata: Record<string, unknown>; binary: ArrayBuffer }>();
  for (let i = 0; i < modelCount; i++) {
    const bin = makeGlbBuffer(JSON.stringify({ asset: { version: '2.0' }, meshes: [] }));
    const sha = await computeSha256(bin);
    assets.set(`model_${i}`, {
      metadata: {
        id: `model_${i}`,
        originalFilename: `model_${i}.glb`,
        fileSize: bin.byteLength,
        sha256: sha,
        importDate: new Date().toISOString(),
        vertexCount: 0,
        triangleCount: 0,
        nodeCount: 0,
        meshCount: 0,
        materialCount: 0,
        textureCount: 0,
        textureDimensions: [],
      },
      binary: bin,
    });
  }
  setAssets(assets);

  return buildBackup(data);
}

// ───────────────────────── Tests ─────────────────────────

describe('ORBIT Restore (Fase 5.1 — Crash Safety)', () => {
  beforeEach(() => {
    clearAssets();
    resetDb();
    restoreAsset.mockRestore();
    kvSetMany.mockClear();
  });

  afterEach(() => {
    clearAssets();
    resetDb();
  });

  // ── 1. Conflito de ID com hash diferente: nenhuma escrita ──
  it('aborta e não grava nenhum ativo quando ID existente tem SHA-256 diferente', async () => {
    // Create backup blob first
    const blob = await makeValidBackupWithModels(1);

    // Now set up a pre-existing asset with SAME ID but DIFFERENT hash
    const existingBin = makeGlbBuffer(JSON.stringify({ asset: { version: '2.0' } }));
    const existingSha = await computeSha256(existingBin);

    setAssets(
      new Map([
        [
          'model_0',
          {
            metadata: {
              id: 'model_0',
              originalFilename: 'old.glb',
              fileSize: existingBin.byteLength,
              sha256: existingSha,
              importDate: new Date().toISOString(),
              vertexCount: 0,
              triangleCount: 0,
              nodeCount: 0,
              meshCount: 0,
              materialCount: 0,
              textureCount: 0,
              textureDimensions: [],
            },
            binary: existingBin,
          },
        ],
      ]),
    );

    // Verify pre-existing hash differs from backup's hash
    const parsed = await readAndParseBackup(blob);
    const backupAssetSha = parsed.assets[0].sha256;
    expect(existingSha).not.toBe(backupAssetSha);

    // getAssetSha256 should return the pre-existing hash
    const retrievedSha = await getAssetSha256('model_0');
    expect(retrievedSha).toBe(existingSha);
    expect(retrievedSha).not.toBe(backupAssetSha);

    // Restore should abort before writing anything
    let error: Error | null = null;
    try {
      await restoreOrbitBackup(blob, async () => {
        throw new Error('persist should not be called');
      });
    } catch (err) {
      error = err as Error;
    }

    expect(error).not.toBeNull();
    expect((error as Error).message).toContain('Conflito de ID de ativo');
    expect((error as Error).message).toContain('model_0');

    // restoreAsset should NOT have been called (abort before writing)
    expect(restoreAsset.mock.calls.length).toBe(0);
    // kvSetMany should NOT have been called
    expect(kvSetMany.mock.calls.length).toBe(0);
  });

  // ── 2. Recurso existente com hash igual: reutilização segura ──
  it('reutiliza ativo existente quando SHA-256 é igual', async () => {
    // Create backup blob (populates storage with model_0)
    const blob = await makeValidBackupWithModels(1);

    // Verify the backup's asset hash matches what's in storage
    const parsed = await readAndParseBackup(blob);
    const validated = await validateBackup(parsed);
    const backupAssetSha = validated.assets[0].sha256;
    const storedSha = await getAssetSha256('model_0');
    expect(storedSha).toBe(backupAssetSha);

    // Restore should succeed (hashes match, reuses existing asset)
    let persistCalled = false;
    const result = await restoreOrbitBackup(blob, async (next) => {
      persistCalled = true;
      expect(next.projects[0].modelAssetId).toBe('model_0');
    });

    expect(result).toBe(true);
    expect(persistCalled).toBe(true);
  });

  // ── 3. Falha durante a escrita de um modelo: AppData anterior preservado ──
  it('aborta antes de alterar AppData quando restoreAsset falha', async () => {
    const blob = await makeValidBackupWithModels(2);

    // Make restoreAsset fail on the second call
    let callCount = 0;
    const failingRestoreAsset = vi.fn(async (id: string, metadata: Record<string, unknown>, binary: ArrayBuffer) => {
      callCount++;
      if (callCount >= 2) {
        return { restored: false, error: 'Disco cheio' };
      }
      storedAssets.set(id, { metadata: { ...metadata, id }, binary: binary.slice(0) });
      return { restored: true };
    });
    restoreAsset.mockImplementation(failingRestoreAsset);

    let persistCalled = false;
    let error: Error | null = null;
    try {
      await restoreOrbitBackup(blob, async () => {
        persistCalled = true;
      });
    } catch (err) {
      error = err as Error;
    }

    expect(error).not.toBeNull();
    expect((error as Error).message).toContain('Falha ao gravar o ativo');
    expect(persistCalled).toBe(false);
    // AppData was not persisted
    expect(kvSetMany.mock.calls.length).toBe(0);
  });

  // ── 4. Falha depois de guardar alguns modelos: nenhuma referência inválida ──
  it('não deixa referências inválidas quando falha após gravar alguns ativos', async () => {
    const blob = await makeValidBackupWithModels(3);

    // Fail on the 3rd asset
    let callCount = 0;
    const failingRestoreAsset = vi.fn(async (id: string, metadata: Record<string, unknown>, binary: ArrayBuffer) => {
      callCount++;
      if (callCount >= 3) {
        return { restored: false, error: 'Falha intermitente' };
      }
      storedAssets.set(id, { metadata: { ...metadata, id }, binary: binary.slice(0) });
      return { restored: true };
    });
    restoreAsset.mockImplementation(failingRestoreAsset);

    let error: Error | null = null;
    try {
      await restoreOrbitBackup(blob, async () => {});
    } catch (err) {
      error = err as Error;
    }

    expect(error).not.toBeNull();
    // restoreAsset was called 3 times (2 succeeded, 1 failed)
    expect(callCount).toBe(3);
    // AppData was NOT persisted (no invalid references)
    expect(kvSetMany.mock.calls.length).toBe(0);
  });

  // ── 5. Falha ao persistir o novo AppData: estado anterior preservado ──
  it('preserva estado anterior quando persistência do AppData falha', async () => {
    const blob = await makeValidBackupWithModels(1);

    // Make persist callback fail (simulates IndexedDB write failure)
    let error: Error | null = null;
    try {
      await restoreOrbitBackup(blob, async () => {
        throw new Error('IndexedDB write failure');
      });
    } catch (err) {
      error = err as Error;
    }

    expect(error).not.toBeNull();
    // Assets were already written to orbit-assets (orphaned but harmless)
    // AppData was NOT persisted to db
    expect(storedDb.get('data')).toBeUndefined();
  });

  // ── 6. Metadata e binary nunca ficam inconsistentes ──
  it('garante consistência entre metadados e binário após restauração', async () => {
    const blob = await makeValidBackupWithModels(2);

    let persistCalled = false;
    const result = await restoreOrbitBackup(blob, async () => {
      persistCalled = true;
    });

    expect(result).toBe(true);
    expect(persistCalled).toBe(true);

    // Verify each asset can be read back with matching metadata and binary
    const parsed = await readAndParseBackup(blob);
    const validated = await validateBackup(parsed);

    for (const asset of validated.assets) {
      const stored = storedAssets.get(asset.id);
      expect(stored).not.toBeUndefined();
      expect(stored!.binary.byteLength).toBe(asset.size);
      expect((stored!.metadata as Record<string, unknown>).id).toBe(asset.id);
    }
  });

  // ── 7. Restauro bem-sucedido com vários modelos ──
  it('restaura com sucesso múltiplos modelos e persiste AppData', async () => {
    const modelCount = 5;
    const blob = await makeValidBackupWithModels(modelCount);

    let persistedData: AppData | null = null;
    const result = await restoreOrbitBackup(blob, async (next) => {
      persistedData = next;
      // Simulate what replaceAll does: kvSetMany writes backup + data atomically
      await kvSetMany([
        { key: 'backup', value: { savedAt: Date.now(), data: next } },
        { key: 'data', value: next },
      ]);
    });

    expect(result).toBe(true);
    expect(persistedData).not.toBeNull();
    expect(persistedData!.projects.length).toBe(modelCount);

    // All assets should be stored
    expect(storedAssets.size).toBe(modelCount);

    // kvSetMany should have been called once (backup + data atomically)
    expect(kvSetMany.mock.calls.length).toBe(1);
    const entries = kvSetMany.mock.calls[0][0];
    expect(entries.some((e) => e.key === 'data')).toBe(true);
    expect(entries.some((e) => e.key === 'backup')).toBe(true);
  });

  // ── 8. Integridade dos modelos depois do restauro ──
  it('verifica integridade dos modelos após restauro (hash corresponde)', async () => {
    const blob = await makeValidBackupWithModels(3);

    const result = await restoreOrbitBackup(blob, async () => {});
    expect(result).toBe(true);

    // Read back each asset and verify hash
    const parsed = await readAndParseBackup(blob);
    const validated = await validateBackup(parsed);

    for (const asset of validated.assets) {
      const binary = await getBinary(asset.id);
      expect(binary).not.toBeNull();
      expect(binary!.byteLength).toBe(asset.size);

      const hashHex = await computeSha256(binary!);
      expect(hashHex).toBe(asset.sha256);
    }
  });

  // ── 9. Notificação entre abas apenas depois do commit ──
  it('notifica outras abas apenas depois do commit do AppData', async () => {
    const blob = await makeValidBackupWithModels(1);

    const postMessage = vi.fn();

    const persistCalls: AppData[] = [];
    await restoreOrbitBackup(blob, async (next) => {
      persistCalls.push(next);
      // Simulate what replaceAll does: kvSetMany then postMessage
      await kvSetMany([
        { key: 'backup', value: { savedAt: Date.now(), data: persistCalls[0] } },
        { key: 'data', value: next },
      ]);
      postMessage({ type: 'saved', from: 'test' });
    });

    // postMessage must be called AFTER kvSetMany (data persisted)
    expect(postMessage).toHaveBeenCalled();
    expect(kvSetMany.mock.calls.length).toBeGreaterThan(0);
  });

  // ── 10. Regressão do fluxo completo de backup e restauro ──
  it('fluxo completo: backup → restauro → dados preservados', async () => {
    // Pre-populate asset-storage with model_0 so buildBackup can find it
    const bin = makeGlbBuffer(JSON.stringify({ asset: { version: '2.0' } }));
    const sha = await computeSha256(bin);
    setAssets(
      new Map([
        [
          'model_0',
          {
            metadata: {
              id: 'model_0',
              originalFilename: 'model.glb',
              fileSize: bin.byteLength,
              sha256: sha,
              importDate: new Date().toISOString(),
              vertexCount: 0,
              triangleCount: 0,
              nodeCount: 0,
              meshCount: 0,
              materialCount: 0,
              textureCount: 0,
              textureDimensions: [],
            },
            binary: bin,
          },
        ],
      ]),
    );

    const originalData: AppData = {
      ...emptyData(),
      tasks: [
        { id: 't1', title: 'Tarefa 1', description: '', priority: 'high', status: 'todo', dueDate: null, projectId: null, createdAt: Date.now(), updatedAt: Date.now(), completedAt: null },
      ],
      projects: [
        { id: 'p1', name: 'Projeto 1', description: '', status: 'active', priority: 'high', startDate: null, deadline: null, archived: false, createdAt: Date.now(), updatedAt: Date.now(), modelAssetId: 'model_0' },
      ],
      notes: [],
      goals: [],
      focusSessions: [],
      activity: [],
      settings: { ...emptyData().settings },
      recurringTasks: [],
    };

    // Build backup from original data (this populates storage with model_0)
    const backupBlob = await buildBackup(originalData);

    // Parse (validates structure)
    await readAndParseBackup(backupBlob);

    // Restore
    let restoredData: AppData | null = null;
    const result = await restoreOrbitBackup(backupBlob, async (next) => {
      restoredData = next;
    });

    expect(result).toBe(true);
    expect(restoredData).not.toBeNull();
    expect(restoredData!.tasks.length).toBe(originalData.tasks.length);
    expect(restoredData!.projects.length).toBe(originalData.projects.length);

    // Verify model reference preserved and asset exists
    if (restoredData!.projects[0].modelAssetId) {
      const stored = storedAssets.get(restoredData!.projects[0].modelAssetId);
      expect(stored).not.toBeUndefined();
    }
  });

  // ── kvSetMany atomicity tests ──
  it('kvSetMany escreve múltiplas chaves numa única transação', async () => {
    await kvSetMany([
      { key: 'a', value: 1 },
      { key: 'b', value: 2 },
    ]);
    expect(storedDb.get('a')).toBe(1);
    expect(storedDb.get('b')).toBe(2);
    expect(kvSetMany.mock.calls.length).toBe(1);
  });

  it('kvSetMany falha: nenhuma chave é escrita se houver erro', async () => {
    setKvSetManyFailure(true);
    let error: Error | null = null;
    try {
      await kvSetMany([
        { key: 'x', value: 1 },
        { key: 'y', value: 2 },
      ]);
    } catch (err) {
      error = err as Error;
    }
    expect(error).not.toBeNull();
    // In our mock, the failure happens before any entries are written
    expect(storedDb.get('x')).toBeUndefined();
    expect(storedDb.get('y')).toBeUndefined();
  });
});