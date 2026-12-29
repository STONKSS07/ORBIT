/**
 * Tipos compartilhados do laboratório 3D isolado.
 * Nenhuma dependência do ORBIT. Nenhuma rota React.
 */
export type LabStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'webgl-unavailable'
  | 'context-lost'
  | 'disposed'
  | 'error';

export type SuspensionReason = 'tab-hidden' | 'canvas-offscreen' | 'manual' | 'disposed';
export type AdaptiveLevel = 'preset' | 'reduced';

export interface LabDiagnostics {
  status: LabStatus;
  webgl2: boolean;
  canvasWidth: number;
  canvasHeight: number;
  devicePixelRatio: number;
  maxPixelRatio: number;
  effectiveFps: number;
  targetFps: number;
  suspended: boolean;
  suspensionReason: SuspensionReason | null;
  modelLoaded: boolean;
  modelUrl: string;
  frameCount: number;
  lastFrameTime: number;
  disposeCalled: boolean;
}

export interface EngineConfig {
  canvas: HTMLCanvasElement;
  targetFps?: number;
  maxPixelRatio?: number;
  powerPreference?: WebGLPowerPreference;
  antialias?: boolean;
  shadows?: boolean;
  /** Rotação horizontal automática do modelo (eixo Y). */
  autoRotate?: boolean;
  /** Suspender renderização quando o canvas sai da área visível. */
  suspendOffscreen?: boolean;
  /** Reduzir a carga de renderização quando o desempenho está abaixo do alvo. */
  adaptiveLimits?: boolean;
  /** Quando true, a cena não pinta fundo (scene.background = null) e o
   * clear color usa alpha 0, permitindo transparência WebGL real. Usado
   * apenas pelo visualizador grande do ProjectDetail. Default: false. */
  transparent?: boolean;
  /** Multiplicador da distância de câmera no enquadramento automático do
   * modelo (addModel). O padrão 1.5 preserva o comportamento existente.
   * Valores menores aproximam a câmara sem alterar o modelo. Default: 1.5. */
  cameraDistance?: number;
  /** Iluminação de estúdio PBR (RoomEnvironment + PMREMGenerator + luzes
   * key/fill/rim, tone mapping ACES Filmic). Quando true, substitui a
   * iluminação simples padrão (ambiente + luz direcional) por um setup de
   * estúdio leve. Apenas para o visualizador hero do ProjectDetail.
   * Default: false. Não ativar no 3D Asset Lab nem no preview do editor. */
  studioLighting?: boolean;
  /** Brilho individual do modelo, em percentagem (50-200). 100 = neutro.
   * Apenas para o visualizador hero do ProjectDetail. Default: 100. */
  modelBrightness?: number;
}

export interface LabDiagnostics {
  status: LabStatus;
  webgl2: boolean;
  canvasWidth: number;
  canvasHeight: number;
  devicePixelRatio: number;
  effectiveFps: number;
  targetFps: number;
  suspended: boolean;
  suspensionReason: SuspensionReason | null;
  modelLoaded: boolean;
  modelUrl: string;
  frameCount: number;
  lastFrameTime: number;
  disposeCalled: boolean;
  /** Nível atual da política de limites adaptativos. */
  adaptiveLevel: AdaptiveLevel;
  /** Medições consecutivas abaixo do alvo (nível 'preset'). */
  adaptiveConsecutiveBelow: number;
}

export interface ModelInfo {
  url: string;
  sizeBytes: number;
  loaded: boolean;
  loadError: string | null;
}

export interface LabApi {
  diagnostics: () => LabDiagnostics;
  dispose: () => void;
  suspend: (reason: SuspensionReason) => void;
  resume: () => void;
  isDisposed: () => boolean;
}
