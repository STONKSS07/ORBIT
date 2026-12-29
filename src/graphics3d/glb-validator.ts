/**
 * Validador dedicado de arquivos GLB (glTF Binary), isolado da aplicação ORBIT.
 *
 * Valida a estrutura binária do GLB ANTES de invocar o GLTFLoader.
 * Nunca confia em metadados fornecidos pelo arquivo.
 *
 * Todos os limites são centralizados e documentados abaixo.
 */

// ── Limites rígidos (initial hard limits) ─────────────────────────────
export const GLB_LIMITS = {
  MAX_FILE_SIZE_BYTES: 10 * 1024 * 1024, // 10 MiB
  MAX_TRIANGLES: 100_000,
  MAX_VERTICES: 200_000,
  MAX_NODES: 256,
  MAX_MESHES: 64,
  MAX_MATERIALS: 32,
  MAX_TEXTURES: 8,
  MAX_TEXTURE_DIMENSION: 1024,
  MAX_ESTIMATED_TEXTURE_MEMORY_BYTES: 16 * 1024 * 1024, // 16 MiB
} as const;

// ── Constantes do formato GLB ─────────────────────────────────────────
const GLB_MAGIC = 'glTF';
const GLB_HEADER_LENGTH = 12; // magic(4) + version(4) + length(4)
const GLB_VERSION = 2;
const CHUNK_TYPE_JSON = 0x4e4f534a; // "JSON"
const CHUNK_TYPE_BIN = 0x004e4942; // "\0BIN"

// Modos de primitiva glTF suportados nesta fase:
// 4 = TRIANGLES, 5 = TRIANGLE_STRIP, 6 = TRIANGLE_FAN
export const SUPPORTED_PRIMITIVE_MODES = new Set([4, 5, 6]);

// Modos de primitiva explicitamente rejeitados (documentação de restrição).
export const REJECTED_PRIMITIVE_MODES = new Set([0, 1, 2, 3]); // POINTS, LINES, LINE_LOOP, LINE_STRIP

export interface GlbValidationResult {
  valid: boolean;
  errors: string[];
  metadata?: GlbMetadata;
  /** Bytes do chunk BIN (quando presente), para validação de texturas via bufferView. */
  binBytes: Uint8Array | null;
}

export interface GlbMetadata {
  fileSize: number;
  sha256?: string;
  assetVersion: string;
  nodeCount: number;
  meshCount: number;
  materialCount: number;
  textureCount: number;
  vertexCount: number;
  triangleCount: number;
  textureDimensions: Array<{ width: number; height: number }>;
  hasAnimations: boolean;
  hasSkins: boolean;
  hasMorphTargets: boolean;
}

/** Estrutura esperada do JSON de um glTF 2.0 (tipagem para evitar `any`). */
interface GltfAccessor {
  bufferView?: number;
  componentType?: number;
  count?: number;
  type?: string;
  min?: number[];
  max?: number[];
}

interface GltfPrimitive {
  attributes?: Record<string, number>;
  indices?: number;
  mode?: number;
  material?: number;
  targets?: unknown[];
}

interface GltfMesh {
  name?: string;
  primitives?: GltfPrimitive[];
}

interface GltfBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
  target?: number;
}

interface GltfImage {
  uri?: string;
  mimeType?: string;
  bufferView?: number;
}

interface GltfJson {
  asset?: { version?: string; generator?: string; minVersion?: string };
  buffers?: Array<{ uri?: string; byteLength?: number }>;
  bufferViews?: GltfBufferView[];
  accessors?: GltfAccessor[];
  meshes?: GltfMesh[];
  materials?: unknown[];
  textures?: Array<{ source?: number; name?: string }>;
  images?: GltfImage[];
  nodes?: unknown[];
  scenes?: Array<{ name?: string; nodes?: number[] }>;
  scene?: number;
  animations?: unknown[];
  skins?: unknown[];
  extensionsRequired?: string[];
  extensionsUsed?: string[];
}

/** Erro tipificado do validador. */
export class GlbValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlbValidationError';
  }
}

/**
 * Valida um ArrayBuffer ou Uint8Array contendo um GLB.
 * Não faz requisições de rede. Não acessa recursos externos.
 */
export function validateGlb(buffer: ArrayBuffer | Uint8Array): GlbValidationResult {
  const errors: string[] = [];
  const ab = buffer instanceof Uint8Array ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer;
  const bytes = new Uint8Array(ab);

  // 1. Tamanho do arquivo
  if (bytes.length > GLB_LIMITS.MAX_FILE_SIZE_BYTES) {
    errors.push(
      `Arquivo excede o tamanho máximo de ${GLB_LIMITS.MAX_FILE_SIZE_BYTES / (1024 * 1024)} MiB`,
    );
    return { valid: false, errors, binBytes: null };
  }

  // 2. Cabeçalho mínimo
  if (bytes.length < GLB_HEADER_LENGTH) {
    errors.push('Arquivo muito pequeno para conter cabeçalho GLB');
    return { valid: false, errors, binBytes: null };
  }

  // 3. Magic header "glTF"
  const magic = new TextDecoder('ascii').decode(bytes.slice(0, 4));
  if (magic !== GLB_MAGIC) {
    errors.push(`Magic header inválido: "${magic}" (esperado "${GLB_MAGIC}")`);
    return { valid: false, errors, binBytes: null };
  }

  // 4. Versão exatamente 2
  const headerView = new DataView(ab);
  const version = headerView.getUint32(4, true);
  if (version !== GLB_VERSION) {
    errors.push(`Versão GLB inválida: ${version} (esperado ${GLB_VERSION})`);
    return { valid: false, errors, binBytes: null };
  }

  // 5. Comprimento declarado bate com o tamanho real
  const declaredLength = headerView.getUint32(8, true);
  if (declaredLength !== bytes.length) {
    errors.push(
      `Comprimento declarado (${declaredLength}) difere do tamanho real (${bytes.length})`,
    );
    return { valid: false, errors, binBytes: null };
  }

  // 6. Percorrer chunks: JSON primeiro, depois BIN; limites válidos
  let offset = GLB_HEADER_LENGTH;
  let jsonChunkFound = false;
  let jsonContent = '';
  let binChunkFound = false;
  let binBytes: Uint8Array | null = null;
  let chunkIndex = 0;

  while (offset < bytes.length) {
    const remaining = bytes.length - offset;
    if (remaining < 8) {
      errors.push('Chunk truncado: cabeçalho do chunk incompleto');
      return { valid: false, errors, binBytes: null };
    }

    const chunkLength = new DataView(ab, offset, 4).getUint32(0, true);
    const chunkType = new DataView(ab, offset + 4, 4).getUint32(0, true);

    // Alinhamento: comprimento do chunk deve ser múltiplo de 4
    if (chunkLength % 4 !== 0) {
      errors.push(`Chunk ${chunkIndex}: comprimento não alinhado em 4 bytes (${chunkLength})`);
      return { valid: false, errors, binBytes: null };
    }

    const chunkDataStart = offset + 8;
    const chunkDataEnd = chunkDataStart + chunkLength;

    // Limites do chunk dentro do arquivo
    if (chunkDataEnd > bytes.length) {
      errors.push(`Chunk ${chunkIndex}: excede os limites do arquivo`);
      return { valid: false, errors, binBytes: null };
    }

    if (chunkType === CHUNK_TYPE_JSON) {
      if (jsonChunkFound) {
        errors.push('Vários chunks JSON encontrados');
        return { valid: false, errors, binBytes: null };
      }
      if (!jsonChunkFound && binChunkFound) {
        errors.push('Chunk JSON deve vir antes do chunk BIN');
        return { valid: false, errors, binBytes: null };
      }
      jsonChunkFound = true;
      const decoder = new TextDecoder('utf-8');
      try {
        const raw = decoder.decode(
          new Uint8Array(buffer, chunkDataStart, chunkLength),
        );
        // Remove bytes de preenchimento (nulos) do chunk JSON
        // eslint-disable-next-line no-control-regex
        jsonContent = raw.replace(/\u0000/g, '').trimEnd();
      } catch {
        errors.push('Chunk JSON não é UTF-8 válido');
        return { valid: false, errors, binBytes: null };
      }
    } else if (chunkType === CHUNK_TYPE_BIN) {
      if (binChunkFound) {
        errors.push('Vários chunks BIN encontrados');
        return { valid: false, errors, binBytes: null };
      }
      binChunkFound = true;
      binBytes = new Uint8Array(buffer, chunkDataStart, chunkLength);
    }
    // Tipos de chunk desconhecidos são ignorados (especificação GLB)

    offset = chunkDataEnd;
    chunkIndex++;
  }

  if (!jsonChunkFound) {
    errors.push('Chunk JSON não encontrado');
    return { valid: false, errors, binBytes: null };
  }

  // 7. JSON válido
  let gltf: GltfJson;
  try {
    gltf = JSON.parse(jsonContent);
  } catch {
    errors.push('JSON do chunk inválido');
    return { valid: false, errors, binBytes: null };
  }

  // 8. glTF asset version 2.0
  if (!gltf.asset || gltf.asset.version !== '2.0') {
    errors.push(`Versão do glTF inválida: ${gltf.asset?.version ?? 'ausente'}`);
    return { valid: false, errors, binBytes: null };
  }

  // 9. Recursos externos proibidos (buffers e imagens com URI externa)
  const externalUris: string[] = [];
  if (gltf.buffers) {
    for (const buffer of gltf.buffers) {
      if (buffer.uri && !isDataUri(buffer.uri)) {
        externalUris.push(buffer.uri);
      }
    }
  }
  if (gltf.images) {
    for (const image of gltf.images) {
      if (image.uri && !isDataUri(image.uri)) {
        externalUris.push(image.uri);
      }
    }
  }
  if (externalUris.length > 0) {
    errors.push(
      `Recursos externos proibidos: ${externalUris.join(', ')}`,
    );
    return { valid: false, errors, binBytes: null };
  }

  // 10. Extensões requeridas não suportadas
  const required = gltf.extensionsRequired || [];
  const supportedExtensions = new Set([
    'KHR_materials_unlit',
    'KHR_texture_transform',
    'KHR_mesh_quantization',
  ]);
  for (const ext of required) {
    if (!supportedExtensions.has(ext)) {
      errors.push(`Extensão requerida não suportada: ${ext}`);
      return { valid: false, errors, binBytes: null };
    }
  }

  // 11. Animações, skins e morph targets proibidos nesta fase
  if (gltf.animations && gltf.animations.length > 0) {
    errors.push('Modelos animados não são suportados nesta fase');
    return { valid: false, errors, binBytes: null };
  }
  if (gltf.skins && gltf.skins.length > 0) {
    errors.push('Modelos com skinning não são suportados nesta fase');
    return { valid: false, errors, binBytes: null };
  }

  // 12. Contagem de nós, malhas, materiais e texturas
  const nodeCount = gltf.nodes ? gltf.nodes.length : 0;
  const meshCount = gltf.meshes ? gltf.meshes.length : 0;
  const materialCount = gltf.materials ? gltf.materials.length : 0;
  const textureCount = gltf.textures ? gltf.textures.length : 0;

  if (nodeCount > GLB_LIMITS.MAX_NODES) {
    errors.push(`Muitos nós: ${nodeCount} (máximo ${GLB_LIMITS.MAX_NODES})`);
    return { valid: false, errors, binBytes: null };
  }
  if (meshCount > GLB_LIMITS.MAX_MESHES) {
    errors.push(`Muitas malhas: ${meshCount} (máximo ${GLB_LIMITS.MAX_MESHES})`);
    return { valid: false, errors, binBytes: null };
  }
  if (materialCount > GLB_LIMITS.MAX_MATERIALS) {
    errors.push(`Muitos materiais: ${materialCount} (máximo ${GLB_LIMITS.MAX_MATERIALS})`);
    return { valid: false, errors, binBytes: null };
  }
  if (textureCount > GLB_LIMITS.MAX_TEXTURES) {
    errors.push(`Muitas texturas: ${textureCount} (máximo ${GLB_LIMITS.MAX_TEXTURES})`);
    return { valid: false, errors, binBytes: null };
  }

  // 13. Validar referências de buffer e bufferView
  const buffers = gltf.buffers || [];
  const bufferViews = gltf.bufferViews || [];
  const accessors = gltf.accessors || [];

  for (const bv of bufferViews) {
    if (typeof bv.buffer !== 'number' || bv.buffer >= buffers.length) {
      errors.push(`BufferView referencia buffer inválido: ${bv.buffer}`);
      return { valid: false, errors, binBytes: null };
    }
    if (typeof bv.byteLength !== 'number' || bv.byteLength < 0) {
      errors.push(`BufferView com byteLength inválido`);
      return { valid: false, errors, binBytes: null };
    }
    const offset = typeof bv.byteOffset === 'number' ? bv.byteOffset : 0;
    if (offset < 0) {
      errors.push(`BufferView com byteOffset inválido`);
      return { valid: false, errors, binBytes: null };
    }
  }

  // 14. Validar acessores
  for (const accessor of accessors) {
    if (accessor.bufferView === undefined) continue;
    if (typeof accessor.bufferView !== 'number' || accessor.bufferView >= bufferViews.length) {
      errors.push(`Acessor referencia bufferView inválido`);
      return { valid: false, errors, binBytes: null };
    }
    if (typeof accessor.count !== 'number' || accessor.count < 0) {
      errors.push(`Acessor com count inválido`);
      return { valid: false, errors, binBytes: null };
    }
  }

  // 15. Malhas e primitivas — modos 4, 5 e 6 suportados
  let totalVertices = 0;
  let totalTriangles = 0;

  for (const mesh of gltf.meshes || []) {
    if (!Array.isArray(mesh.primitives)) {
      errors.push('Malha sem primitivas válidas');
      return { valid: false, errors, binBytes: null };
    }
    for (const primitive of mesh.primitives) {
      const mode = primitive.mode ?? 4;

      // Modos explícitos rejeitados
      if (REJECTED_PRIMITIVE_MODES.has(mode)) {
        errors.push(`Modo de primitiva não suportado: ${mode}`);
        return { valid: false, errors, binBytes: null };
      }
      if (!SUPPORTED_PRIMITIVE_MODES.has(mode)) {
        errors.push(`Modo de primitiva não suportado: ${mode}`);
        return { valid: false, errors, binBytes: null };
      }

      // Contar vértices a partir do accessor de POSITION (não soma todos os atributos)
      const attrs = primitive.attributes || {};
      const positionIndex = attrs.POSITION;
      if (typeof positionIndex === 'number' && positionIndex < accessors.length) {
        totalVertices += accessors[positionIndex]?.count ?? 0;
      }

      // Marcar accessor de índices
      const indices = primitive.indices;
      const hasIndices = typeof indices === 'number';
      let indexCount = 0;
      if (hasIndices) {
        if (indices < 0 || indices >= accessors.length) {
          errors.push(`Primitivo referencia accessor de índices inválido`);
          return { valid: false, errors, binBytes: null };
        }
        indexCount = accessors[indices]?.count ?? 0;
      }

      const vertexCount = totalVerticesLocal(primitive, accessors);
      let triCount = 0;
      if (mode === 4) {
        // TRIANGLES
        triCount = hasIndices ? Math.floor(indexCount / 3) : Math.floor(vertexCount / 3);
      } else if (mode === 5) {
        // TRIANGLE_STRIP
        triCount = hasIndices ? Math.max(0, indexCount - 2) : Math.max(0, vertexCount - 2);
      } else if (mode === 6) {
        // TRIANGLE_FAN
        triCount = hasIndices ? Math.max(0, indexCount - 2) : Math.max(0, vertexCount - 2);
      }
      totalTriangles += triCount;

      // Morph targets
      if (primitive.targets && primitive.targets.length > 0) {
        errors.push('Morph targets não são suportados nesta fase');
        return { valid: false, errors, binBytes: null };
      }

      // Referência de material
      if (primitive.material !== undefined) {
        if (typeof primitive.material !== 'number' || primitive.material >= (gltf.materials?.length ?? 0)) {
          errors.push('Primitivo referencia material inválido');
          return { valid: false, errors, binBytes: null };
        }
      }
    }
  }

  if (totalVertices > GLB_LIMITS.MAX_VERTICES) {
    errors.push(
      `Muitos vértices: ${totalVertices} (máximo ${GLB_LIMITS.MAX_VERTICES})`,
    );
    return { valid: false, errors, binBytes: null };
  }
  if (totalTriangles > GLB_LIMITS.MAX_TRIANGLES) {
    errors.push(
      `Muitos triângulos: ${totalTriangles} (máximo ${GLB_LIMITS.MAX_TRIANGLES})`,
    );
    return { valid: false, errors, binBytes: null };
  }

  const metadata: GlbMetadata = {
    fileSize: bytes.length,
    assetVersion: gltf.asset.version,
    nodeCount,
    meshCount,
    materialCount,
    textureCount,
    vertexCount: totalVertices,
    triangleCount: totalTriangles,
    textureDimensions: [],
    hasAnimations: false,
    hasSkins: false,
    hasMorphTargets: false,
  };

  return { valid: true, errors: [], metadata, binBytes };
}

/** Conta vértices de uma primitiva não indexada a partir do accessor de POSITION. */
function totalVerticesLocal(primitive: GltfPrimitive, accessors: GltfAccessor[] | undefined): number {
  if (!accessors) return 0;
  const attrs = primitive.attributes || {};
  const positionIndex = attrs.POSITION;
  if (typeof positionIndex === 'number' && positionIndex < accessors.length) {
    return accessors[positionIndex]?.count ?? 0;
  }
  return 0;
}

/** Verifica se a URI é um data: URI (incorporado). */
function isDataUri(uri: string): boolean {
  return uri.startsWith('data:');
}

/**
 * Valida as dimensões das texturas incorporadas decodificando a imagem.
 * Suporta imagens via data: URI e via bufferView (chunk BIN).
 * Chamado após a validação binária (segunda verificação de sanidade).
 */
export async function validateEmbeddedTextures(
  gltf: GltfJson,
  binBytes: Uint8Array | null,
): Promise<{ valid: boolean; errors: string[]; dimensions: Array<{ width: number; height: number }> }> {
  const errors: string[] = [];
  const dimensions: Array<{ width: number; height: number }> = [];

  const images = gltf.images || [];
  const textures = gltf.textures || [];

  for (let i = 0; i < textures.length; i++) {
    const texture = textures[i];
    const sourceIndex = texture.source;
    if (sourceIndex === undefined) continue;
    const image = images[sourceIndex];
    if (!image) continue;

    let mime = (image.mimeType || '').toLowerCase();
    let imageBytes: Uint8Array | null = null;

    // Imagem via data: URI
    if (image.uri && isDataUri(image.uri)) {
      const parsed = parseDataUri(image.uri);
      if (!parsed) {
        errors.push(`Textura ${i}: data URI inválida`);
        return { valid: false, errors, dimensions };
      }
      mime = (parsed.mime || '').toLowerCase();
      imageBytes = parsed.data;
    } else if (typeof image.bufferView === 'number') {
      // Imagem incorporada através de bufferView (chunk BIN)
      const bvIndex = image.bufferView;
      const bufferViews = gltf.bufferViews || [];
      if (bvIndex < 0 || bvIndex >= bufferViews.length) {
        errors.push(`Textura ${i}: bufferView inválido ${bvIndex}`);
        return { valid: false, errors, dimensions };
      }
      const bv = bufferViews[bvIndex];
      if (typeof bv.buffer !== 'number' || bv.buffer !== 0) {
        errors.push(`Textura ${i}: bufferView referencia buffer inexistente`);
        return { valid: false, errors, dimensions };
      }
      if (!binBytes) {
        errors.push(`Textura ${i}: chunk BIN ausente para bufferView ${bvIndex}`);
        return { valid: false, errors, dimensions };
      }
      const offset = typeof bv.byteOffset === 'number' ? bv.byteOffset : 0;
      const length = typeof bv.byteLength === 'number' ? bv.byteLength : 0;
      if (offset < 0 || length < 0) {
        errors.push(`Textura ${i}: limites de bufferView inválidos`);
        return { valid: false, errors, dimensions };
      }
      if (offset + length > binBytes.length) {
        errors.push(`Textura ${i}: bufferView excede limites do chunk BIN`);
        return { valid: false, errors, dimensions };
      }
      imageBytes = binBytes.slice(offset, offset + length);
      if (!mime && image.mimeType) mime = image.mimeType.toLowerCase();
    } else {
      errors.push(`Textura ${i}: imagem sem fonte (uri ou bufferView)`);
      return { valid: false, errors, dimensions };
    }

    if (!imageBytes || imageBytes.length === 0) {
      errors.push(`Textura ${i}: dados da imagem vazios`);
      return { valid: false, errors, dimensions };
    }

    try {
      const dims = await decodeImageDimensions(imageBytes, mime);
      dimensions.push(dims);
      if (dims.width > GLB_LIMITS.MAX_TEXTURE_DIMENSION || dims.height > GLB_LIMITS.MAX_TEXTURE_DIMENSION) {
        errors.push(
          `Textura ${i} excede dimensão máxima ${GLB_LIMITS.MAX_TEXTURE_DIMENSION}x${GLB_LIMITS.MAX_TEXTURE_DIMENSION}: ${dims.width}x${dims.height}`,
        );
        return { valid: false, errors, dimensions };
      }
    } catch {
      errors.push(`Não foi possível validar dimensões da textura ${i}`);
      return { valid: false, errors, dimensions };
    }
  }

  // Memória estimada decodificada (RGBA8)
  let estimatedMemory = 0;
  for (const d of dimensions) {
    estimatedMemory += d.width * d.height * 4;
  }
  if (estimatedMemory > GLB_LIMITS.MAX_ESTIMATED_TEXTURE_MEMORY_BYTES) {
    errors.push(
      `Memória estimada de texturas excede 16 MiB (${Math.round(estimatedMemory / 1024 / 1024)} MiB)`,
    );
    return { valid: false, errors, dimensions };
  }

  return { valid: true, errors: [], dimensions };
}

/** Analisa um data: URI e retorna mime + bytes. */
function parseDataUri(dataUri: string): { mime: string; data: Uint8Array } | null {
  const match = /^data:([^;]*);base64,(.+)$/.exec(dataUri);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const base64 = match[2];
  try {
    const binary = atob(base64);
    const array = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      array[i] = binary.charCodeAt(i);
    }
    return { mime, data: array };
  } catch {
    return null;
  }
}

/**
 * Decodifica as dimensões de uma imagem a partir de bytes.
 * Suporta formatos seguros (PNG, JPEG, WebP, GIF, BMP, ICO).
 * Rejeita formatos cujas dimensões não possam ser validadas de forma fiável.
 */
async function decodeImageDimensions(bytes: Uint8Array, mime: string): Promise<{ width: number; height: number }> {
  const subtype = mime.split('/').pop()?.toLowerCase() ?? '';
  const safeSubtypes = new Set(['png', 'jpeg', 'jpg', 'webp', 'gif', 'bmp', 'x-icon']);
  if (!safeSubtypes.has(subtype)) {
    throw new Error(`Formato de imagem não suportado para validação: ${subtype}`);
  }

  const blob = new Blob([bytes], { type: mime });
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  bitmap.close();
  if (!width || !height) {
    throw new Error('Imagem com dimensões inválidas');
  }
  return { width, height };
}
