// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Restauro seguro de backup .orbitbackup
//
// O restauro é uma substituição integral do AppData (não um merge).
//
// Ordem obrigatória:
// 1. Ler e validar completamente o arquivo.
// 2. Verificar conflitos de IDs com os assets já existentes.
// 3. Preparar a gravação dos assets.
// 4. Gravar os assets em transação nas duas object stores.
// 5. Guardar o AppData atual no backup interno.
// 6. Persistir duravelmente o novo AppData.
// 7. Atualizar o estado React e sincronizar os outros separadores.
//
// Não limpa os assets antigos. Uma falha nunca deixa o ORBIT a
// apontar para modelos que não foram restaurados.
// ─────────────────────────────────────────────────────────────

import { readAndParseBackup } from './read';
import { validateBackup } from './validate';
import type { BackupPreview } from './types';
export type { BackupPreview };
import { getAssetSha256, getBinary, restoreAsset } from '../../graphics3d/asset-storage';
import { isTauriDesktop } from '../desktop';
import { notifyWallpaperUpdated, saveDesktopWallpaperBytes } from '../wallpaper';
import { sha256 } from './crypto';
import type { AppData } from '../../data/types';

/** Função para persistir o AppData (fornecida pelo React store). */
export type PersistAppData = (next: AppData) => Promise<void>;

/**
 * Lê um ficheiro .orbitbackup e devolve um pré-visualização dos dados
 * para exibir ao utilizador antes de confirmar o restauro.
 * Não modifica qualquer dado.
 */
export async function previewBackup(blob: Blob): Promise<BackupPreview> {
  const parsed = await readAndParseBackup(blob);
  const validated = await validateBackup(parsed);

  const { data } = validated;
  const totalSize =
    parsed.dataJson.length +
    validated.assets.reduce((sum, a) => sum + a.size, 0);

  return {
    createdAt: validated.manifest.createdAt,
    tasks: data.data.tasks.length,
    projects: data.data.projects.length,
    notes: data.data.notes.length,
    goals: data.data.goals.length,
    sessions: data.data.focusSessions.length,
    memories: data.data.memories?.length ?? 0,
    models: validated.assets.length,
    totalSize,
  };
}

/**
 * Restaura um backup .orbitbackup de forma segura e atómica.
 *
 * Passos:
 * 1. Lê e valida completamente o arquivo.
 * 2. Verifica conflitos de ID (mesmo ID, SHA-256 diferente → rejeita).
 * 3. Grava os assets em transação nas duas object stores.
 * 4. Guarda o AppData atual no backup interno (através de `persist`).
 * 5. Persiste o novo AppData (através de `persist`).
 *
 * O `persist` callback (fornecido pelo React store) é responsável por:
 *   - fazer backup do AppData atual em KEYS.backup
 *   - persistir o novo AppData em KEYS.data
 *   - atualizar o estado React (que dispara a sincronização entre separadores)
 *
 * Todos os assets são gravados ANTES de alterar o AppData, para que nunca
 * haja um momento em que o AppData referencia modelos ausentes.
 *
 * Não modifica qualquer dado antes de terminar todas as validações.
 * Os assets antigos são preservados (possibilita rollback).
 *
 * @param blob   Ficheiro .orbitbackup
 * @param persist Callback para guardar/atualizar o AppData (fornecido pelo store)
 * @returns true se o restauro foi concluído com sucesso.
 */
export async function restoreOrbitBackup(
  blob: Blob,
  persist: PersistAppData,
): Promise<boolean> {
  // ── 1. Ler e validar completamente o arquivo ───────────────────────
  const parsed = await readAndParseBackup(blob);
  const validated = await validateBackup(parsed);

  // ── 2. Verificar conflitos de IDs com assets já existentes ─────────
  // Se um ID existente tem SHA-256 diferente do arquivo, rejeita ANTES de modificar dados.
  for (const asset of validated.assets) {
    const existingSha = await getAssetSha256(asset.id);
    if (existingSha !== null && existingSha !== asset.sha256) {
      throw new Error(
        `Conflito de ID de ativo: "${asset.id}" já existe com um SHA-256 diferente. ` +
          'O restauro foi abortado para evitar perda de dados.',
      );
    }
  }

  // ── 3. & 4. Gravar os assets em transação nas duas object stores ───
  // Todos os assets são gravados ANTES de alterar o AppData, para que
  // nunca haja um momento em que o AppData referencia modelos ausentes.
  for (const asset of validated.assets) {
    const result = await restoreAsset(
      asset.id,
      asset.metadata,
      asset.buffer,
    );
    if (!result.restored) {
      throw new Error(
        `Falha ao gravar o ativo "${asset.id}": ${result.error ?? 'erro desconhecido'}. ` +
          'O restauro foi abortado antes de alterar os dados.',
      );
    }

    // ── Verificação pós-escrita (read-after-write) ───────────────────
    // Confirma que o ativo pode ser lido de volta e que o hash corresponde.
    // Sem esta verificação, uma escrita silenciosamente corrompida deixaria
    // o AppData a apontar para um modelo ilegível.
    const writtenBack = await getBinary(asset.id);
    if (!writtenBack) {
      throw new Error(
        `Verificação pós-escrita falhou: ativo "${asset.id}" não pôde ser lido após gravação.`,
      );
    }
    if (writtenBack.byteLength !== asset.buffer.byteLength) {
      throw new Error(
        `Verificação pós-escrita falhou: tamanho do ativo "${asset.id}" difere (${writtenBack.byteLength} vs ${asset.buffer.byteLength}).`,
      );
    }
    const writtenSha = await sha256(writtenBack);
    if (writtenSha !== asset.sha256) {
      throw new Error(
        `Verificação pós-escrita falhou: hash SHA-256 do ativo "${asset.id}" não confere após gravação.`,
      );
    }
  }

  // ── 4b. Restaurar wallpaper personalizado opcional (apenas desktop) ─
  if (validated.wallpaper && isTauriDesktop()) {
    const wp = validated.wallpaper;
    await saveDesktopWallpaperBytes(
      wp.entry.filename,
      new Uint8Array(wp.buffer),
      wp.entry.positionX,
      wp.entry.positionY,
    );
    notifyWallpaperUpdated();
  }

  // ── 5. & 6. Guardar AppData atual no backup e persistir o novo AppData ─
  // O callback `persist` (do React store) faz backup do dado atual antes
  // de substituir e persiste o novo dado de forma durável.
  await persist(validated.data.data);

  // ── 7. O estado React é atualizado pelo store e a sincronização entre
  //     separadores ocorre automaticamente via BroadcastChannel.
  return true;
}
