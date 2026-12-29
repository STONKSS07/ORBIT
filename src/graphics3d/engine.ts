/**
 * Motor de renderização WebGL com Three.js.
 * Configuração otimizada para hardware modesto:
 *  - Máximo de 24 FPS efetivos
 *  - Pixel ratio máximo 1.25
 *  - powerPreference: low-power
 *  - Sem antialiasing, sombras, pós-processamento ou HDRI
 *  - Rotação baseada no tempo decorrido (não em frames)
 *
 * O motor reage às configurações gráficas globais (qualidade, rotação,
 * suspensão e limites adaptativos) sem recriar o contexto WebGL:
 * use `reconfigure()` para aplicar alterações em tempo de execução.
 *
 * Suspensões são rastreadas por razão independente (Set). Uma razão nunca
 * remove outra ainda ativa. O loop só retoma quando não há razões ativas.
 *
 * Limites absolutos (invioláveis):
 *  - targetFps: nunca acima de 24
 *  - maxPixelRatio: nunca acima de 1.25
 *
 * A política adaptativa pode reduzir os limites efetivos abaixo do preset
 * base do utilizador, mas nunca excede esse preset nem os máximos absolutos.
 * O preset base é preservado enquanto a adaptação estiver ativa.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { EngineConfig, LabDiagnostics, SuspensionReason } from './types';
import { evaluateAdaptiveLimits, type AdaptiveState } from './settings';

const MAX_TARGET_FPS = 24;
const MAX_PIXEL_RATIO = 1.25;
const DEFAULT_TARGET_FPS = 24;
const DEFAULT_MAX_PIXEL_RATIO = 1.25;
const ROTATION_PERIOD_SECONDS = 30; // uma volta completa em ~30s
const ROTATION_SPEED = (2 * Math.PI) / ROTATION_PERIOD_SECONDS; // rad/s

function clampFps(value: number): number {
  return Math.min(Math.max(value, 1), MAX_TARGET_FPS);
}

function clampPixelRatio(value: number): number {
  return Math.min(Math.max(value, 0.1), MAX_PIXEL_RATIO);
}

export class Engine {
  private config: Required<EngineConfig>;
  /** Limites base escolhidos pelo utilizador (preset de qualidade). */
  private baseTargetFps: number;
  private baseMaxPixelRatio: number;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private model: THREE.Object3D | null = null;

  /** Recursos de iluminação de estúdio PBR (apenas studioLighting). Criados
   * uma única vez, diferidamente, após o primeiro render. */
  private environmentTexture: THREE.Texture | null = null;
  private studioLights: THREE.Light[] = [];

  /** Brilho individual do modelo, em percentagem (50-200). 100 = neutro. */
  private modelBrightness = 100;
  private baseAmbientIntensity = 0.10;
  private baseKeyIntensity = 1.10;
  private baseFillIntensity = 0.08;
  private baseEnvIntensity = 0.20;
  private baseEnvMapIntensity = 0.30;

  /** Referências às luzes criadas em init(), para atualizar intensidade sem duplicar. */
  private ambientLightRef: THREE.AmbientLight | null = null;
  private keyLightRef: THREE.DirectionalLight | null = null;
  private fillLightRef: THREE.DirectionalLight | null = null;

  /** Controlo do ciclo de vida da preparação PBR diferida. */
  private pbrPrepared = false;
  private pbrScheduled = false;
  private pbrIdleHandle: ReturnType<typeof requestIdleCallback> | null = null;
  private pbrTimerHandle: ReturnType<typeof setTimeout> | null = null;

  private animationFrameId: number | null = null;
  private lastFrameTime: number = 0;
  private frameCount: number = 0;
  private fpsElapsed: number = 0;
  private effectiveFps: number = 0;

  /** Razões de suspensão atualmente ativas. Independentes entre si. */
  private suspensionReasons = new Set<SuspensionReason>();
  private disposed: boolean = false;

  private intersectionObserver: IntersectionObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private visibilityChangeHandler: () => void = () => {};
  private contextLostHandler: (event: Event) => void = () => {};
  private contextRestoredHandler: () => void = () => {};

  /** Último segundo avaliado para limites adaptativos (evita reavaliar a cada frame). */
  private adaptiveLastSecond: number = 0;
  private adaptiveState: AdaptiveState = { level: 'preset', consecutiveBelow: 0, secondsSinceChange: 0 };

  constructor(config: EngineConfig) {
    const targetFps = clampFps(config.targetFps ?? DEFAULT_TARGET_FPS);
    const maxPixelRatio = clampPixelRatio(config.maxPixelRatio ?? DEFAULT_MAX_PIXEL_RATIO);

    this.baseTargetFps = targetFps;
    this.baseMaxPixelRatio = maxPixelRatio;

    this.config = {
      targetFps: targetFps,
      maxPixelRatio: maxPixelRatio,
      powerPreference: config.powerPreference ?? 'low-power',
      antialias: config.antialias ?? false,
      shadows: config.shadows ?? false,
      autoRotate: config.autoRotate ?? true,
      suspendOffscreen: config.suspendOffscreen ?? true,
      adaptiveLimits: config.adaptiveLimits ?? true,
      transparent: config.transparent ?? false,
      cameraDistance: config.cameraDistance ?? 1.5,
      studioLighting: config.studioLighting ?? false,
      modelBrightness: Math.min(200, Math.max(50, config.modelBrightness ?? 100)),
      canvas: config.canvas,
    };

    // Initialize internal brightness from config, validated and clamped.
    this.modelBrightness = this.config.modelBrightness;
  }

  /** Se há alguma suspensão ativa. */
  private get isAnySuspended(): boolean {
    return this.suspensionReasons.size > 0;
  }

  /**
   * Aplica alterações de configuração ao motor já inicializado sem recriar
   * o contexto WebGL nem recarregar o modelo.
   */
  reconfigure(patch: Partial<Pick<Required<EngineConfig>, 'targetFps' | 'maxPixelRatio' | 'autoRotate' | 'suspendOffscreen' | 'adaptiveLimits'>>): void {
    const previous = { ...this.config };
    if (patch.targetFps != null) {
      this.config.targetFps = clampFps(patch.targetFps);
      this.baseTargetFps = this.config.targetFps; // atualizar preset base quando qualidade muda
    }
    if (patch.maxPixelRatio != null) {
      this.config.maxPixelRatio = clampPixelRatio(patch.maxPixelRatio);
      this.baseMaxPixelRatio = this.config.maxPixelRatio;
    }
    if (patch.autoRotate != null) this.config.autoRotate = patch.autoRotate;
    if (patch.suspendOffscreen != null) this.config.suspendOffscreen = patch.suspendOffscreen;
    if (patch.adaptiveLimits != null) {
      this.config.adaptiveLimits = patch.adaptiveLimits;
      // Ao desligar a adaptação, restaurar imediatamente o preset base.
      if (!this.config.adaptiveLimits) {
        this.config.targetFps = this.baseTargetFps;
        this.config.maxPixelRatio = this.baseMaxPixelRatio;
        this.adaptiveState = { level: 'preset', consecutiveBelow: 0, secondsSinceChange: 0 };
      }
    }

    if (this.renderer) {
      this.renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, this.config.maxPixelRatio));
    }

    // Quando a adaptação é desativada, restaurar os limites do preset base.
    if (previous.adaptiveLimits && !this.config.adaptiveLimits) {
      this.adaptiveState = { level: 'preset', consecutiveBelow: 0, secondsSinceChange: 0 };
    }

    // Rotação: ligar inicia o loop; desligar cancela o loop e renderiza um frame estático.
    if (previous.autoRotate && !this.config.autoRotate) {
      this.stopLoop();
      this.renderOnce();
    } else if (!previous.autoRotate && this.config.autoRotate) {
      this.startLoop();
    }

    // Se suspendOffscreen foi desativado, remover apenas essa razão de suspensão.
    if (previous.suspendOffscreen && !this.config.suspendOffscreen) {
      this.suspensionReasons.delete('canvas-offscreen');
      this.maybeResumeLoop();
    }
  }

  /**
   * Retorna os limites base (preset do utilizador), sem redução adaptativa.
   */
  getBaseLimits(): { targetFps: number; maxPixelRatio: number } {
    return { targetFps: this.baseTargetFps, maxPixelRatio: this.baseMaxPixelRatio };
  }

  /**
   * Retorna os limites efetivos atualmente aplicados (pode estar reduzido pela adaptação).
   */
  getEffectiveLimits(): { targetFps: number; maxPixelRatio: number } {
    return { targetFps: this.config.targetFps, maxPixelRatio: this.config.maxPixelRatio };
  }

  /** Test support: define os FPS efetivos para avaliação adaptativa. */
  setEffectiveFpsForTest(fps: number): void {
    this.effectiveFps = fps;
    this.adaptiveLastSecond = 0;
  }

  /** Test support: força uma avaliação dos limites adaptativos. */
  forceAdaptiveEvaluationForTest(): void {
    this.evaluateAdaptive();
  }

  /** Test support: retorna o estado adaptativo atual. */
  getAdaptiveStateForTest(): AdaptiveState {
    return { ...this.adaptiveState };
  }

  /**
   * Retorna o loop apenas se não houver razões de suspensão ativas.
   */
  private maybeResumeLoop(): void {
    if (!this.isAnySuspended) {
      this.lastFrameTime = performance.now();
      this.startLoopIfRotating();
    }
  }

  /**
   * Inicia o loop de animação se a rotação automática estiver ativa.
   * Caso contrário, renderiza um único frame estático.
   */
  private startLoopIfRotating(): void {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;
    if (this.animationFrameId !== null) return; // já a correr

    if (this.config.autoRotate) {
      this.startLoop();
    } else {
      this.renderOnce();
    }
  }

  /**
   * Inicializa o renderer WebGL, cena, câmera e iluminação.
   */
  init(): void {
    if (this.disposed) return;

    const { canvas } = this.config;

    // Verificar suporte WebGL2
    const contextAttributes = {
      alpha: true,
      antialias: this.config.antialias,
      powerPreference: this.config.powerPreference,
      failIfMajorPerformanceCaveat: false,
    };

    const glContext =
      canvas.getContext('webgl2', contextAttributes) ||
      canvas.getContext('webgl', contextAttributes);

    if (!glContext) {
      this.disposed = true;
      return;
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: glContext as WebGLRenderingContext,
      antialias: this.config.antialias,
      powerPreference: this.config.powerPreference,
    });

    this.renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, this.config.maxPixelRatio));
    // Dimensões iniciais a partir do contentor estável (pai do canvas). Usar
    // updateStyle=false para não sobrepor as CSS do canvas (width/height: 100%
    // que preenchem o contentor) e evitar iniciar um ciclo de ResizeObserver.
    const container = canvas.parentElement ?? canvas;
    this.renderer.setSize(container.clientWidth || canvas.clientWidth, container.clientHeight || canvas.clientHeight, false);
    this.renderer.shadowMap.enabled = this.config.shadows;

    // Cena
    this.scene = new THREE.Scene();
    if (this.config.transparent) {
      // Fundo transparente WebGL real: sem cor de cena, clear color com alpha 0.
      // A página mostra através do canvas (o CSS do canvas deve ser transparente).
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    } else {
      this.scene.background = new THREE.Color(0x0b0d10); // fundo discreto escuro
    }

    // Câmera
    const aspect = canvas.clientWidth / canvas.clientHeight || 1;
    this.camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 100);
    this.camera.position.set(0, 2, 6);
    this.camera.lookAt(0, 0, 0);

    // Iluminação básica imediata (sempre). A iluminação PBR de estúdio é
    // preparada diferidamente apenas quando studioLighting=true, após o
    // primeiro render do modelo (ver addModel / preparePbrLighting).
    this.baseAmbientIntensity = 0.10;
    this.baseKeyIntensity = 1.10;
    this.baseFillIntensity = 0.08;
    this.baseEnvIntensity = 0.20;
    this.baseEnvMapIntensity = 0.30;

    const ambientLight = new THREE.AmbientLight(0xffffff, this.baseAmbientIntensity);
    this.scene.add(ambientLight);
    this.ambientLightRef = ambientLight;

    const dirLight = new THREE.DirectionalLight(0xfff0e0, this.baseKeyIntensity);
    dirLight.position.set(-4, 7, 5);
    this.scene.add(dirLight);
    this.keyLightRef = dirLight;

    // Luz de preenchimento opcional, apenas para studioLighting.
    if (this.config.studioLighting) {
      const fillLight = new THREE.DirectionalLight(0xd0e8ff, this.baseFillIntensity);
      fillLight.position.set(5, 3, 2);
      this.scene.add(fillLight);
      this.fillLightRef = fillLight;
      this.studioLights.push(fillLight);
    }

    // Aplicar o brilho do modelo às luzes iniciais (valor do config, já validado).
    const initialBrightness = this.modelBrightness / 100;
    if (this.ambientLightRef) {
      this.ambientLightRef.intensity = this.baseAmbientIntensity * initialBrightness;
    }
    if (this.keyLightRef) {
      this.keyLightRef.intensity = this.baseKeyIntensity * initialBrightness;
    }
    if (this.fillLightRef) {
      this.fillLightRef.intensity = this.baseFillIntensity * initialBrightness;
    }
    if (this.scene) {
      this.scene.environmentIntensity = this.baseEnvIntensity * initialBrightness;
    }

    // Observers
    this.setupIntersectionObserver(canvas);
    this.setupResizeObserver(canvas);
    this.setupVisibilityHandler();
    this.setupContextHandlers(canvas);

    this.disposed = false;

    // Iniciar renderização de acordo com a rotação automática.
    this.startLoopIfRotating();
  }

  /**
   * Prepara a iluminação PBR de estúdio diferidamente, após o primeiro render
   * do modelo. Executada com prioridade baixa (requestIdleCallback, sem
   * timeout forçado) para não bloquear a apresentação inicial. Apenas quando
   * studioLighting=true, o modelo estiver carregado e o visualizador activo.
   *
   * Reutiliza as luzes básicas já criadas em init() (AmbientLight + 
   * DirectionalLight) para evitar duplicação. Adiciona, no máximo, um pequeno
   * reforço de preenchimento. Não adiciona luz de contorno.
   */
  private preparePbrLighting(): void {
    if (!this.config.studioLighting || this.pbrScheduled || this.pbrPrepared) return;
    if (this.disposed || !this.scene || !this.renderer || !this.model) return;
    // Só preparar quando o canvas estiver visível e a página activa.
    if (this.isAnySuspended || typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    const scene = this.scene;
    const renderer = this.renderer;
    const model = this.model;

    // Detetar se há materiais PBR que beneficiem de environment mapping.
    let hasPbrMaterial = false;
    model.traverse((object) => {
      if (hasPbrMaterial) return;
      if ((object as THREE.Mesh).isMesh) {
        const mesh = object as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
            hasPbrMaterial = true;
            break;
          }
        }
      }
    });
    if (!hasPbrMaterial) {
      this.pbrPrepared = true;
      return;
    }

    const schedule = () => {
      if (this.disposed || this.pbrPrepared) return;
      this.pbrScheduled = true;
      // Se o visualizador foi ocultado ou suspenso, não executar.
      if (this.isAnySuspended || typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const run = async () => {
        try {
          if (this.disposed || this.pbrPrepared) return;
          if (this.isAnySuspended || typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

          const brightness = this.modelBrightness / 100;

          // Tone mapping e espaço de cores para PBR (valores ligeiros).
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.toneMappingExposure = 0.90;
          renderer.outputColorSpace = THREE.SRGBColorSpace;

          // Intensidade do ambiente refletor (suave, ajustada pelo brilho).
          scene.environmentIntensity = this.baseEnvIntensity * brightness;

          // Ambiente procedural gerado uma única vez (sem HDRI remoto).
          const pmremGenerator = new THREE.PMREMGenerator(renderer);
          const envMap = pmremGenerator.fromScene(new RoomEnvironment()).texture;
          pmremGenerator.dispose();
          this.environmentTexture = envMap;
          scene.environment = envMap;

          // Aplicar o brilho do modelo a luzes e materiais (usa valores base,
          // não sobrescreve a escolha do utilizador).
          this.applyModelBrightness();

          // Associar o environment aos materiais PBR (envMap, não intensidade).
          if (scene.environment && model) {
            model.traverse((object) => {
              if (this.disposed || this.pbrPrepared) return;
              if ((object as THREE.Mesh).isMesh) {
                const mesh = object as THREE.Mesh;
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const mat of mats) {
                  if (this.disposed || this.pbrPrepared) return;
                  if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
                    mat.envMap = scene.environment;
                  }
                }
              }
            });
          }

          this.pbrPrepared = true;
          // Re-renderizar com a iluminação PBR aplicada.
          this.renderOnce();
        } catch {
          // Se a preparação PBR falhar, manter a iluminação básica e o modelo
          // visíveis. Não lançar erro para não bloquear a aplicação.
        }
      };

      // requestIdleCallback sem timeout forçado. Fallback com atraso curto,
      // verificando novamente se o visualizador continua activo.
      if (typeof requestIdleCallback !== 'undefined') {
        this.pbrIdleHandle = requestIdleCallback(run);
      } else {
        this.pbrTimerHandle = setTimeout(run, 100);
      }
    };

    // Agendar na próxima vez que o loop estiver livre, sem bloquear o primeiro
    // render. Usar requestAnimationFrame para garantir que o primeiro frame
    // já foi apresentado.
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(schedule);
    } else {
      schedule();
    }
  }

  /** Cancela qualquer preparação PBR pendente (idle callback ou timer). */
  private cancelPbrPreparation(): void {
    this.pbrScheduled = false;
    if (this.pbrIdleHandle !== null) {
      cancelIdleCallback(this.pbrIdleHandle);
      this.pbrIdleHandle = null;
    }
    if (this.pbrTimerHandle !== null) {
      clearTimeout(this.pbrTimerHandle);
      this.pbrTimerHandle = null;
    }
  }

  /**
   * Define o brilho individual do modelo (50-200). Aplica o multiplicador
   * às intensidades das luzes e ao envMap sem recarregar o GLB nem recriar
   * o contexto WebGL.
   */
  public setModelBrightness(brightness: number): void {
    this.modelBrightness = Math.min(200, Math.max(50, brightness));
    this.applyModelBrightness();
    this.renderOnce();
  }

  private applyModelBrightness(): void {
    const b = this.modelBrightness / 100;

    // Aplicar às luzes (valores base originais, nunca acumulativos).
    if (this.ambientLightRef) {
      this.ambientLightRef.intensity = this.baseAmbientIntensity * b;
    }
    if (this.keyLightRef) {
      this.keyLightRef.intensity = this.baseKeyIntensity * b;
    }
    if (this.fillLightRef) {
      this.fillLightRef.intensity = this.baseFillIntensity * b;
    }
    if (this.scene) {
      this.scene.environmentIntensity = this.baseEnvIntensity * b;
    }
    if (this.model) {
      this.model.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) {
          const mesh = object as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
              mat.envMapIntensity = this.baseEnvMapIntensity * b;
            }
          }
        }
      });
    }
  }

  /**
   * Adiciona o modelo à cena e enquadra a câmera automaticamente.
   */
  addModel(model: THREE.Object3D): void {
    const scene = this.scene;
    const camera = this.camera;
    const renderer = this.renderer;
    if (!scene || !camera || !renderer) return;
    if (this.model) {
      scene.remove(this.model);
    }

    this.model = model;
    scene.add(model);

    // Aplicar o brilho do modelo antes do primeiro render, quer tenha
    // studioLighting ou não (envMapIntensity só tem efeito com environment,
    // mas as luzes já ficam ajustadas).
    this.applyModelBrightness();

    // Primeiro render com iluminação básica (modelo visível imediatamente).
    // A iluminação PBR de estúdio é preparada diferidamente, sem bloquear a
    // apresentação inicial (ver preparePbrLighting).
    if (this.config.studioLighting) {
      this.preparePbrLighting();
    }

    // Enquadramento automático: caixa delimitadora do modelo
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    // Distância da câmera para ver o modelo inteiro
    const fovRad = ((camera.fov * Math.PI) / 180);
    const distance =
      (maxDim / (2 * Math.tan(fovRad / 2))) * (this.config.cameraDistance ?? 1.5);

    camera.position.set(center.x, center.y + maxDim * 0.4, center.z + distance);
    camera.lookAt(center);
    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();

    this.renderOnce();
    this.startLoopIfRotating();
  }

  /**
   * Renderiza um único frame (modelo estático, sem loop de animação).
   */
  public renderOnce(): void {
    const renderer = this.renderer;
    const scene = this.scene;
    const camera = this.camera;
    if (!renderer || !scene || !camera) return;
    renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, this.config.maxPixelRatio));
    renderer.render(scene, camera);
  }

  /**
   * Inicia o loop de animação (rotação horizontal no eixo Y).
   * Lê o targetFps dinamicamente da config a cada frame para que
   * `reconfigure()` tenha efeito imediato sem recriar o loop.
   */
  private startLoop(): void {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;
    if (this.animationFrameId !== null) return;

    const animate = (time: number): void => {
      if (this.disposed) return;

      // Se suspenso, não renderizar nem avançar tempo, mas manter o raf agendado.
      if (this.isAnySuspended || document.visibilityState === 'hidden') {
        this.animationFrameId = requestAnimationFrame(animate);
        return;
      }

      // Ler o intervalo dinamicamente da config (reconfigure pode ter mudado).
      const intervalMs = 1000 / this.config.targetFps;

      // Limite de FPS: renderizar apenas quando o intervalo decorrer
      const delta = time - this.lastFrameTime;
      if (delta >= intervalMs) {
        this.lastFrameTime = time - (delta % intervalMs);

        const renderer = this.renderer;
        const scene = this.scene;
        const camera = this.camera;
        const model = this.model;
        if (!renderer || !scene || !camera) return;

        // Rotação baseada no tempo decorrido (não em frames)
        if (model && this.config.autoRotate) {
          model.rotation.y += (ROTATION_SPEED * delta) / 1000;
        }

        renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, this.config.maxPixelRatio));
        renderer.render(scene, camera);

        // Contador de FPS efetivos e avaliação dos limites adaptativos (1x por segundo)
        this.frameCount++;
        this.fpsElapsed += delta;
        if (this.fpsElapsed >= 1000) {
          this.effectiveFps = this.frameCount;
          this.frameCount = 0;
          this.fpsElapsed = 0;
          this.evaluateAdaptive();
        }
      }

      this.animationFrameId = requestAnimationFrame(animate);
    };

    this.lastFrameTime = performance.now();
    this.animationFrameId = requestAnimationFrame(animate);
  }

  /** Para o loop de animação sem dispose dos recursos WebGL. */
  public stopLoop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  /** Inicia a animação pública (respeita autoRotate e movimento reduzido). */
  start(): void {
    this.startLoopIfRotating();
  }

  /**
   * Avalia os limites adaptativos uma vez por segundo. Pode reduzir o alvo
   * de FPS e o pixel ratio quando o desempenho sustentado está insuficiente.
   * A comparação é sempre contra o preset base do utilizador.
   */
  private evaluateAdaptive(): void {
    const now = Date.now();
    if (now - this.adaptiveLastSecond < 1000) return;
    this.adaptiveLastSecond = now;

    const output = evaluateAdaptiveLimits({
      enabled: this.config.adaptiveLimits,
      effectiveFps: this.effectiveFps > 0 ? this.effectiveFps : null,
      targetFps: this.baseTargetFps, // comparar contra o preset base do utilizador
      maxPixelRatio: this.baseMaxPixelRatio,
      state: this.adaptiveState,
      intervalSeconds: 1,
    });

    this.adaptiveState = output.state;
    if (output.changed) {
      this.config.targetFps = output.targetFps;
      this.config.maxPixelRatio = output.maxPixelRatio;

      if (this.renderer) {
        this.renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, this.config.maxPixelRatio));
      }
    }
  }

  /**
   * Adiciona uma razão de suspensão. O loop pára enquanto houver razões ativas.
   */
  suspend(reason: SuspensionReason): void {
    if (this.disposed) return;
    this.suspensionReasons.add(reason);
    if (this.suspensionReasons.size === 1) {
      // Primeira suspensão: parar o loop.
      this.stopLoop();
    }
  }

  /**
   * Remove uma razão de suspensão. O loop só retoma quando não houver razões ativas.
   */
  resume(reason: SuspensionReason = 'manual'): void {
    this.suspensionReasons.delete(reason);
    if (!this.isAnySuspended) {
      this.lastFrameTime = performance.now();
      this.startLoopIfRotating();
    }
  }

  /**
   * Verifica se o loop está suspenso por qualquer razão.
   */
  isSuspended(): boolean {
    return this.isAnySuspended;
  }

  /**
   * Retorna a razão de suspensão mais recente (para diagnóstico/retrocompatibilidade).
   */
  getSuspensionReason(): SuspensionReason | null {
    return this.suspensionReasons.size > 0
      ? (Array.from(this.suspensionReasons)[0] as SuspensionReason)
      : null;
  }

  /**
   * Retorna todas as razões de suspensão ativas.
   */
  getSuspensionReasons(): ReadonlySet<SuspensionReason> {
    return new Set(this.suspensionReasons);
  }

  /**
   * Retorna o renderer.
   */
  getRenderer(): THREE.WebGLRenderer | null {
    return this.renderer;
  }

  /**
   * Retorna a cena.
   */
  getScene(): THREE.Scene | null {
    return this.scene;
  }

  /**
   * Retorna a câmera.
   */
  getCamera(): THREE.PerspectiveCamera | null {
    return this.camera;
  }

  /**
   * Retorna o modelo carregado.
   */
  getModel(): THREE.Object3D | null {
    return this.model;
  }

  /**
   * Diagnósticos expostos para teste.
   */
  getDiagnostics(): LabDiagnostics {
    const glContext = this.renderer?.getContext() as WebGL2RenderingContext | WebGLRenderingContext | undefined;
    return {
      status: this.disposed
        ? 'disposed'
        : !this.renderer
          ? 'webgl-unavailable'
          : 'ready',
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && glContext instanceof WebGL2RenderingContext,
      canvasWidth: this.config.canvas.clientWidth,
      canvasHeight: this.config.canvas.clientHeight,
      devicePixelRatio: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, this.config.maxPixelRatio),
      maxPixelRatio: this.config.maxPixelRatio,
      effectiveFps: this.effectiveFps,
      targetFps: this.config.targetFps,
      suspended: this.isAnySuspended,
      suspensionReason: this.getSuspensionReason(),
      modelLoaded: !!this.model,
      modelUrl: '',
      frameCount: this.frameCount,
      lastFrameTime: this.lastFrameTime,
      disposeCalled: this.disposed,
      adaptiveLevel: this.adaptiveState.level,
      adaptiveConsecutiveBelow: this.adaptiveState.consecutiveBelow,
    };
  }

  /**
   * Verifica se foi disposto.
   */
  isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Dispose completo: para loop, observers, listeners, liberta recursos GPU.
   * Não remove o canvas do DOM (o React é dono do elemento).
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    // Cancelar qualquer preparação PBR pendente para evitar aplicação após
    // a eliminação do visualizador.
    this.cancelPbrPreparation();

    this.stopLoop();
    this.suspensionReasons.clear();
    this.suspensionReasons.add('disposed');

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
      this.intersectionObserver = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
    }

    const canvas = this.config.canvas;
    if (this.renderer) {
      canvas.removeEventListener('webglcontextlost', this.contextLostHandler);
      canvas.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
      this.renderer.setAnimationLoop(null);
      this.renderer.dispose();
      this.renderer = null;
    }

    // Libertar recursos de estúdio PBR (luzes de estúdio e textura de ambiente)
    // ANTES de anular a cena, para evitar referências a recursos destruídos.
    const scene = this.scene;
    if (scene && this.studioLights.length > 0) {
      for (const light of this.studioLights) {
        scene.remove(light);
        light.dispose();
      }
      this.studioLights = [];
    }
    if (this.environmentTexture) {
      this.environmentTexture.dispose();
      this.environmentTexture = null;
    }

    this.scene = null;
    this.camera = null;
    this.model = null;

    // Não remover o canvas do DOM aqui: o React é dono do elemento.
    // Apenas limpar o conteúdo interno para evitar reutilização de contexto libertado.
    this.config.canvas.innerHTML = '';
  }

  // ── Métodos privados de configuração ──
  private setupIntersectionObserver(canvas: HTMLCanvasElement): void {
    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            // Sair da área fora do ecrã: remover apenas essa razão.
            this.resume('canvas-offscreen');
          } else if (this.config.suspendOffscreen) {
            this.suspend('canvas-offscreen');
          }
        }
      },
      { threshold: 0 }
    );
    this.intersectionObserver.observe(canvas);
  }

  private setupResizeObserver(canvas: HTMLCanvasElement): void {
    /**
     * Observa o contentor estável (pai do canvas), não o próprio canvas.
     * O canvas preenche o contentor via CSS (width: 100%; height: 100%),
     * pelo que alterar o tamanho do renderer não deve reescrever as CSS do
     * canvas. Reescrever as CSS do canvas com `box-sizing: border-box` e uma
     * borda reduz o contentRect a cada evento (border-box: contentBox =
     * borderBox − borda − padding), criando um ciclo de ResizeObserver que
     * encolhe o canvas até quase zero.
     *
     * Usar `renderer.setSize(width, height, false)` evita que o renderer
     * toque nas CSS do canvas, rompendo o ciclo.
     */
    const target = canvas.parentElement ?? canvas;
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        const width = cr.width;
        const height = cr.height;

        if (!this.renderer || !this.camera) continue;

        // Ignorar dimensões zero, não finitas ou inválidas.
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;

        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height || 1;
        this.camera.updateProjectionMatrix();

        // Garantir que um frame seja renderizado após a alteração quando não
        // houver suspensão ativa (cobre o caso autoRotate=false/modelo estático).
        if (!this.isAnySuspended) {
          this.renderOnce();
        }
      }
    });
    this.resizeObserver.observe(target);
  }

  private setupVisibilityHandler(): void {
    this.visibilityChangeHandler = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.suspend('tab-hidden');
      } else {
        this.resume('tab-hidden');
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.visibilityChangeHandler);
    }
  }

  private setupContextHandlers(canvas: HTMLCanvasElement): void {
    this.contextLostHandler = (event: Event) => {
      event.preventDefault();
      this.suspend('canvas-offscreen');
    };

    this.contextRestoredHandler = () => {
      this.resume('canvas-offscreen');
    };

    canvas.addEventListener('webglcontextlost', this.contextLostHandler);
    canvas.addEventListener('webglcontextrestored', this.contextRestoredHandler);
  }
}
