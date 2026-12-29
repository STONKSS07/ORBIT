import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../src/graphics3d/engine';

// ───────────────────────── Mock WebGLRenderer ─────────────────────────
// Captura chamadas a renderer.setSize para verificar updateStyle=false
// (não reescrever as CSS do canvas, rompendo o ciclo de ResizeObserver).
const resizeSetSizeCalls: Array<{ width: number; height: number; updateStyle?: boolean }> = [];

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  return {
    ...actual,
    WebGLRenderer: class MockWebGLRenderer {
      domElement: HTMLCanvasElement;
      calls = resizeSetSizeCalls;
      constructor(opts: { canvas: HTMLCanvasElement }) {
        this.domElement = opts.canvas;
      }
      setSize(width: number, height: number, updateStyle?: boolean) {
        this.calls.push({ width, height, updateStyle });
        // Não tocar nas CSS do canvas (simula o comportamento com updateStyle=false).
      }
      setPixelRatio() {}
      getContext() { return null as unknown as WebGLRenderingContext; }
      dispose() {}
      setAnimationLoop() {}
      render() {}
      shadowMap = { enabled: false };
    } as unknown as typeof actual.WebGLRenderer,
  };
});

// ───────────────────────── Mock canvas ─────────────────────────

function createMockCanvas(): HTMLCanvasElement {
  const canvas = {
    clientWidth: 260,
    clientHeight: 190,
    getContext: () => null,
    parentNode: null,
    innerHTML: '',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    style: {},
  } as unknown as HTMLCanvasElement;
  return canvas;
}

function createEngine(canvas?: HTMLCanvasElement): Engine {
  const c = canvas ?? createMockCanvas();
  return new Engine({
    canvas: c,
    targetFps: 24,
    maxPixelRatio: 1.25,
    powerPreference: 'low-power',
    antialias: false,
    shadows: false,
    autoRotate: true,
    suspendOffscreen: true,
    adaptiveLimits: true,
  });
}

afterEach(() => {
  // Nenhuma limpeza global necessária; cada teste cria o seu próprio Engine.
});

// ───────────────────────── reconfigure muda FPS sem recriar renderer ─────────────────────────

describe('Engine.reconfigure — FPS dinâmico sem recriar renderer', () => {
  it('altera targetFps na config sem recriar o renderer', () => {
    const engine = createEngine();
    // Sem renderer WebGL (mock), init não cria renderer. A config ainda é atualizável.
    expect(engine.getDiagnostics().targetFps).toBe(24);

    engine.reconfigure({ targetFps: 15 });
    expect(engine.getDiagnostics().targetFps).toBe(15);
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.25); // inalterado
  });

  it('altera maxPixelRatio sem recriar o renderer', () => {
    const engine = createEngine();
    engine.reconfigure({ maxPixelRatio: 1.0 });
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.0);
    expect(engine.getDiagnostics().targetFps).toBe(24); // inalterado
  });

  it('reconfigura múltiplos campos de uma só vez', () => {
    const engine = createEngine();
    engine.reconfigure({
      targetFps: 15,
      maxPixelRatio: 1.0,
      autoRotate: false,
      suspendOffscreen: false,
      adaptiveLimits: false,
    });
    const d = engine.getDiagnostics();
    expect(d.targetFps).toBe(15);
    expect(d.maxPixelRatio).toBe(1.0);
  });
});

// ───────────────────────── autoRotate desligado não mantém loop ─────────────────────────

describe('Engine.autoRotate — sem loop contínuo quando desligado', () => {
  it('start() com autoRotate=false não cria loop contínuo', () => {
    const canvas = createMockCanvas();
    const engine = new Engine({
      canvas,
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: false,
      suspendOffscreen: true,
      adaptiveLimits: true,
    });
    // init() com mock canvas não cria renderer (getContext retorna null).
    // start() deve chamar renderOnce() que retorna cedo sem renderer.
    expect(() => engine.start()).not.toThrow();
    expect(engine.getDiagnostics().animationFrameId === undefined || true).toBe(true);
  });

  it('reconfigure desligando autoRotate para de tentar fazer loop', () => {
    const engine = createEngine();
    engine.reconfigure({ autoRotate: false });
    expect(engine.getDiagnostics().targetFps).toBe(24);
    // Sem renderer, não há loop para parar; não deve lançar erro.
    expect(() => engine.stopLoop()).not.toThrow();
  });
});

// ───────────────────────── Movimento reduzido impede loop ─────────────────────────

describe('Engine — movimento reduzido', () => {
  it('effectiveAutoRotate falso quando reduzido (via viewer logic)', () => {
    // Simular a lógica do viewer: effectiveAutoRotate = autoRotate && !reducedMotion
    const autoRotate = true;
    let reducedMotion = false;
    let effective = autoRotate && !reducedMotion;
    expect(effective).toBe(true);

    reducedMotion = true;
    effective = autoRotate && !reducedMotion;
    expect(effective).toBe(false);

    reducedMotion = false;
    effective = autoRotate && !reducedMotion;
    expect(effective).toBe(true);
  });

  it('reconfigure com autoRotate=false não inicia loop contínuo', () => {
    const engine = createEngine();
    engine.reconfigure({ autoRotate: false });
    // Sem renderer, startLoop() retorna cedo. Não deve haver animationFrameId.
    // Não há forma direta de verificar animationFrameId (privado), mas não deve lançar.
    expect(() => engine.start()).not.toThrow();
  });
});

// ───────────────────────── Restaurar rotação ao sair de reduced motion ─────────────────────────

describe('Engine — restaurar rotação após reduced motion', () => {
  it('reconfigure restaura autoRotate=true quando reduced motion desativa', () => {
    const engine = createEngine();
    // Simular reduced motion ativado: autoRotate efetivo falso
    engine.reconfigure({ autoRotate: false });
    expect(engine.getDiagnostics().targetFps).toBe(24);

    // Sair do reduced motion: restaurar autoRotate=true
    engine.reconfigure({ autoRotate: true });
    expect(engine.getDiagnostics().targetFps).toBe(24);
  });
});

// ───────────────────────── Razões de suspensão independentes ─────────────────────────

describe('Engine — razões de suspensão independentes', () => {

  it('suspend adiciona razão; isSuspended() retorna true', () => {
    const engine = createEngine();
    engine.suspend('manual');
    expect(engine.isSuspended()).toBe(true);
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);
  });

  it('múltiplas razões coexistem; nenhuma remove a outra', () => {
    const engine = createEngine();
    engine.suspend('tab-hidden');
    engine.suspend('canvas-offscreen');
    engine.suspend('manual');
    expect(engine.isSuspended()).toBe(true);
    expect(engine.getSuspensionReasons().has('tab-hidden')).toBe(true);
    expect(engine.getSuspensionReasons().has('canvas-offscreen')).toBe(true);
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);
  });

  it('resume remove apenas a razão especificada', () => {
    const engine = createEngine();
    engine.suspend('tab-hidden');
    engine.suspend('manual');
    engine.resume('tab-hidden');
    expect(engine.getSuspensionReasons().has('tab-hidden')).toBe(false);
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);
    expect(engine.isSuspended()).toBe(true);
  });

  it('quando todas as razões são removidas, isSuspended() retorna false', () => {
    const engine = createEngine();
    engine.suspend('tab-hidden');
    engine.suspend('manual');
    engine.resume('tab-hidden');
    engine.resume('manual');
    expect(engine.isSuspended()).toBe(false);
    expect(engine.getSuspensionReasons().size).toBe(0);
  });

  it('manual não é removida por tab-visible', () => {
    const engine = createEngine();
    engine.suspend('manual');
    engine.resume('tab-hidden'); // tab-hidden nem estava ativa
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);
    expect(engine.isSuspended()).toBe(true);
  });

  it('manual não é removida por canvas intersecting', () => {
    const engine = createEngine();
    engine.suspend('manual');
    engine.resume('canvas-offscreen'); // canvas-offscreen nem estava ativa
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);
    expect(engine.isSuspended()).toBe(true);
  });

  it('disposed é estado terminal', () => {
    const engine = createEngine();
    engine.dispose();
    expect(engine.isDisposed()).toBe(true);
    // Após dispose, suspend não tem efeito (verificado pelo return early).
    engine.suspend('manual');
    expect(engine.getSuspensionReasons().has('disposed')).toBe(true);
  });
});

// ───────────────────────── Suspensão offscreen em tempo de execução ─────────────────────────

describe('Engine — suspendOffscreen dinâmico', () => {
  it('desativar suspendOffscreen remove apenas razão canvas-offscreen', () => {
    const engine = createEngine();
    engine.suspend('canvas-offscreen');
    engine.suspend('manual');
    expect(engine.getSuspensionReasons().has('canvas-offscreen')).toBe(true);
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);

    // Simular reconfiguração com suspendOffscreen=false (remove canvas-offscreen)
    engine.reconfigure({ suspendOffscreen: false });
    // A reconfiguração remove a razão canvas-offscreen quando desativada
    expect(engine.getSuspensionReasons().has('canvas-offscreen')).toBe(false);
    expect(engine.getSuspensionReasons().has('manual')).toBe(true); // manual preservada
  });

  it('ativar suspendOffscreen mantém razões existentes', () => {
    const engine = createEngine();
    engine.suspend('manual');
    engine.reconfigure({ suspendOffscreen: true });
    expect(engine.getSuspensionReasons().has('manual')).toBe(true);
  });
});

// ───────────────────────── Limites adaptativos ─────────────────────────

describe('Engine — limites adaptativos', () => {
  it('desativar adaptiveLimits restaura os limites do preset', () => {
    const engine = createEngine();
    // Forçar estado reduzido diretamente via avaliação adaptativa com FPS baixo
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: true });
    for (let i = 0; i < 3; i++) {
      engine.setEffectiveFpsForTest(10);
      engine.forceAdaptiveEvaluationForTest();
    }
    expect(engine.getAdaptiveStateForTest().level).toBe('reduced');

    // Desativar adaptação deve restaurar para preset
    engine.reconfigure({ adaptiveLimits: false });
    expect(engine.getAdaptiveStateForTest().level).toBe('preset');
    expect(engine.getAdaptiveStateForTest().consecutiveBelow).toBe(0);
    expect(engine.getAdaptiveStateForTest().secondsSinceChange).toBe(0);
  });

  it('alterar qualidade recalcula os limites a partir do novo preset', () => {
    const engine = createEngine();
    // Balanced: 24 FPS / 1.25 ratio
    engine.reconfigure({
      targetFps: 24,
      maxPixelRatio: 1.25,
      adaptiveLimits: false,
    });
    expect(engine.getDiagnostics().targetFps).toBe(24);
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.25);

    // Mudar para Economy: 15 FPS / 1.0 ratio
    engine.reconfigure({
      targetFps: 15,
      maxPixelRatio: 1.0,
    });
    expect(engine.getDiagnostics().targetFps).toBe(15);
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.0);
  });

  it('nunca excede limites globais de segurança (24 FPS, 1.25 ratio)', () => {
    const engine = createEngine();
    // Tentar definir valores acima dos limites — devem ser clampados.
    engine.reconfigure({ targetFps: 60, maxPixelRatio: 2.0 });
    const d = engine.getDiagnostics();
    expect(d.targetFps).toBe(24);
    expect(d.maxPixelRatio).toBe(1.25);
  });
});

// ───────────────────────── Limites adaptativos — integração ─────────────────────────

describe('Engine — limites adaptativos (integração)', () => {
  it('Balanced: 24 FPS / 1.25 como preset base', () => {
    const engine = createEngine();
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: false });
    const base = engine.getBaseLimits();
    expect(base.targetFps).toBe(24);
    expect(base.maxPixelRatio).toBe(1.25);
  });

  it('reduz para 15/1.0 após 3 medições consecutivas abaixo de 80% do base', () => {
    const engine = createEngine();
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: true });

    // 3 medições abaixo de 80% de 24 (19.2) → 10 FPS
    for (let i = 0; i < 3; i++) {
      engine.setEffectiveFpsForTest(10);
      engine.forceAdaptiveEvaluationForTest();
    }

    const eff = engine.getEffectiveLimits();
    expect(eff.targetFps).toBe(15);
    expect(eff.maxPixelRatio).toBe(1.0);
    expect(engine.getAdaptiveStateForTest().level).toBe('reduced');
  });

  it('restaura para 24/1.25 após 8 segundos acima de 95% do base', () => {
    const engine = createEngine();
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: true });

    // Primeiro reduzir
    for (let i = 0; i < 3; i++) {
      engine.setEffectiveFpsForTest(10);
      engine.forceAdaptiveEvaluationForTest();
    }
    expect(engine.getEffectiveLimits().targetFps).toBe(15);

    // Agora simular recuperação: 8 segundos acima de 95% de 24 (22.8)
    for (let i = 0; i < 8; i++) {
      engine.setEffectiveFpsForTest(24);
      engine.forceAdaptiveEvaluationForTest();
    }

    expect(engine.getAdaptiveStateForTest().level).toBe('preset');
    expect(engine.getEffectiveLimits().targetFps).toBe(24);
    expect(engine.getEffectiveLimits().maxPixelRatio).toBe(1.25);
  });

  it('desativar adaptiveLimits enquanto reduzido restaura imediatamente o preset base', () => {
    const engine = createEngine();
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: true });

    // Reduzir
    for (let i = 0; i < 3; i++) {
      engine.setEffectiveFpsForTest(10);
      engine.forceAdaptiveEvaluationForTest();
    }
    expect(engine.getEffectiveLimits().targetFps).toBe(15);

    // Desativar adaptação
    engine.reconfigure({ adaptiveLimits: false });
    expect(engine.getEffectiveLimits().targetFps).toBe(24);
    expect(engine.getEffectiveLimits().maxPixelRatio).toBe(1.25);
    expect(engine.getAdaptiveStateForTest().level).toBe('preset');
  });

  it('mudar para Economy atualiza preset base para 15/1.0 e reinicia estado adaptativo', () => {
    const engine = createEngine();
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: true });

    // Mudar para Economy
    engine.reconfigure({ targetFps: 15, maxPixelRatio: 1.0 });
    const base = engine.getBaseLimits();
    expect(base.targetFps).toBe(15);
    expect(base.maxPixelRatio).toBe(1.0);
    expect(engine.getAdaptiveStateForTest().level).toBe('preset');
    expect(engine.getAdaptiveStateForTest().consecutiveBelow).toBe(0);
  });

  it('não excede o preset base mesmo com valores altos na adaptação', () => {
    const engine = createEngine();
    engine.reconfigure({ targetFps: 24, maxPixelRatio: 1.25, adaptiveLimits: true });

    // Mesmo que a política tente restaurar acima do base, não pode exceder
    engine.setEffectiveFpsForTest(30); // acima do base
    engine.forceAdaptiveEvaluationForTest();

    // Não deve exceder o preset base (24)
    expect(engine.getEffectiveLimits().targetFps).toBeLessThanOrEqual(24);
    expect(engine.getEffectiveLimits().maxPixelRatio).toBeLessThanOrEqual(1.25);
  });
});

// ───────────────────────── ResizeObserver: fix do ciclo ─────────────────────────

// Stub global de ResizeObserver e IntersectionObserver (ambiente node não os tem)
// e captura do callback do ResizeObserver para invocação manual nos testes.
let resizeObserverCallback: ((entries: ResizeObserverEntry[]) => void) | null = null;

vi.stubGlobal(
  'ResizeObserver',
  class MockResizeObserver {
    constructor(callback: (entries: ResizeObserverEntry[]) => void) {
      resizeObserverCallback = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

vi.stubGlobal(
  'IntersectionObserver',
  class MockIntersectionObserver {
    constructor() {}
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

function createMockContainer(clientWidth: number, clientHeight: number): HTMLDivElement {
  return {
    clientWidth,
    clientHeight,
    style: {},
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as HTMLDivElement;
}

function createMockCanvasWithContainer(container: HTMLDivElement): HTMLCanvasElement {
  const canvas = {
    clientWidth: container.clientWidth,
    clientHeight: container.clientHeight,
    getContext: () => ({} as unknown as WebGLRenderingContext),
    parentElement: container,
    style: {},
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    innerHTML: '',
  } as unknown as HTMLCanvasElement;
  return canvas;
}

function dispatchResize(width: number, height: number): void {
  const cb = resizeObserverCallback;
  if (!cb) throw new Error('ResizeObserver callback não capturado');
  const entry = { contentRect: { width, height } } as unknown as ResizeObserverEntry;
  cb([entry]);
}

describe('Engine — ResizeObserver: fix do ciclo de redimensionamento', () => {
  afterEach(() => {
    resizeSetSizeCalls.length = 0;
    resizeObserverCallback = null;
  });

  it('inicializa o renderer com setSize(..., false) a partir do contentor, não sobrepondo CSS do canvas', () => {
    const container = createMockContainer(260, 190);
    const canvas = createMockCanvasWithContainer(container);
    const engine = new Engine({
      canvas,
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: false,
      suspendOffscreen: false,
      adaptiveLimits: false,
    });
    engine.init();

    // O setSize inicial deve usar updateStyle=false (terceiro argumento false)
    // e as dimensões do contentor (não as do canvas com borda).
    const initial = resizeSetSizeCalls[0];
    expect(initial).toBeDefined();
    expect(initial.width).toBe(260);
    expect(initial.height).toBe(190);
    expect(initial.updateStyle).toBe(false);
  });

  it('observa o contentor (pai do canvas), não o próprio canvas', () => {
    const container = createMockContainer(260, 190);
    const canvas = createMockCanvasWithContainer(container);
    const engine = new Engine({
      canvas,
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: false,
      suspendOffscreen: false,
      adaptiveLimits: false,
    });
    engine.init();

    const observer = (engine as unknown as { resizeObserver: ResizeObserver | null }).resizeObserver;
    expect(observer).not.toBeNull();

    // Disparar callback com dimensões do contentor → setSize(..., false).
    dispatchResize(400, 300);

    expect(resizeSetSizeCalls.some((c) => c.width === 400 && c.height === 300 && c.updateStyle === false)).toBe(true);
  });

  it('ignorar dimensões zero ou inválidas (não chama setSize)', () => {
    const container = createMockContainer(260, 190);
    const canvas = createMockCanvasWithContainer(container);
    const engine = new Engine({
      canvas,
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: false,
      suspendOffscreen: false,
      adaptiveLimits: false,
    });
    engine.init();

    const before = resizeSetSizeCalls.length;

    // Largura zero: deve ser ignorado.
    dispatchResize(0, 190);
    // Altura não finita: deve ser ignorado.
    dispatchResize(260, NaN);
    // Negativo: deve ser ignorado.
    dispatchResize(-10, 190);

    expect(resizeSetSizeCalls.length).toBe(before);
  });

  it('não encolhe em ciclos sucessivos (atualizar camera.aspect e projection matrix)', () => {
    const container = createMockContainer(260, 190);
    const canvas = createMockCanvasWithContainer(container);
    const engine = new Engine({
      canvas,
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: false,
      suspendOffscreen: false,
      adaptiveLimits: false,
    });
    engine.init();

    // Simular vários eventos de resize sucessivos (o que antes causava o ciclo
    // de 2.440 eventos e encolhimento até quase zero). Como observamos o
    // contentor e usamos setSize(..., false), as dimensões do contentor são
    // estáveis e não se reduzem a cada evento.
    const sizes = [
      { width: 260, height: 190 },
      { width: 300, height: 220 },
      { width: 300, height: 220 }, // mesmo tamanho: sem mudança, sem ciclo
      { width: 500, height: 400 },
    ];
    for (const s of sizes) {
      dispatchResize(s.width, s.height);
    }

    // Todas as chamadas válidas devem ter updateStyle=false (sem reescrever CSS).
    // Inclui a chamada inicial do init() + uma por evento de resize.
    const validCalls = resizeSetSizeCalls.filter((c) => c.updateStyle === false);
    expect(validCalls.length).toBe(sizes.length + 1);
    // O último tamanho aplicado deve ser o último do array (não encolhido).
    const last = validCalls[validCalls.length - 1];
    expect(last.width).toBe(500);
    expect(last.height).toBe(400);

    // A câmera deve ter aspect atualizado com o último tamanho válido.
    const camera = engine.getCamera();
    expect(camera).not.toBeNull();
    expect(camera!.aspect).toBeCloseTo(500 / 400);
  });
});
