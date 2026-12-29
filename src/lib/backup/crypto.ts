// ─────────────────────────────────────────────────────────────
// ORBIT — Fase 5: Criptografia leve (SHA-256)
// Usado para integridade do manifesto, do data.json e dos binários.
// ─────────────────────────────────────────────────────────────

/** Calcula o resumo SHA-256 (hex) de um ArrayBuffer / Uint8Array. */
export async function sha256(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

  const subtle =
    typeof crypto !== 'undefined' && crypto.subtle
      ? crypto.subtle
      : (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;

  if (!subtle) {
    throw new Error('Crypto.Subtle não está disponível neste ambiente.');
  }

  const hashBuffer = await subtle.digest('SHA-256', bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}
