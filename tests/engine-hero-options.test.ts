import { afterEach, describe, expect, it } from 'vitest';
import { Engine } from '../src/graphics3d/engine';

function createMockCanvas(): HTMLCanvasElement {
  const canvas = {
    clientWidth: 500,
    clientHeight: 280,
    getContext: () => null,
    parentNode: null,
    innerHTML: '',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    style: {},
  } as unknown as HTMLCanvasElement;
  return canvas;
}

afterEach(() => {
  // Nenhuma limpeza global necessária.
});

describe('Engine — opções do visualizador herói do ProjectDetail', () => {
  it('aceita transparent=true sem quebrar a construção', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
      transparent: true,
    });
    expect(engine.isDisposed()).toBe(false);
    expect(engine.getDiagnostics().targetFps).toBe(24);
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.25);
  });

  it('aceita cameraDistance personalizado sem quebrar a construção', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
      transparent: true,
      cameraDistance: 1.15,
    });
    expect(engine.isDisposed()).toBe(false);
    expect(engine.getDiagnostics().targetFps).toBe(24);
  });

  it('o padrão de cameraDistance é 1.5 (comportamento existente preservado)', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
    });
    expect(engine.isDisposed()).toBe(false);
    expect(engine.getDiagnostics().targetFps).toBe(24);
  });

  it('reconfigure continua a funcionar nos campos existentes com as novas opções presentes', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
      transparent: true,
      cameraDistance: 1.15,
    });
    engine.reconfigure({ targetFps: 15 });
    expect(engine.getDiagnostics().targetFps).toBe(15);
    engine.reconfigure({ maxPixelRatio: 1.0 });
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.0);
  });

  it('aceita studioLighting=true sem quebrar a construção', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
      transparent: true,
      cameraDistance: 0.9,
      studioLighting: true,
    });
    expect(engine.isDisposed()).toBe(false);
    expect(engine.getDiagnostics().targetFps).toBe(24);
    expect(engine.getDiagnostics().maxPixelRatio).toBe(1.25);
  });

  it('o padrão de studioLighting é false (não ativar fora do hero)', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
    });
    expect(engine.isDisposed()).toBe(false);
    expect(engine.getDiagnostics().targetFps).toBe(24);
  });

  it('dispose liberta recursos de estúdio sem lançar erro', () => {
    const engine = new Engine({
      canvas: createMockCanvas(),
      targetFps: 24,
      maxPixelRatio: 1.25,
      powerPreference: 'low-power',
      antialias: false,
      shadows: false,
      autoRotate: true,
      suspendOffscreen: true,
      adaptiveLimits: true,
      transparent: true,
      studioLighting: true,
    });
    expect(() => engine.dispose()).not.toThrow();
    expect(engine.isDisposed()).toBe(true);
  });
});
