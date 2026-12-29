import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { validateGlb, validateEmbeddedTextures, GLB_LIMITS } from '../src/graphics3d/glb-validator';

const GLB_HEADER_LENGTH = 12;

/** Constrói um cabeçalho GLB válido (12 bytes). */
function glbHeader(declaredLength: number, version = 2): ArrayBuffer {
  const buf = new ArrayBuffer(GLB_HEADER_LENGTH);
  const view = new DataView(buf);
  const enc = new TextEncoder();
  enc.encodeInto('glTF', new Uint8Array(buf, 0, 4));
  view.setUint32(4, version, true);
  view.setUint32(8, declaredLength, true);
  return buf;
}

/** Constrói um chunk JSON alinhado a 4 bytes (espaços são JSON válido). */
function jsonChunk(json: string): ArrayBuffer {
  const padded = json.padEnd(Math.ceil(json.length / 4) * 4, ' ');
  const bytes = new TextEncoder().encode(padded);
  const chunk = new ArrayBuffer(8 + bytes.length);
  const view = new DataView(chunk);
  view.setUint32(0, bytes.length, true); // chunkLength alinhado a 4
  view.setUint32(4, 0x4e4f534a, true); // "JSON"
  new Uint8Array(chunk, 8).set(bytes);
  return chunk;
}

/** Constrói um chunk BIN alinhado a 4 bytes com conteúdo zero. */
function binChunk(byteLength: number): ArrayBuffer {
  const padded = Math.ceil(byteLength / 4) * 4;
  const chunk = new ArrayBuffer(8 + padded);
  const view = new DataView(chunk);
  view.setUint32(0, padded, true); // chunkLength deve ser o tamanho alinhado (especificação GLB)
  view.setUint32(4, 0x004e4942, true); // "\0BIN"
  return chunk;
}

/** Monta um GLB completo a partir de chunks. */
function assembleGlb(...chunks: ArrayBuffer[]): ArrayBuffer {
  const total = GLB_HEADER_LENGTH + chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const header = glbHeader(total);
  const out = new Uint8Array(total);
  out.set(new Uint8Array(header), 0);
  let off = GLB_HEADER_LENGTH;
  for (const chunk of chunks) {
    out.set(new Uint8Array(chunk), off);
    off += chunk.byteLength;
  }
  return out.buffer;
}

/** GLTF JSON mínimo válido (sem buffers/acessores). */
function minimalGltf(): string {
  return JSON.stringify({
    asset: { version: '2.0', generator: 'test' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    buffers: [{ byteLength: 0 }],
    bufferViews: [],
    accessors: [],
  });
}

function makeValidGlb(): ArrayBuffer {
  return assembleGlb(jsonChunk(minimalGltf()), binChunk(0));
}

describe('GLB validator', () => {
  it('aceita um GLB válido', () => {
    const result = validateGlb(makeValidGlb());
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.metadata?.fileSize).toBeGreaterThan(0);
  });

  it('rejeita magic header inválido', () => {
    const header = glbHeader(12);
    const enc = new TextEncoder();
    enc.encodeInto('XXXX', new Uint8Array(header, 0, 4));
    const result = validateGlb(header);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('Magic'))).toBe(true);
  });

  it('rejeita versão errada do GLB', () => {
    const header = glbHeader(12, 1);
    const result = validateGlb(header);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('Versão'))).toBe(true);
  });

  it('rejeita comprimento declarado incorreto', () => {
    const buf = makeValidGlb();
    const result = validateGlb(buf.slice(0, buf.byteLength - 1));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('Comprimento declarado') || e.includes('difere'))).toBe(true);
  });

  it('rejeita chunk truncado (arquivo cortado no meio do chunk)', () => {
    const header = glbHeader(100);
    const json = jsonChunk(JSON.stringify({ asset: { version: '2.0' } }));
    // Corta antes do fim do chunk JSON
    const truncated = new Uint8Array(header.byteLength + 4);
    truncated.set(new Uint8Array(header), 0);
    truncated.set(new Uint8Array(json).slice(0, 4), header.byteLength);
    const result = validateGlb(truncated.buffer);
    expect(result.valid).toBe(false);
  });

  it('rejeita JSON inválido no chunk', () => {
    const result = validateGlb(assembleGlb( jsonChunk('{not valid json'), binChunk(0)));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('JSON'))).toBe(true);
  });

  it('rejeita referências de buffer inválidas', () => {
    const gltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 0 }],
      bufferViews: [{ buffer: 999, byteLength: 0 }],
      accessors: [],
      meshes: [],
      materials: [],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    });
    const result = validateGlb(assembleGlb( jsonChunk(gltf), binChunk(0)));
    expect(result.valid).toBe(false);
  });

  it('rejeita URIs externas em buffers', () => {
    const gltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'http://example.com/data.bin', byteLength: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4096, target: 34963 }],
      accessors: [],
      meshes: [],
      materials: [],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    });
    const result = validateGlb(assembleGlb( jsonChunk(gltf), binChunk(0)));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('externo'))).toBe(true);
  });

  it('rejeita animações', () => {
    const gltf = JSON.stringify({
      asset: { version: '2.0' },
      animations: [{ name: 'anim', channels: [] }],
      buffers: [{ byteLength: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4096, target: 34963 }],
      accessors: [],
      meshes: [],
      materials: [],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    });
    const result = validateGlb(assembleGlb( jsonChunk(gltf), binChunk(0)));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('animado'))).toBe(true);
  });

  it('rejeita arquivo acima de 10 MiB', () => {
    const big = new ArrayBuffer(10 * 1024 * 1024 + 1);
    const result = validateGlb(big);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('10 MiB'))).toBe(true);
  });

  it('rejeita excesso de triângulos', () => {
    const gltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4096, target: 34963 }],
      accessors: [{ bufferView: 0, componentType: 5123, count: 300003, type: 'SCALAR' }],
      meshes: [{ primitives: [{ attributes: {}, indices: 0, mode: 4 }] }],
      materials: [],
      nodes: [{ mesh: 0 }],
      scene: 0,
      scenes: [{ nodes: [0] }],
    });
    const result = validateGlb(assembleGlb( jsonChunk(gltf), binChunk(0)));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('triângulos'))).toBe(true);
  });

  it('rejeita excesso de vértices', () => {
    const gltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4096, target: 34963 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 200001, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      materials: [],
      nodes: [{ mesh: 0 }],
      scene: 0,
      scenes: [{ nodes: [0] }],
    });
    const result = validateGlb(assembleGlb( jsonChunk(gltf), binChunk(0)));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('vértices'))).toBe(true);
  });

  it('rejeita modo de primitiva não suportado (LINES = 1)', () => {
    const gltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4096, target: 34963 }],
      accessors: [{ bufferView: 0, componentType: 5123, count: 6, type: 'SCALAR' }],
      meshes: [{ primitives: [{ attributes: {}, indices: 0, mode: 1 }] }],
      materials: [],
      nodes: [{ mesh: 0 }],
      scene: 0,
      scenes: [{ nodes: [0] }],
    });
    const result = validateGlb(assembleGlb( jsonChunk(gltf), binChunk(0)));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('primitiva'))).toBe(true);
  });

  it('expõe limites centralizados', () => {
    expect(GLB_LIMITS.MAX_FILE_SIZE_BYTES).toBe(10 * 1024 * 1024);
    expect(GLB_LIMITS.MAX_TRIANGLES).toBe(100_000);
    expect(GLB_LIMITS.MAX_VERTICES).toBe(200_000);
    expect(GLB_LIMITS.MAX_NODES).toBe(256);
    expect(GLB_LIMITS.MAX_MESHES).toBe(64);
    expect(GLB_LIMITS.MAX_MATERIALS).toBe(32);
    expect(GLB_LIMITS.MAX_TEXTURES).toBe(8);
    expect(GLB_LIMITS.MAX_TEXTURE_DIMENSION).toBe(1024);
    expect(GLB_LIMITS.MAX_ESTIMATED_TEXTURE_MEMORY_BYTES).toBe(16 * 1024 * 1024);
  });
});

// ─────────────────────────────────────────────────────────────
// validateEmbeddedTextures — bufferView images
// ─────────────────────────────────────────────────────────────

let mockDims: { width: number; height: number } | null = null;

beforeEach(() => {
  mockDims = null;
  globalThis.createImageBitmap = async (): Promise<ImageBitmap> => {
    if (!mockDims) throw new Error('decode falhou');
    return { width: mockDims.width, height: mockDims.height, close() {} } as unknown as ImageBitmap;
  };
});

afterEach(() => {
  globalThis.createImageBitmap = undefined as unknown as typeof createImageBitmap;
});

/** Mínimo PNG (1×1) — apenas para garantir bytes não vazios; a decodificação é mocada. */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x9d, 0x73, 0x61, 0x52, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0xc3, 0xf9, 0x00, 0x00, 0x00,
  0x02, 0x00, 0x01, 0xe2, 0x22, 0xbc, 0x3c, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function glbWithBufferViewImage(image: { bufferView: number; mimeType: string }, binBytes: Uint8Array): ArrayBuffer {
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: binBytes.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binBytes.byteLength, target: 34962 }],
    accessors: [],
    meshes: [],
    materials: [],
    textures: [{ source: 0 }],
    images: [image],
    nodes: [],
    scene: 0,
    scenes: [{ nodes: [] }],
  };
  return assembleGlb(jsonChunk(JSON.stringify(gltf)), binChunk(binBytes.byteLength));
}

describe('validateEmbeddedTextures — bufferView images', () => {
  it('aceita imagem incorporada através de bufferView', async () => {
    mockDims = { width: 8, height: 8 };
    const glb = glbWithBufferViewImage({ bufferView: 0, mimeType: 'image/png' }, PNG_BYTES);
    const result = validateGlb(glb);
    expect(result.valid).toBe(true);
    expect(result.binBytes).not.toBeNull();

    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: PNG_BYTES.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: PNG_BYTES.byteLength, target: 34962 }],
      accessors: [],
      meshes: [],
      materials: [],
      textures: [{ source: 0 }],
      images: [{ bufferView: 0, mimeType: 'image/png' }],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    };
    const out = await validateEmbeddedTextures(gltf as never, result.binBytes!);
    expect(out.valid).toBe(true);
    expect(out.dimensions).toEqual([{ width: 8, height: 8 }]);
  });

  it('rejeita textura com bufferView que excede o chunk BIN (oversized)', async () => {
    mockDims = { width: 8, height: 8 };
    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 4 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8192, target: 34962 }],
      accessors: [],
      meshes: [],
      materials: [],
      textures: [{ source: 0 }],
      images: [{ bufferView: 0, mimeType: 'image/png' }],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    };
    const bin = new Uint8Array(4);
    const out = await validateEmbeddedTextures(gltf as never, bin);
    expect(out.valid).toBe(false);
    expect(out.errors.some((e) => e.includes('excede') || e.includes('limites'))).toBe(true);
  });

  it('rejeita bufferView com limites inválidos (byteOffset negativo) na validação binária', () => {
    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 4 }],
      bufferViews: [{ buffer: 0, byteOffset: -1, byteLength: 4, target: 34962 }],
      accessors: [],
      meshes: [],
      materials: [],
      textures: [{ source: 0 }],
      images: [{ bufferView: 0, mimeType: 'image/png' }],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    };
    const glb = assembleGlb(jsonChunk(JSON.stringify(gltf)), binChunk(4));
    const result = validateGlb(glb);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('bufferView') || e.includes('inválido'))).toBe(true);
  });

  it('rejeita MIME de imagem não suportado', async () => {
    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: PNG_BYTES.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: PNG_BYTES.byteLength, target: 34962 }],
      accessors: [],
      meshes: [],
      materials: [],
      textures: [{ source: 0 }],
      images: [{ bufferView: 0, mimeType: 'image/svg+xml' }],
      nodes: [],
      scene: 0,
      scenes: [{ nodes: [] }],
    };
    const glb = assembleGlb(jsonChunk(JSON.stringify(gltf)), binChunk(PNG_BYTES.byteLength));
    const result = validateGlb(glb);
    expect(result.valid).toBe(true);

    const out = await validateEmbeddedTextures(gltf as never, result.binBytes!);
    expect(out.valid).toBe(false);
    expect(out.errors.length).toBeGreaterThan(0);
    expect(out.errors.some((e) => e.includes('textura') || e.includes('suportado') || e.includes('dimensões'))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
// Modos de primitiva: TRIANGLES (4), TRIANGLE_STRIP (5), TRIANGLE_FAN (6)
// ─────────────────────────────────────────────────────────────

function glbWithPrimitive(mode: number, indexed: boolean): ArrayBuffer {
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: 0 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 0, target: 34962 }],
    accessors: indexed ? [{ bufferView: 0, componentType: 5123, count: 6, type: 'SCALAR' }] : [],
    meshes: [{ primitives: [{ attributes: {}, indices: indexed ? 0 : undefined, mode }] }],
    materials: [],
    nodes: [{ mesh: 0 }],
    scene: 0,
    scenes: [{ nodes: [0] }],
  };
  return assembleGlb(jsonChunk(JSON.stringify(gltf)), binChunk(0));
}

describe('modos de primitiva', () => {
  it('aceita TRIANGLES (modo 4) não indexado', () => {
    const result = validateGlb(glbWithPrimitive(4, false));
    expect(result.valid).toBe(true);
    expect(result.metadata?.triangleCount).toBe(0);
  });

  it('aceita TRIANGLES (modo 4) indexado', () => {
    const result = validateGlb(glbWithPrimitive(4, true));
    expect(result.valid).toBe(true);
    expect(result.metadata?.triangleCount).toBe(2); // 6 índices / 3
  });

  it('aceita TRIANGLE_STRIP (modo 5) não indexado', () => {
    const result = validateGlb(glbWithPrimitive(5, false));
    expect(result.valid).toBe(true);
  });

  it('aceita TRIANGLE_STRIP (modo 5) indexado', () => {
    const result = validateGlb(glbWithPrimitive(5, true));
    expect(result.valid).toBe(true);
    expect(result.metadata?.triangleCount).toBe(4); // 6 - 2
  });

  it('aceita TRIANGLE_FAN (modo 6) não indexado', () => {
    const result = validateGlb(glbWithPrimitive(6, false));
    expect(result.valid).toBe(true);
  });

  it('aceita TRIANGLE_FAN (modo 6) indexado', () => {
    const result = validateGlb(glbWithPrimitive(6, true));
    expect(result.valid).toBe(true);
    expect(result.metadata?.triangleCount).toBe(4); // 6 - 2
  });

  it('rejeita modo de primitiva não suportado (LINES = 1)', () => {
    const result = validateGlb(glbWithPrimitive(1, false));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('primitiva'))).toBe(true);
  });
});
