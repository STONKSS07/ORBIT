/**
 * Project 3D miniature viewer — lazily loaded module.
 *
 * Encapsulates Engine + ModelLoader + ResourceTracker to render a single
 * GLB miniature inside a project detail. Loaded dynamically only when a
 * project with a valid modelAssetId is opened, so Three.js is never part of
 * the main application entry chunk.
 *
 * Never imports from ORBIT's main orbit database. Model binary comes from the
 * separate orbit-assets IndexedDB database.
 */
import { Engine } from './engine';
import { ModelLoader } from './model-loader';
import { ResourceTracker } from './lifecycle';
import { validateGlb, validateEmbeddedTextures, GLB_LIMITS } from './glb-validator';
import { getBinary } from './asset-storage';
import { resolveQualityPreset, type GraphicsQuality } from './settings';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';
import type { EngineConfig } from './types';

interface GltfJsonInput {
  images?: Array<{ uri?: string; bufferView?: number; mimeType?: string }>;
  textures?: Array<{ source?: number }>;
}

export interface ViewerOptions {
  canvas: HTMLCanvasElement;
  onStatus?: (status: 'idle' | 'loading' | 'ready' | 'webgl-unavailable' | 'error' | 'disposed') => void;
  /** Se false, não cria contexto WebGL nem carrega modelo. */
  enabled?: boolean;
  /** Rotação automática do modelo. */
  autoRotate?: boolean;
  /** Qualidade gráfica ('auto' | 'economy' | 'balanced'). */
  quality?: GraphicsQuality;
  /** Suspender quando o canvas está fora da área visível. */
  suspendOffscreen?: boolean;
  /** Limites adaptativos de renderização. */
  adaptiveLimits?: boolean;
  /** Se o movimento reduzido está ativo (preferência do utilizador ou SO). */
  reducedMotion?: boolean;
  /** Fundo WebGL transparente (scene.background = null, clear alpha 0).
   * Apenas para o visualizador grande do ProjectDetail. Default: false. */
  transparent?: boolean;
  /** Multiplicador da distância de câmara no enquadramento automático.
   * Padrão 1.5 (comportamento existente). Valores menores aproximam a câmara. */
  cameraDistance?: number;
  /** Iluminação de estúdio PBR (apenas para o visualizador hero do ProjectDetail).
   * Default: false. Não ativar no 3D Asset Lab nem no preview do editor. */
  studioLighting?: boolean;
  /** Brilho individual do modelo (50-200). Default: 100. */
  modelBrightness?: number;
}

export interface ViewerApi {
  loadModel(assetId: string): Promise<void>;
  loadFromBuffer(buffer: ArrayBuffer): Promise<void>;
  suspend(): void;
  resume(): void;
  setReducedMotion(reduce: boolean): void;
  /** Define o brilho individual do modelo (50-200) sem recarregar o GLB. */
  setModelBrightness(brightness: number): void;
  /** Aplica configurações gráficas em tempo de execução sem recarregar o modelo. */
  applyGraphicsSettings(settings: Partial<{
    enabled: boolean;
    autoRotate: boolean;
    quality: GraphicsQuality;
    suspendOffscreen: boolean;
    adaptiveLimits: boolean;
  }>): void;
  dispose(): void;
  isDisposed(): boolean;
  isReady(): boolean;
  isEnabled(): boolean;
}

export class Project3DViewer implements ViewerApi {
  private canvas: HTMLCanvasElement;
  private onStatus?: ViewerOptions['onStatus'];
  private reducedMotion: boolean;

  private enabled = true;
  private autoRotate = true;
  private quality: GraphicsQuality = 'auto';
  private suspendOffscreen = true;
  private adaptiveLimits = true;
  private transparent = false;
  private cameraDistance = 1.5;
  private studioLighting = false;
  private modelBrightness = 100;

  private engine: Engine | null = null;
  private loader: ModelLoader | null = null;
  private tracker: ResourceTracker | null = null;

  private disposed = false;
  private ready = false;
  private currentAssetId: string | null = null;

  constructor({
    canvas,
    onStatus,
    enabled = true,
    autoRotate = true,
    quality = 'auto',
    suspendOffscreen = true,
    adaptiveLimits = true,
    reducedMotion = false,
    transparent = false,
    cameraDistance = 1.5,
    studioLighting = false,
    modelBrightness = 100,
  }: ViewerOptions) {
    this.canvas = canvas;
    this.onStatus = onStatus;
    this.enabled = enabled;
    this.autoRotate = autoRotate;
    this.quality = quality;
    this.suspendOffscreen = suspendOffscreen;
    this.adaptiveLimits = adaptiveLimits;
    this.reducedMotion = reducedMotion;
    this.transparent = transparent;
    this.cameraDistance = cameraDistance;
    this.studioLighting = studioLighting;
    this.modelBrightness = modelBrightness;
  }

  /** Se os recursos 3D estão habilitados para este viewer. */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** Se a rotação efetiva está ativa (desativada quando movimento reduzido). */
  private get effectiveAutoRotate(): boolean {
    return this.autoRotate && !this.reducedMotion;
  }

  private setStatus(s: 'idle' | 'loading' | 'ready' | 'webgl-unavailable' | 'error' | 'disposed'): void {
    this.ready = s === 'ready';
    this.onStatus?.(s);
  }

  /** Load a model asset from the orbit-assets database and render it.
   * Ativos já guardados foram validados na importação: seguem o caminho
   * rápido (sem repetir validateGlb() nem validateEmbeddedTextures()).
   */
  async loadModel(assetId: string): Promise<void> {
    if (this.disposed) return;
    if (!this.enabled) {
      this.setStatus('error');
      return;
    }
    if (this.currentAssetId === assetId && this.ready) return;

    this.currentAssetId = assetId;
    try {
      const buffer = await getBinary(assetId);
      if (!buffer) {
        this.setStatus('error');
        return;
      }
      await this.loadValidated(buffer);
      this.currentAssetId = assetId;
    } catch {
      this.setStatus('error');
    }
  }

  /** Carrega um buffer já validado (caminho rápido para assets guardados).
   * Salta validateGlb() e validateEmbeddedTextures(): vai direto à
   * descodificação GLTF e à validação de cena (limites de segurança).
   */
  async loadValidated(buffer: ArrayBuffer): Promise<void> {
    if (this.disposed) return;
    if (!this.enabled) {
      this.setStatus('error');
      return;
    }

    this.setStatus('loading');

    try {
      this.ensureEngine();
      if (this.disposed || !this.engine || this.engine.isDisposed()) {
        this.setStatus('webgl-unavailable');
        return;
      }

      this.tracker?.dispose();
      this.tracker = new ResourceTracker();
      this.loader = new ModelLoader('');
      let gltf: GLTF | null = null;
      try {
        gltf = await this.loader.parseGLTF(buffer, '');
        this.validateScene(gltf);
      } catch (err) {
        // Dispose decoded resources on validation failure so nothing leaks.
        if (gltf) this.disposeGltfResources(gltf);
        throw err;
      }

      const scene = gltf!.scene;
      scene.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) {
          const mesh = object as THREE.Mesh;
          if (mesh.geometry) this.tracker!.trackGeometry(mesh.geometry);
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            this.tracker!.trackMaterial(mat);
            for (const value of Object.values(mat)) {
              if (value && typeof value === 'object' && 'isTexture' in value) {
                this.tracker!.trackTexture(value as THREE.Texture);
              }
            }
          }
        }
      });

      this.engine.addModel(scene);
      if (this.reducedMotion) {
        // Static model: Engine.addModel already rendered one frame. Do not start
        // a continuous animation loop.
      } else {
        this.engine.start();
      }

      this.setStatus('ready');
    } catch {
      this.setStatus('error');
    }
  }

  /** Load a model from an in-memory ArrayBuffer (candidate preview, no DB). */
  async loadFromBuffer(buffer: ArrayBuffer): Promise<void> {
    if (this.disposed) return;
    if (!this.enabled) {
      this.setStatus('error');
      return;
    }

    this.setStatus('loading');

    try {
      const validation = validateGlb(buffer);
      if (!validation.valid || !validation.binBytes) {
        this.setStatus('error');
        return;
      }

      const gltfJson = this.extractGltfJson(buffer);
      const textureCheck = await validateEmbeddedTextures(gltfJson, validation.binBytes);
      if (!textureCheck.valid) {
        this.setStatus('error');
        return;
      }

      this.ensureEngine();
      if (this.disposed || !this.engine || this.engine.isDisposed()) {
        this.setStatus('webgl-unavailable');
        return;
      }

      this.tracker?.dispose();
      this.tracker = new ResourceTracker();
      this.loader = new ModelLoader('');
      let gltf: GLTF | null = null;
      try {
        gltf = await this.loader.parseGLTF(buffer, '');
        this.validateScene(gltf);
      } catch (err) {
        // Dispose decoded resources on validation failure so nothing leaks.
        if (gltf) this.disposeGltfResources(gltf);
        throw err;
      }

      const scene = gltf!.scene;
      scene.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) {
          const mesh = object as THREE.Mesh;
          if (mesh.geometry) this.tracker!.trackGeometry(mesh.geometry);
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            this.tracker!.trackMaterial(mat);
            for (const value of Object.values(mat)) {
              if (value && typeof value === 'object' && 'isTexture' in value) {
                this.tracker!.trackTexture(value as THREE.Texture);
              }
            }
          }
        }
      });

      this.engine.addModel(scene);
      if (this.reducedMotion) {
        // Static model: Engine.addModel already rendered one frame. Do not start
        // a continuous animation loop.
      } else {
        this.engine.start();
      }

      this.setStatus('ready');
    } catch {
      this.setStatus('error');
    }
  }

  /** Extract glTF JSON from GLB buffer for texture validation. */
  private extractGltfJson(buffer: ArrayBuffer): GltfJsonInput {
    const bytes = new Uint8Array(buffer);
    const header = new DataView(buffer);
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const chunkLength = header.getUint32(offset, true);
      const chunkType = header.getUint32(offset + 4, true);
      if (chunkType === 0x4e4f534a) {
        // "JSON"
        return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset + 8, chunkLength)));
      }
      offset += 8 + Math.ceil(chunkLength / 4) * 4;
    }
    return {};
  }

  private engineConfig(): EngineConfig {
    const preset = resolveQualityPreset(this.quality);
    return {
      canvas: this.canvas,
      targetFps: preset.targetFps,
      maxPixelRatio: preset.maxPixelRatio,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: this.effectiveAutoRotate,
      suspendOffscreen: this.suspendOffscreen,
      adaptiveLimits: this.adaptiveLimits,
      transparent: this.transparent,
      cameraDistance: this.cameraDistance,
      studioLighting: this.studioLighting,
      modelBrightness: this.modelBrightness,
    };
  }

  private ensureEngine(): void {
    if (this.engine) return;
    this.engine = new Engine(this.engineConfig());
    this.engine.init();
  }

  private validateScene(gltf: GLTF): void {
    if (gltf.animations && gltf.animations.length > 0) {
      throw new Error('Animations not supported');
    }

    const scene = gltf.scene;
    let nodeCount = 0;
    let meshCount = 0;
    let vertexCount = 0;
    let triangleCount = 0;
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const textureDimensions: Array<{ width: number; height: number }> = [];

    scene.traverse((object) => {
      nodeCount++;

      if ((object as THREE.Mesh).isMesh) {
        const mesh = object as THREE.Mesh;
        if (mesh.type === 'SkinnedMesh') throw new Error('SkinnedMesh not supported');

        meshCount++;

        const geometry = mesh.geometry;
        if (geometry) {
          // Actual vertex count from the POSITION attribute.
          const position = geometry.attributes.position;
          if (position) vertexCount += position.count;

          // Actual triangle count from indices or position count.
          let triCount = 0;
          if (geometry.index) {
            triCount = geometry.index.count / 3;
          } else if (position) {
            triCount = position.count / 3;
          }
          triangleCount += triCount;

          // Morph targets / morph attributes are not supported.
          const morphAttributes = geometry.morphAttributes as { [key: string]: unknown } | undefined;
          if (
            morphAttributes &&
            Object.keys(morphAttributes).some((key) => Array.isArray(morphAttributes[key]) && (morphAttributes[key] as unknown[]).length > 0)
          ) {
            throw new Error('Morph targets not supported');
          }
        }

        // Unique materials and textures (sets avoid double-counting shared ones).
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (mat) materials.add(mat);
          for (const value of Object.values(mat)) {
            if (value && typeof value === 'object' && 'isTexture' in value) {
              textures.add(value as THREE.Texture);
            }
          }
        }
      }
    });

    // Centralised real-scene limits (not GLB JSON metadata).
    if (nodeCount > GLB_LIMITS.MAX_NODES) {
      throw new Error(`Too many nodes: ${nodeCount} (maximum ${GLB_LIMITS.MAX_NODES})`);
    }
    if (meshCount > GLB_LIMITS.MAX_MESHES) {
      throw new Error(`Too many meshes: ${meshCount} (maximum ${GLB_LIMITS.MAX_MESHES})`);
    }
    if (vertexCount > GLB_LIMITS.MAX_VERTICES) {
      throw new Error(`Too many vertices: ${vertexCount} (maximum ${GLB_LIMITS.MAX_VERTICES})`);
    }
    if (triangleCount > GLB_LIMITS.MAX_TRIANGLES) {
      throw new Error(`Too many triangles: ${triangleCount} (maximum ${GLB_LIMITS.MAX_TRIANGLES})`);
    }
    if (materials.size > GLB_LIMITS.MAX_MATERIALS) {
      throw new Error(`Too many materials: ${materials.size} (maximum ${GLB_LIMITS.MAX_MATERIALS})`);
    }
    if (textures.size > GLB_LIMITS.MAX_TEXTURES) {
      throw new Error(`Too many textures: ${textures.size} (maximum ${GLB_LIMITS.MAX_TEXTURES})`);
    }

    // Actual decoded texture dimensions and estimated memory.
    for (const texture of textures) {
      const image = texture.image;
      if (image && typeof (image as { width?: number; height?: number }).width === 'number') {
        const dims = {
          width: (image as { width: number; height: number }).width,
          height: (image as { width: number; height: number }).height,
        };
        textureDimensions.push(dims);
        if (
          dims.width > GLB_LIMITS.MAX_TEXTURE_DIMENSION ||
          dims.height > GLB_LIMITS.MAX_TEXTURE_DIMENSION
        ) {
          throw new Error(`Texture exceeds ${GLB_LIMITS.MAX_TEXTURE_DIMENSION}x${GLB_LIMITS.MAX_TEXTURE_DIMENSION}: ${dims.width}x${dims.height}`);
        }
      }
    }

    let estimatedMemory = 0;
    for (const d of textureDimensions) {
      estimatedMemory += d.width * d.height * 4;
    }
    if (estimatedMemory > GLB_LIMITS.MAX_ESTIMATED_TEXTURE_MEMORY_BYTES) {
      throw new Error(`Estimated decoded texture memory exceeds 16 MiB (${Math.round(estimatedMemory / 1024 / 1024)} MiB)`);
    }
  }

  /** Dispose decoded GLTF resources (geometries, materials, textures) on failure. */
  private disposeGltfResources(gltf: GLTF): void {
    gltf.scene.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat) continue;
          for (const value of Object.values(mat)) {
            if (value && typeof value === 'object' && 'isTexture' in value) {
              (value as THREE.Texture).dispose();
            }
          }
          mat.dispose();
        }
      }
    });
  }

  suspend(): void {
    this.engine?.suspend('manual');
  }

  resume(): void {
    this.engine?.resume('manual');
  }

  setReducedMotion(reduce: boolean): void {
    this.reducedMotion = reduce;
    if (!this.ready || !this.engine) return;
    // Atualizar a rotação efetiva sem tocar nas suspensões manuais/tab/offscreen.
    this.engine.reconfigure({
      autoRotate: this.effectiveAutoRotate,
    });
  }

  /** Aplica configurações gráficas em tempo de execução sem recarregar o modelo. */
  applyGraphicsSettings(settings: Partial<{
    enabled: boolean;
    autoRotate: boolean;
    quality: GraphicsQuality;
    suspendOffscreen: boolean;
    adaptiveLimits: boolean;
  }>): void {
    if (settings.enabled !== undefined) this.enabled = settings.enabled;
    if (settings.autoRotate !== undefined) this.autoRotate = settings.autoRotate;
    if (settings.quality !== undefined) this.quality = settings.quality;
    if (settings.suspendOffscreen !== undefined) this.suspendOffscreen = settings.suspendOffscreen;
    if (settings.adaptiveLimits !== undefined) this.adaptiveLimits = settings.adaptiveLimits;

    if (this.engine) {
      const preset = resolveQualityPreset(this.quality);
      this.engine.reconfigure({
        targetFps: preset.targetFps,
        maxPixelRatio: preset.maxPixelRatio,
        autoRotate: this.effectiveAutoRotate,
        suspendOffscreen: this.suspendOffscreen,
        adaptiveLimits: this.adaptiveLimits,
      });
    }

    // Se desativado, libertar recursos do viewer.
    if (!this.enabled) {
      this.engine?.dispose();
      this.engine = null;
      this.ready = false;
      this.setStatus('disposed');
    }
  }

  setModelBrightness(brightness: number): void {
    this.modelBrightness = Math.min(200, Math.max(50, brightness));
    if (this.engine) {
      this.engine.setModelBrightness(brightness);
    }
  }

  isReady(): boolean {
    return this.ready && !!this.engine && !this.engine.isDisposed();
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.engine?.dispose();
    this.engine = null;
    this.tracker?.dispose();
    this.tracker = null;
    this.loader = null;
    this.currentAssetId = null;
    this.setStatus('disposed');
  }
}
