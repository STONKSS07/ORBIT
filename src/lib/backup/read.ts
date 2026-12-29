// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Leitura e análise de arquivo .orbitbackup
// Descomprime o ZIP e expõe a estrutura bruta. Não valida
// conteúdo (isso fica para validate.ts) e não modifica dados.
// ─────────────────────────────────────────────────────────────

import { readZip, toText } from './zip';
import type { ParsedBackup, RawManifest } from './types';

/** Nomes de entrada obrigatórios no arquivo. */
const REQUIRED_ENTRIES = ['manifest.json', 'data.json'] as const;

/**
 * Lê um ficheiro .orbitbackup e retorna a sua estrutura bruta.
 * Lança erro se o ZIP não for legível ou faltarem entradas obrigatórias.
 * Não realiza validação de integridade nem modifica qualquer dado.
 */
export async function readAndParseBackup(blob: Blob): Promise<ParsedBackup> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  let files: Record<string, Uint8Array>;
  try {
    files = await readZip(bytes);
  } catch (err) {
    throw new Error(`Arquivo ZIP inválido ou corrompido: ${(err as Error).message}`);
  }

  const entryNames = Object.keys(files);
  if (entryNames.length === 0) {
    throw new Error('O arquivo não contém entradas.');
  }

  // Verificar entradas obrigatórias
  for (const name of REQUIRED_ENTRIES) {
    if (!(name in files)) {
      throw new Error(`Entrada obrigatória ausente: ${name}.`);
    }
  }

  // Ler manifesto
  const manifestRaw = files['manifest.json'];
  let manifest: RawManifest;
  try {
    manifest = JSON.parse(toText(manifestRaw)) as RawManifest;
  } catch {
    throw new Error('O manifesto (manifest.json) não é um JSON válido.');
  }

  // Ler data.json
  let dataJson: string;
  try {
    dataJson = toText(files['data.json']);
  } catch {
    throw new Error('Não foi possível ler o ficheiro de dados (data.json).');
  }

  // Coletar ativos (tudo o que não é manifest.json nem data.json)
  const assets: Array<{ index: number; path: string; buffer: ArrayBuffer }> = [];
  for (const [name, data] of Object.entries(files)) {
    if (name === 'manifest.json' || name === 'data.json') continue;
    assets.push({ index: -1, path: name, buffer: data });
  }

  return { manifest, dataJson, assets };
}
