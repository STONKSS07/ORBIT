import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/data/types';
import { validateData } from '../src/data/schema';
import { reducer } from '../src/data/store';
import { setLang, t, LANGS } from '../src/lib/i18n';
import type { Lang } from '../src/lib/i18n/types';

const PROFILE_KEYS = [
  'settings.profile.title',
  'settings.profile.desc',
  'settings.profile.essential',
  'settings.profile.intelligent',
  'settings.profile.advanced',
  'settings.profile.desc.essential',
  'settings.profile.desc.intelligent',
  'settings.profile.desc.advanced',
  'settings.profile.current',
];

function emptyAppData(): Record<string, unknown> {
  return { settings: {} };
}

afterEach(() => {
  setLang('en');
});

describe('operating profile - default', () => {
  it('defaults to essential', () => {
    expect(DEFAULT_SETTINGS.profile).toBe('essential');
  });

  it('normalizes missing profile to essential', () => {
    const data = validateData(emptyAppData());
    expect(data.settings.profile).toBe('essential');
  });

  it('normalizes invalid profile to essential', () => {
    const data = validateData({ ...emptyAppData(), settings: { profile: 'nonsense' as Settings['profile'] } });
    expect(data.settings.profile).toBe('essential');
  });

  it('keeps valid profile values', () => {
    for (const profile of ['essential', 'intelligent', 'advanced'] as const) {
      const data = validateData({ ...emptyAppData(), settings: { profile } });
      expect(data.settings.profile).toBe(profile);
    }
  });

  it('preserves other settings when only profile is set', () => {
    const data = validateData({
      ...emptyAppData(),
      settings: { theme: 'light', profile: 'advanced' },
    });
    expect(data.settings.theme).toBe('light');
    expect(data.settings.profile).toBe('advanced');
  });
});

describe('operating profile - reducer persistence', () => {
  it('stores essential after settings patch', () => {
    let state = emptyAppData() as any;
    state = reducer(state, { type: 'settings', patch: { profile: 'intelligent' } });
    expect(state.settings.profile).toBe('intelligent');

    state = reducer(state, { type: 'settings', patch: { profile: 'advanced' } });
    expect(state.settings.profile).toBe('advanced');

    state = reducer(state, { type: 'settings', patch: { profile: 'essential' } });
    expect(state.settings.profile).toBe('essential');
  });
});

describe('operating profile - translations in both supported languages', () => {
  it('every profile key is translated in both supported languages', () => {
    for (const { code } of LANGS) {
      setLang(code as Lang);
      for (const key of PROFILE_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
  });
});
