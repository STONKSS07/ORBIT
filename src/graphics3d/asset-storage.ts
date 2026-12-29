/**
 * Gerenciamento de ativos 3D isolado do ORBIT.
 *
 * Banco de dados IndexedDB dedicado: orbit-assets
 * Dois object stores: metadados e binários.
 * Nunca modifica o banco existente do ORBIT.
 * Nunca faz fallback para localStorage.
 */

import type { GlbMetadata } from './glb-validator';

const DB_NAME = 'orbit-assets';
const DB_VERSION = 1;
const STORE_METADATA = 'asset-metadata';
const STORE_BINARY = 'asset-binary';

export interface AssetMetadata {
  id: string;
  originalFilename: string;
  fileSize: number;
  sha256: string;
  importDate: string; // ISO 8601
  vertexCount: number;
  triangleCount: number;
  nodeCount: number;
  meshCount: number;
  materialCount: number;
  textureCount: number;
  textureDimensions: Array<{ width: number; height: number }>;
}

export interface AssetRecord {
  metadata: AssetMetadata;
  binary: ArrayBuffer;
}

export interface StorageInfo {
  available?: boolean;
  quota?: number;
  usage?: number;
  usagePercentage?: number;
}

export interface ImportResult {
  imported: boolean;
  id: string;
  duplicate: boolean;
  metadata?: AssetMetadata;
  error?: string;
}

export class AssetStorageError extends Error {
  constructor(message: string, public readonly code?: string) {
    super(message);
    this.name = 'AssetStorageError';
  }
}

/**
 * Verifica se o IndexedDB está disponível neste ambiente.
 */
export function isIndexedDBAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/**
 * Abre (ou cria) o banco orbit-assets com dois object stores.
 */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDBAvailable()) {
      reject(new AssetStorageError('IndexedDB indisponível neste ambiente', 'IDB_UNAVAILABLE'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => {
      reject(new AssetStorageError(`Falha ao abrir banco IndexedDB: ${request.error?.message}`, 'IDB_OPEN_ERROR'));
    };

    request.onblocked = () => {
      reject(new AssetStorageError('Abertura do banco bloqueada por outra conexão', 'IDB_BLOCKED'));
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      if (!db.objectStoreNames.contains(STORE_METADATA)) {
        const metaStore = db.createObjectStore(STORE_METADATA, { keyPath: 'id' });
        metaStore.createIndex('sha256', 'sha256', { unique: false });
        metaStore.createIndex('importDate', 'importDate', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_BINARY)) {
        db.createObjectStore(STORE_BINARY, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };
  });
}

/**
 * Computa SHA-256 de um ArrayBuffer.
 */
async function computeSha256(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Importa um ativo. Armazena metadados e binário atomaticamente numa
 * única transação. Detecta duplicados via SHA-256.
 */
export async function importAsset(
  filename: string,
  buffer: ArrayBuffer,
  glbMetadata: GlbMetadata,
): Promise<ImportResult> {
  if (!isIndexedDBAvailable()) {
    return { imported: false, id: '', duplicate: false, error: 'IndexedDB indisponível' };
  }

  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (err) {
    return { imported: false, id: '', duplicate: false, error: (err as Error).message };
  }

  const sha256 = await computeSha256(buffer);
  const importDate = new Date().toISOString();

  // Verificar duplicado pelo SHA-256 (índice de metadados)
  const existing = await findAssetBySha256(db, sha256);
  if (existing) {
    return { imported: false, id: existing.id, duplicate: true, metadata: existing };
  }

  const id = `${sha256.slice(0, 16)}-${Date.now()}`;

  const metadata: AssetMetadata = {
    id,
    originalFilename: filename,
    fileSize: buffer.byteLength,
    sha256,
    importDate,
    vertexCount: glbMetadata.vertexCount,
    triangleCount: glbMetadata.triangleCount,
    nodeCount: glbMetadata.nodeCount,
    meshCount: glbMetadata.meshCount,
    materialCount: glbMetadata.materialCount,
    textureCount: glbMetadata.textureCount,
    textureDimensions: glbMetadata.textureDimensions,
  };

  const binary: ArrayBuffer = buffer.slice(0);

  try {
    const tx = db.transaction([STORE_METADATA, STORE_BINARY], 'readwrite');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(new Error('Transação interrompida'));

      const metaStore = tx.objectStore(STORE_METADATA);
      metaStore.add(metadata);

      const binStore = tx.objectStore(STORE_BINARY);
      binStore.add({ id, binary });
    });
  } catch (err) {
    if ((err as DOMException)?.name === 'QuotaExceededError') {
      return { imported: false, id: '', duplicate: false, error: 'Cota de armazenamento excedida' };
    }
    return { imported: false, id: '', duplicate: false, error: (err as Error).message };
  } finally {
    db.close();
  }

  return { imported: true, id, duplicate: false, metadata };
}

/**
 * Encontra um ativo existente pelo SHA-256.
 */
async function findAssetBySha256(db: IDBDatabase, sha256: string): Promise<AssetMetadata | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_METADATA], 'readonly');
    const store = tx.objectStore(STORE_METADATA);
    const index = store.index('sha256');
    const request = index.getAll(IDBKeyRange.only(sha256));

    request.onsuccess = () => {
      const results = request.result as AssetMetadata[];
      resolve(results.length > 0 ? results[0] : null);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Recupera o SHA-256 de um ativo existente pelo id, se houver.
 * Usado para detetar conflitos de ID antes de restaurar um backup.
 */
export async function getAssetSha256(id: string): Promise<string | null> {
  const meta = await getMetadata(id);
  return meta ? meta.sha256 : null;
}

/**
 * Escreve um ativo com um ID específico nas duas object stores numa única
 * transação. Substitui qualquer ativo existente com o mesmo id.
 * Chamado apenas pelo restauro de backup (.orbitbackup), após validação
 * de integridade e verificação de conflitos de SHA-256.
 */
export async function restoreAsset(
  id: string,
  metadata: AssetMetadata,
  binary: ArrayBuffer,
): Promise<{ restored: boolean; error?: string }> {
  if (!isIndexedDBAvailable()) {
    return { restored: false, error: 'IndexedDB indisponível' };
  }

  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (err) {
    return { restored: false, error: (err as Error).message };
  }

  try {
    const tx = db.transaction([STORE_METADATA, STORE_BINARY], 'readwrite');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(new Error('Transação de restauro interrompida'));

      tx.objectStore(STORE_METADATA).put(metadata);
      tx.objectStore(STORE_BINARY).put({ id, binary: binary.slice(0) });
    });
  } catch (err) {
    if ((err as DOMException)?.name === 'QuotaExceededError') {
      return { restored: false, error: 'Cota de armazenamento excedida' };
    }
    return { restored: false, error: (err as Error).message };
  } finally {
    db.close();
  }

  return { restored: true };
}

/**
 * Recupera os metadados de um ativo pelo id.
 */
export async function getMetadata(id: string): Promise<AssetMetadata | null> {
  if (!isIndexedDBAvailable()) return null;
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch {
    return null;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_METADATA], 'readonly');
    const store = tx.objectStore(STORE_METADATA);
    const request = store.get(id);
    request.onsuccess = () => {
      db.close();
      resolve(request.result as AssetMetadata | null);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

/**
 * Recupera os dados binários de um ativo pelo id.
 */
export async function getBinary(id: string): Promise<ArrayBuffer | null> {
  if (!isIndexedDBAvailable()) return null;
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch {
    return null;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_BINARY], 'readonly');
    const store = tx.objectStore(STORE_BINARY);
    const request = store.get(id);
    request.onsuccess = () => {
      db.close();
      const result = request.result as { binary: ArrayBuffer } | undefined;
      resolve(result ? result.binary : null);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

/**
 * Lista todos os ativos (apenas metadados, sem binário).
 */
export async function listAssets(): Promise<AssetMetadata[]> {
  if (!isIndexedDBAvailable()) return [];
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch {
    return [];
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_METADATA], 'readonly');
    const store = tx.objectStore(STORE_METADATA);
    const request = store.getAll();
    request.onsuccess = () => {
      db.close();
      resolve(request.result as AssetMetadata[]);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

/**
 * Deleta um ativo: remove metadados e binário atomaticamente.
 */
export async function deleteAsset(id: string): Promise<{ deleted: boolean; error?: string }> {
  if (!isIndexedDBAvailable()) {
    return { deleted: false, error: 'IndexedDB indisponível' };
  }
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (err) {
    return { deleted: false, error: (err as Error).message };
  }

  try {
    const tx = db.transaction([STORE_METADATA, STORE_BINARY], 'readwrite');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(new Error('Transação de exclusão interrompida'));

      tx.objectStore(STORE_METADATA).delete(id);
      tx.objectStore(STORE_BINARY).delete(id);
    });
  } catch (err) {
    return { deleted: false, error: (err as Error).message };
  } finally {
    db.close();
  }

  return { deleted: true };
}

/**
 * Reporta uso e cota de armazenamento quando disponível.
 * Nunca lança erro: se indisponível, retorna info vazia e o chamador lida com falhas de gravação.
 */
export async function getStorageInfo(): Promise<StorageInfo> {
  const info: StorageInfo = { available: isIndexedDBAvailable() };

  if (typeof navigator.storage?.estimate === 'function') {
    try {
      const estimate = await navigator.storage.estimate();
      info.quota = estimate.quota;
      info.usage = estimate.usage;
      if (estimate.quota !== undefined && estimate.usage !== undefined) {
        info.usagePercentage = Math.round((estimate.usage / estimate.quota) * 100);
      }
    } catch {
      // quota indisponível; falhas de gravação ainda são tratadas corretamente
    }
  }

  return info;
}
