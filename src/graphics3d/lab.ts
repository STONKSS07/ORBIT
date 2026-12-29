/**
 * Orquestrador principal do laboratório 3D isolado.
 * Liga engine, carregador de modelo e ciclo de vida.
 * Exibe uma API global de diagnóstico (apenas desenvolvimento).
 */
import * as THREE from 'three';
import { Engine } from './engine';
import { ModelLoader } from './model-loader';
import { ResourceTracker } from './lifecycle';
import type { SuspensionReason } from './types';

const MODEL_URL = '/dev-only-assets/3d/orbit-test-car.glb';
const TARGET_FPS = 24;
const MAX_PIXEL_RATIO = 1.25;

export class ThreeLab {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private engine: Engine | null = null;
  private loader: ModelLoader | null = null;
  private tracker: ResourceTracker | null = null;

  private statusBox: HTMLDivElement | null = null;

  private disposed: boolean = false;

  constructor(containerId: string) {
    const container = document.getElementById(containerId);
    if (!container) {
      throw new Error(`Container "${containerId}" não encontrado no DOM`);
    }
    this.container = container;

    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '260px';
    this.canvas.style.height = '190px';
    this.canvas.style.display = 'block';
    this.canvas.style.background = '#0b0d10';
    this.container.appendChild(this.canvas);

    this.buildDiagnosticsUI();
  }

  /**
   * Inicializa o motor, carrega o modelo GLB e inicia a animação.
   */
  async init(): Promise<void> {
    if (this.disposed) return;

    this.setStatus('loading');

    // Verificar WebGL
    const gl =
      this.canvas.getContext('webgl2') || this.canvas.getContext('webgl');
    if (!gl) {
      this.setStatus('webgl-unavailable');
      return;
    }

    this.engine = new Engine({
      canvas: this.canvas,
      targetFps: TARGET_FPS,
      maxPixelRatio: MAX_PIXEL_RATIO,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      adaptiveLimits: false,
    });
    this.engine.init();

    if (this.engine.isDisposed()) {
      this.setStatus('webgl-unavailable');
      return;
    }

    this.tracker = new ResourceTracker();
    this.loader = new ModelLoader(MODEL_URL);

    try {
      const scene = await this.loader.load();

      // Rastrear geometrias, materiais e texturas do modelo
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
      this.engine.start();
      this.setStatus('ready');
      this.updateDiagnostics();
    } catch (err) {
      console.error('[ThreeLab] Falha ao carregar modelo:', err);
      this.setStatus('error');
    }
  }

  /**
   * Suspende o laboratório.
   */
  suspend(reason: SuspensionReason): void {
    this.engine?.suspend(reason);
    this.updateDiagnostics();
  }

  /**
   * Retoma o laboratório, removendo apenas a razão de suspensão especificada.
   */
  resume(reason: SuspensionReason = 'manual'): void {
    this.engine?.resume(reason);
    this.updateDiagnostics();
  }

  /**
   * Dispose completo.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.engine?.dispose();
    this.engine = null;

    if (this.tracker) {
      this.tracker.dispose();
      this.tracker = null;
    }

    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    this.container.innerHTML = '';

    this.disposed = true;
    this.updateDiagnostics();

    // Expor diagnóstico final globalmente
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__threeLabDisposed = true;
  }

  /**
   * Retorna se foi disposto.
   */
  isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Diagnósticos atuais.
   */
  getDiagnostics() {
    if (!this.engine) {
      return {
        status: this.disposed ? 'disposed' : 'idle',
        webgl2: false,
        canvasWidth: this.canvas.clientWidth,
        canvasHeight: this.canvas.clientHeight,
        devicePixelRatio: Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO),
        effectiveFps: 0,
        targetFps: TARGET_FPS,
        suspended: false,
        suspensionReason: null as string | null,
        modelLoaded: false,
        modelUrl: MODEL_URL,
        frameCount: 0,
        lastFrameTime: 0,
        disposeCalled: this.disposed,
      };
    }
    const diag = this.engine.getDiagnostics();
    diag.modelUrl = MODEL_URL;
    return diag;
  }

  // ── UI de diagnóstico ──
  private buildDiagnosticsUI(): void {
    const panel = document.createElement('div');
    panel.style.position = 'absolute';
    panel.style.top = '12px';
    panel.style.left = '12px';
    panel.style.zIndex = '10';
    panel.style.display = 'flex';
    panel.style.flexDirection = 'column';
    panel.style.gap = '6px';
    panel.style.pointerEvents = 'none';

    const statusBox = document.createElement('div');
    statusBox.style.background = 'rgba(10, 12, 18, 0.85)';
    statusBox.style.border = '1px solid rgba(79, 159, 255, 0.35)';
    statusBox.style.color = '#e8ecf3';
    statusBox.style.padding = '10px 12px';
    statusBox.style.borderRadius = '6px';
    statusBox.style.fontSize = '12px';
    statusBox.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
    statusBox.style.backdropFilter = 'blur(6px)';
    statusBox.style.pointerEvents = 'auto';

    this.statusBox = statusBox;
    panel.appendChild(statusBox);

    const buttons = document.createElement('div');
    buttons.style.display = 'flex';
    buttons.style.gap = '6px';
    buttons.style.flexWrap = 'wrap';
    buttons.style.pointerEvents = 'auto';

    const suspendBtn = document.createElement('button');
    suspendBtn.textContent = 'Suspender';
    suspendBtn.style.background = '#d97706';
    suspendBtn.style.border = 'none';
    suspendBtn.style.color = '#fff';
    suspendBtn.style.padding = '6px 10px';
    suspendBtn.style.borderRadius = '4px';
    suspendBtn.style.fontSize = '11px';
    suspendBtn.style.cursor = 'pointer';
    suspendBtn.style.fontWeight = '600';
    suspendBtn.onclick = () => this.suspend('manual');
    buttons.appendChild(suspendBtn);

    const resumeBtn = document.createElement('button');
    resumeBtn.textContent = 'Retomar';
    resumeBtn.style.background = '#22c55e';
    resumeBtn.style.border = 'none';
    resumeBtn.style.color = '#fff';
    resumeBtn.style.padding = '6px 10px';
    resumeBtn.style.borderRadius = '4px';
    resumeBtn.style.fontSize = '11px';
    resumeBtn.style.cursor = 'pointer';
    resumeBtn.style.fontWeight = '600';
    resumeBtn.onclick = () => this.resume();
    buttons.appendChild(resumeBtn);

    const disposeBtn = document.createElement('button');
    disposeBtn.textContent = 'Encerrar';
    disposeBtn.style.background = '#ef4444';
    disposeBtn.style.border = 'none';
    disposeBtn.style.color = '#fff';
    disposeBtn.style.padding = '6px 10px';
    disposeBtn.style.borderRadius = '4px';
    disposeBtn.style.fontSize = '11px';
    disposeBtn.style.cursor = 'pointer';
    disposeBtn.style.fontWeight = '600';
    disposeBtn.onclick = () => this.dispose();
    buttons.appendChild(disposeBtn);

    panel.appendChild(buttons);
    this.container.appendChild(panel);
  }

  private setStatus(status: string): void {
    if (!this.statusBox) return;
    this.statusBox.innerHTML = `
      <div style="font-weight:600; margin-bottom:4px;">3D Engine Lab</div>
      <div style="font-size:11px; opacity:0.8;">Estado: ${status}</div>
      <div style="font-size:11px; opacity:0.8;">Canvas: 260×190 px</div>
      <div style="font-size:11px; opacity:0.8;">FPS alvo: 24</div>
    `;
  }

  private updateDiagnostics(): void {
    const diag = this.getDiagnostics();
    if (!diag || !this.statusBox) return;

    const statusText = diag.suspended
      ? `SUSPENSO (${diag.suspensionReason ?? 'desconhecido'})`
      : diag.status === 'ready'
        ? 'PRONTO — WebGL ativo'
        : diag.status === 'loading'
          ? 'Carregando…'
          : diag.status === 'webgl-unavailable'
            ? 'WebGL indisponível'
            : diag.status === 'disposed'
              ? 'ENCERRADO'
              : diag.status;

    this.statusBox.innerHTML = `
      <div style="font-weight:600; margin-bottom:4px;">3D Engine Lab</div>
      <div style="font-size:11px; opacity:0.8;">Estado: ${statusText}</div>
      <div style="font-size:11px; opacity:0.8;">WebGL2: ${diag.webgl2 ? 'sim' : 'não'}</div>
      <div style="font-size:11px; opacity:0.8;">Canvas: ${diag.canvasWidth}×${diag.canvasHeight} px</div>
      <div style="font-size:11px; opacity:0.8;">Pixel ratio: ${diag.devicePixelRatio}</div>
      <div style="font-size:11px; opacity:0.8;">FPS efetivos: ${diag.effectiveFps} / ${diag.targetFps}</div>
      <div style="font-size:11px; opacity:0.8;">Modelo: ${diag.modelLoaded ? 'carregado' : 'não carregado'}</div>
      <div style="font-size:11px; opacity:0.8;">Disposição: ${diag.disposeCalled ? 'sim' : 'não'}</div>
    `;
  }

  /**
   * Expor API global para diagnóstico (apenas desenvolvimento).
   */
  exposeGlobalApi(): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__threeLabApi = {
      diagnostics: () => this.getDiagnostics(),
      dispose: () => this.dispose(),
      suspend: (reason: SuspensionReason) => this.suspend(reason),
      resume: (reason: SuspensionReason = 'manual') => this.resume(reason),
      isDisposed: () => this.isDisposed(),
    };
  }
}
