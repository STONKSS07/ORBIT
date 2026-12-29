import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, DESKTOP_GLASS_MODES, emptyData, GLASS_MODES } from '../src/data/types';
import { buildExport, mergeData, parseExportFile, validateData } from '../src/data/schema';
import { reducer } from '../src/data/store';
import { getAvailableGlassModes, resolveEffectiveGlassMode } from '../src/lib/desktop';
import { LANGS, setLang, t } from '../src/lib/i18n';
import type { Lang } from '../src/lib/i18n/types';

const GLASS_KEYS = [
  'settings.glassModeLabel',
  'settings.glassModeDesc',
  'settings.glassOff',
  'settings.glassBalanced',
  'settings.glassImmersive',
  'settings.glassPremium',
  'settings.glassPremiumTitle',
  'settings.glassPremiumDesc',
  'settings.glassPremiumBadge',
  'settings.glassPremiumActive',
  'settings.glassPremiumActivate',
] as const;

afterEach(() => {
  setLang('en');
  vi.unstubAllGlobals();
});

describe('glassMode - defaults & normalization', () => {
  it('defaults to immersive and exposes all four valid modes', () => {
    expect(DEFAULT_SETTINGS.glassMode).toBe('immersive');
    expect(GLASS_MODES).toEqual(['off', 'balanced', 'immersive', 'glass']);
    expect(DESKTOP_GLASS_MODES).toEqual(['off', 'balanced', 'immersive', 'glass']);
  });

  it('normalizes legacy settings missing glassMode to immersive', () => {
    const legacy = { ...emptyData() } as Record<string, unknown>;
    legacy.settings = { theme: 'dark', accent: 'electric' };
    const validated = validateData(legacy);
    expect(validated.settings.glassMode).toBe('immersive');
  });

  it('normalizes invalid glassMode value to immersive without throwing', () => {
    const invalid = { ...emptyData(), settings: { ...DEFAULT_SETTINGS, glassMode: 'ultra' } };
    const validated = validateData(invalid);
    expect(validated.settings.glassMode).toBe('immersive');
  });

  it('preserves valid glassMode values through export/import round-trip', () => {
    for (const mode of GLASS_MODES) {
      const data = { ...emptyData(), settings: { ...DEFAULT_SETTINGS, glassMode: mode } };
      const serialized = JSON.stringify(buildExport(data));
      const parsed = parseExportFile(serialized);
      expect(parsed.data.settings.glassMode).toBe(mode);
    }
  });

  it('mergeData keeps current glassMode', () => {
    const current = { ...emptyData(), settings: { ...DEFAULT_SETTINGS, glassMode: 'glass' as const } };
    const incoming = { ...emptyData(), settings: { ...DEFAULT_SETTINGS, glassMode: 'off' as const } };
    const merged = mergeData(current, incoming);
    expect(merged.settings.glassMode).toBe('glass');
  });

  it('reducer updates glassMode without touching other settings', () => {
    const initial = emptyData();
    const next = reducer(initial, { type: 'settings', patch: { glassMode: 'glass' } });
    expect(next.settings.glassMode).toBe('glass');
    expect(next.settings.theme).toBe(initial.settings.theme);
    expect(next.settings.accent).toBe(initial.settings.accent);
  });
});

describe('glassMode - runtime availability guard (Browser & Tauri desktop parity)', () => {
  it('exposes glass in web browser runtime and keeps it active', () => {
    expect(getAvailableGlassModes()).toEqual(['off', 'balanced', 'immersive', 'glass']);
    expect(resolveEffectiveGlassMode('glass')).toBe('glass');
    expect(resolveEffectiveGlassMode('immersive')).toBe('immersive');
  });

  it('exposes all four modes including glass in Tauri desktop runtime with zero fallback', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    expect(getAvailableGlassModes()).toEqual(['off', 'balanced', 'immersive', 'glass']);
    expect(resolveEffectiveGlassMode('glass')).toBe('glass');
    expect(resolveEffectiveGlassMode('balanced')).toBe('balanced');
    expect(resolveEffectiveGlassMode('off')).toBe('off');
  });
});

describe('glassMode - translations across both supported languages', () => {
  it('defines all glass mode keys in every language', () => {
    for (const { code } of LANGS) {
      setLang(code as Lang);
      for (const key of GLASS_KEYS) {
        const val = t(key as never);
        expect(val, `${code}.${key}`).not.toBe(key);
        expect(val.trim().length, `${code}.${key}`).toBeGreaterThan(0);
      }
    }
  });
});
