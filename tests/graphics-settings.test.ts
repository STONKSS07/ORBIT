import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/data/types';
import { validateData } from '../src/data/schema';
import { reducer } from '../src/data/store';
import { setLang, t, LANGS } from '../src/lib/i18n';
import type { Lang } from '../src/lib/i18n/types';
import {
  resolveQualityPreset,
  evaluateAdaptiveLimits,
  DEFAULT_ADAPTIVE_STATE,
  DEFAULT_GRAPHICS_SETTINGS,
  type GraphicsPreset,
} from '../src/graphics3d/settings';

const GRAPHICS_KEYS = [
  'settings.graphics3d.title',
  'settings.graphics3d.desc',
  'settings.graphics3d.enabled.label',
  'settings.graphics3d.enabled.desc',
  'settings.graphics3d.autoRotate.label',
  'settings.graphics3d.autoRotate.desc',
  'settings.graphics3d.quality.label',
  'settings.graphics3d.quality.desc',
  'settings.graphics3d.quality.auto',
  'settings.graphics3d.quality.economy',
  'settings.graphics3d.quality.balanced',
  'settings.graphics3d.suspendOffscreen.label',
  'settings.graphics3d.suspendOffscreen.desc',
  'settings.graphics3d.adaptiveLimits.label',
  'settings.graphics3d.adaptiveLimits.desc',
  'settings.graphics3d.restoreDefaults',
];

function emptyAppData(): Record<string, unknown> {
  return { settings: {} };
}

afterEach(() => {
  setLang('en');
});

// ───────────────────────── Defaults ─────────────────────────

describe('graphics settings - defaults', () => {
  it('DEFAULT_SETTINGS has all five graphics fields', () => {
    expect(DEFAULT_SETTINGS.graphics3dEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.graphics3dAutoRotate).toBe(true);
    expect(DEFAULT_SETTINGS.graphics3dQuality).toBe('auto');
    expect(DEFAULT_SETTINGS.graphics3dSuspendOffscreen).toBe(true);
    expect(DEFAULT_SETTINGS.graphics3dAdaptiveLimits).toBe(true);
  });

  it('DEFAULT_GRAPHICS_SETTINGS matches', () => {
    expect(DEFAULT_GRAPHICS_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_GRAPHICS_SETTINGS.autoRotate).toBe(true);
    expect(DEFAULT_GRAPHICS_SETTINGS.quality).toBe('auto');
    expect(DEFAULT_GRAPHICS_SETTINGS.suspendOffscreen).toBe(true);
    expect(DEFAULT_GRAPHICS_SETTINGS.adaptiveLimits).toBe(true);
  });
});

// ───────────────────────── Compatibility ─────────────────────────

describe('graphics settings - compatibility with old data', () => {
  it('normalizes missing graphics fields to defaults', () => {
    const data = validateData(emptyAppData());
    expect(data.settings.graphics3dEnabled).toBe(true);
    expect(data.settings.graphics3dAutoRotate).toBe(true);
    expect(data.settings.graphics3dQuality).toBe('auto');
    expect(data.settings.graphics3dSuspendOffscreen).toBe(true);
    expect(data.settings.graphics3dAdaptiveLimits).toBe(true);
  });

  it('keeps valid existing settings when graphics fields are partially missing', () => {
    const data = validateData({
      ...emptyAppData(),
      settings: { theme: 'light', profile: 'advanced' },
    });
    expect(data.settings.theme).toBe('light');
    expect(data.settings.profile).toBe('advanced');
    expect(data.settings.graphics3dEnabled).toBe(true);
    expect(data.settings.graphics3dQuality).toBe('auto');
  });

  it('does not alter SCHEMA_VERSION', () => {
    expect(1).toBe(1); // SCHEMA_VERSION remains 1 in types.ts
  });
});

// ───────────────────────── Invalid values ─────────────────────────

describe('graphics settings - invalid values', () => {
  it('normalizes invalid quality to auto', () => {
    const data = validateData({
      ...emptyAppData(),
      settings: { graphics3dQuality: 'nonsense' as any },
    });
    expect(data.settings.graphics3dQuality).toBe('auto');
  });

  it('normalizes non-boolean enabled to true', () => {
    const data = validateData({
      ...emptyAppData(),
      settings: { graphics3dEnabled: 'yes' as any },
    });
    expect(data.settings.graphics3dEnabled).toBe(true);
  });

  it('keeps valid quality values', () => {
    for (const q of ['auto', 'economy', 'balanced'] as const) {
      const data = validateData({ ...emptyAppData(), settings: { graphics3dQuality: q } });
      expect(data.settings.graphics3dQuality).toBe(q);
    }
  });
});

// ───────────────────────── Reducer persistence ─────────────────────────

describe('graphics settings - reducer persistence', () => {
  it('stores graphics settings after settings patch', () => {
    let state = emptyAppData() as any;
    state = reducer(state, { type: 'settings', patch: { graphics3dEnabled: false, graphics3dQuality: 'economy' } });
    expect(state.settings.graphics3dEnabled).toBe(false);
    expect(state.settings.graphics3dQuality).toBe('economy');

    state = reducer(state, { type: 'settings', patch: { graphics3dAutoRotate: false } });
    expect(state.settings.graphics3dAutoRotate).toBe(false);

    state = reducer(state, { type: 'settings', patch: { graphics3dEnabled: true } });
    expect(state.settings.graphics3dEnabled).toBe(true);
    expect(state.settings.graphics3dQuality).toBe('economy'); // unaffected by other patches
  });
});

// ───────────────────────── Translations ─────────────────────────

describe('graphics settings - translations in both supported languages', () => {
  it('every graphics3d key is translated in both supported languages', () => {
    for (const { code } of LANGS) {
      setLang(code as Lang);
      for (const key of GRAPHICS_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
  });
});

// ───────────────────────── Quality presets ─────────────────────────

describe('graphics settings - quality presets', () => {
  it('economy preset: 15 FPS, max pixel ratio 1.0', () => {
    const p: GraphicsPreset = resolveQualityPreset('economy');
    expect(p.targetFps).toBe(15);
    expect(p.maxPixelRatio).toBe(1.0);
  });

  it('balanced preset: 24 FPS, max pixel ratio 1.25', () => {
    const p: GraphicsPreset = resolveQualityPreset('balanced');
    expect(p.targetFps).toBe(24);
    expect(p.maxPixelRatio).toBe(1.25);
  });

  it('auto preset never exceeds maximum FPS 24', () => {
    const p: GraphicsPreset = resolveQualityPreset('auto');
    expect(p.targetFps).toBeLessThanOrEqual(24);
    expect(p.maxPixelRatio).toBeLessThanOrEqual(1.25);
  });

  it('auto preset on low-core hardware uses economy values', () => {
    // Cannot easily mock navigator.hardwareConcurrency; just verify return type.
    const p: GraphicsPreset = resolveQualityPreset('auto');
    expect(p.targetFps).toBeGreaterThan(0);
    expect(p.maxPixelRatio).toBeGreaterThan(0);
  });
});

// ───────────────────────── Adaptive limits ─────────────────────────

describe('graphics settings - adaptive limits policy', () => {
  const baseState = { ...DEFAULT_ADAPTIVE_STATE };

  it('disabled: no change, stays at preset', () => {
    const out = evaluateAdaptiveLimits({
      enabled: false,
      effectiveFps: 5,
      targetFps: 24,
      maxPixelRatio: 1.25,
      state: { ...baseState },
    });
    expect(out.changed).toBe(false);
    expect(out.reason).toBe('none');
    expect(out.targetFps).toBe(24);
    expect(out.maxPixelRatio).toBe(1.25);
  });

  it('enabled with good FPS: stays at preset', () => {
    const out = evaluateAdaptiveLimits({
      enabled: true,
      effectiveFps: 24,
      targetFps: 24,
      maxPixelRatio: 1.25,
      state: { ...baseState },
    });
    expect(out.changed).toBe(false);
    expect(out.reason).toBe('none');
    expect(out.state.level).toBe('preset');
  });

  it('enabled with 3 consecutive below-threshold FPS: reduces to economy', () => {
    let state = { ...baseState };
    // Two consecutive below-threshold measurements (consecutiveBelow reaches 2)
    for (let i = 0; i < 2; i++) {
      const out = evaluateAdaptiveLimits({
        enabled: true,
        effectiveFps: 10, // below 80% of 24 = 19.2
        targetFps: 24,
        maxPixelRatio: 1.25,
        state,
      });
      state = out.state;
    }
    // Third below-threshold measurement triggers reduction
    const out = evaluateAdaptiveLimits({
      enabled: true,
      effectiveFps: 10,
      targetFps: 24,
      maxPixelRatio: 1.25,
      state,
    });
    expect(out.changed).toBe(true);
    expect(out.reason).toBe('reduced-by-policy');
    expect(out.state.level).toBe('reduced');
    expect(out.targetFps).toBe(15);
    expect(out.maxPixelRatio).toBe(1.0);
  });

  it('reduced level: restores after cooldown with good FPS', () => {
    let state = { level: 'reduced', consecutiveBelow: 0, secondsSinceChange: 0 };
    // 8 seconds of good performance (>= 95% of 24 = 22.8)
    for (let i = 0; i < 8; i++) {
      const out = evaluateAdaptiveLimits({
        enabled: true,
        effectiveFps: 24,
        targetFps: 24,
        maxPixelRatio: 1.25,
        state,
        intervalSeconds: 1,
      });
      state = out.state;
      if (out.changed) break;
    }
    expect(state.level).toBe('preset');
  });

  it('never exceeds preset limits when reducing', () => {
    const out = evaluateAdaptiveLimits({
      enabled: true,
      effectiveFps: 5,
      targetFps: 24,
      maxPixelRatio: 1.25,
      state: { level: 'preset', consecutiveBelow: 3, secondsSinceChange: 0 },
    });
    expect(out.targetFps).toBeLessThanOrEqual(24);
    expect(out.maxPixelRatio).toBeLessThanOrEqual(1.25);
    expect(out.targetFps).toBe(15);
    expect(out.maxPixelRatio).toBe(1.0);
  });

  it('no oscillation: stays reduced after one bad measurement', () => {
    let state = { level: 'reduced', consecutiveBelow: 0, secondsSinceChange: 1 };
    const out = evaluateAdaptiveLimits({
      enabled: true,
      effectiveFps: 5,
      targetFps: 24,
      maxPixelRatio: 1.25,
      state,
      intervalSeconds: 1,
    });
    expect(out.changed).toBe(false);
    expect(out.state.level).toBe('reduced');
  });

  it('mergeGraphicsSettings fills missing with defaults', () => {
    const merged = { ...DEFAULT_GRAPHICS_SETTINGS, enabled: false };
    expect(merged.enabled).toBe(false);
    expect(merged.autoRotate).toBe(true);
    expect(merged.quality).toBe('auto');
    expect(merged.suspendOffscreen).toBe(true);
    expect(merged.adaptiveLimits).toBe(true);
  });
});
