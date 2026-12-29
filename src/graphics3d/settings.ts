/**
 * Configurações gráficas globais do ORBIT.
 *
 * Módulo puro (sem Three.js): resolução de presets de qualidade, limites
 * adaptativos de renderização e valores predefinidos. Testável isoladamente,
 * sem dependência de medições de desempenho do navegador.
 *
 * Limites máximos da aplicação (nunca ultrapassados):
 *  - FPS: 24
 *  - Pixel ratio: 1.25
 */

export type GraphicsQuality = 'auto' | 'economy' | 'balanced';
export const GRAPHICS_QUALITIES: GraphicsQuality[] = ['auto', 'economy', 'balanced'];

export interface GraphicsPreset {
  targetFps: number;
  maxPixelRatio: number;
}

/** Limites máximos absolutos da aplicação (Fase 0-3). Não podem ser relaxados. */
export const MAX_TARGET_FPS = 24;
export const MAX_PIXEL_RATIO = 1.25;

/** Valores predefinidos das configurações gráficas. */
export const DEFAULT_GRAPHICS_SETTINGS = {
  enabled: true,
  autoRotate: true,
  quality: 'auto' as GraphicsQuality,
  suspendOffscreen: true,
  adaptiveLimits: true,
} as const;

/**
 * Presets de qualidade. 'auto' é resolvido em tempo de execução com base no
 * equipamento, mas nunca excede os limites máximos acima.
 */
export const GRAPHICS_PRESETS: Record<Exclude<GraphicsQuality, 'auto'>, GraphicsPreset> = {
  economy: { targetFps: 15, maxPixelRatio: 1.0 },
  balanced: { targetFps: MAX_TARGET_FPS, maxPixelRatio: MAX_PIXEL_RATIO },
};

/**
 * Resolve um preset de qualidade para valores de renderização concretos.
 * 'auto' escolhe de forma conservadora com base nas capacidades do equipamento
 * (número de núcleos de CPU), respeitando sempre os limites máximos.
 */
export function resolveQualityPreset(quality: GraphicsQuality): GraphicsPreset {
  if (quality === 'economy') return GRAPHICS_PRESETS.economy;
  if (quality === 'balanced') return GRAPHICS_PRESETS.balanced;

  // 'auto': conservador por defeito, igual ao balanced em equipamentos capazes,
  // reduzido para economia em equipamentos muito modestos (2 núcleos ou menos).
  let targetFps = MAX_TARGET_FPS;
  let maxPixelRatio = MAX_PIXEL_RATIO;
  if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency != null) {
    const cores = navigator.hardwareConcurrency;
    if (cores <= 2) {
      targetFps = GRAPHICS_PRESETS.economy.targetFps;
      maxPixelRatio = GRAPHICS_PRESETS.economy.maxPixelRatio;
    }
  }
  return { targetFps, maxPixelRatio };
}

/**
 * Estado da política de limites adaptativos.
 * - 'preset': renderizando nos limites do preset de qualidade escolhido.
 * - 'reduced': carga reduzida (economia) por desempenho insuficiente sustentado.
 */
export type AdaptiveLevel = 'preset' | 'reduced';

export interface AdaptiveState {
  level: AdaptiveLevel;
  /** Avaliações consecutivas abaixo do alvo (apenas no nível 'preset'). */
  consecutiveBelow: number;
  /** Segundos desde a última mudança de nível (apenas no nível 'reduced'). */
  secondsSinceChange: number;
}

export const DEFAULT_ADAPTIVE_STATE: AdaptiveState = {
  level: 'preset',
  consecutiveBelow: 0,
  secondsSinceChange: 0,
};

export interface AdaptiveInput {
  enabled: boolean;
  effectiveFps: number | null;
  targetFps: number; // alvo do preset de qualidade em vigor
  maxPixelRatio: number; // limite do preset de qualidade em vigor
  state: AdaptiveState;
  /** Intervalo entre avaliações em segundos (Engine mede FPS uma vez por segundo). */
  intervalSeconds?: number;
}

export interface AdaptiveOutput {
  targetFps: number;
  maxPixelRatio: number;
  state: AdaptiveState;
  changed: boolean;
  reason: 'none' | 'reduced-by-policy' | 'restored-by-policy';
}

/**
 * Política de decisão dos limites adaptativos.
 *
 * Regras (determinística, sem medição aleatória):
 *  - Se desativada: mantém o preset, sem alteração.
 *  - No nível 'preset': após CONSECUTIVE_TO_REDUCE medições consecutivas
 *    abaixo de 80% do alvo, reduz para limites de economia (15 FPS, ratio 1.0).
 *  - No nível 'reduced': restaura ao preset apenas após COOLDOWN_SECONDS
 *    com desempenho acima de 95% do alvo do preset.
 *  - Nunca excede os limites do preset nem os máximos da aplicação.
 *  - Histerese evita oscilações constantes entre níveis.
 */
const CONSECUTIVE_TO_REDUCE = 3;
const COOLDOWN_SECONDS = 8;
const BELOW_RATIO = 0.8;
const RESTORE_RATIO = 0.95;
const REDUCED_TARGET_FPS = 15;
const REDUCED_MAX_PIXEL_RATIO = 1.0;

export function evaluateAdaptiveLimits(input: AdaptiveInput): AdaptiveOutput {
  const { enabled, effectiveFps, targetFps, maxPixelRatio, state } = input;
  const intervalSeconds = input.intervalSeconds ?? 1;

  if (!enabled) {
    return {
      targetFps,
      maxPixelRatio,
      state: { ...state, consecutiveBelow: 0, secondsSinceChange: 0 },
      changed: false,
      reason: 'none',
    };
  }

  const preset = { targetFps, maxPixelRatio };
  const reduced = { targetFps: REDUCED_TARGET_FPS, maxPixelRatio: REDUCED_MAX_PIXEL_RATIO };

  if (state.level === 'preset') {
    const below = effectiveFps != null && effectiveFps < targetFps * BELOW_RATIO;
    const next = { ...state };
    if (below) next.consecutiveBelow += 1;
    else next.consecutiveBelow = 0;

    if (next.consecutiveBelow >= CONSECUTIVE_TO_REDUCE) {
      return {
        ...reduced,
        state: { level: 'reduced', consecutiveBelow: 0, secondsSinceChange: 0 },
        changed: true,
        reason: 'reduced-by-policy',
      };
    }
    return { ...preset, state: next, changed: false, reason: 'none' };
  }

  // Nível 'reduced': restaura só após desempenho sustentado acima do alvo.
  const recovered = effectiveFps != null && effectiveFps >= targetFps * RESTORE_RATIO;
  const next = { ...state };
  if (recovered) next.secondsSinceChange += intervalSeconds;
  else next.secondsSinceChange = 0;

  if (next.secondsSinceChange >= COOLDOWN_SECONDS) {
    return {
      ...preset,
      state: { level: 'preset', consecutiveBelow: 0, secondsSinceChange: 0 },
      changed: true,
      reason: 'restored-by-policy',
    };
  }
  return { ...reduced, state: next, changed: false, reason: 'none' };
}

/**
 * Aplica um patch de configurações gráficas sobre valores predefinidos (útil
 * para restaurar apenas as definições gráficas sem tocar nas outras).
 */
export function mergeGraphicsSettings(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...DEFAULT_GRAPHICS_SETTINGS, ...patch };
}
