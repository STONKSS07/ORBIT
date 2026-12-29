/* eslint-disable react-refresh/only-export-components */
// ─────────────────────────────────────────────────────────────────────────────
// ORBIT i18n — core module
// ─────────────────────────────────────────────────────────────────────────────
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang, LangCode, LangInfo, TranslationParams, Translations } from './types';
import { langInfo as enInfo, translations as enTranslations } from './en';
import { langInfo as ptMZInfo, translations as ptMZTranslations } from './pt-MZ';

export const DEFAULT_LANG: LangCode = 'pt-MZ';

const DICTIONARIES: Record<LangCode, Translations> = {
  en: enTranslations,
  'pt-MZ': ptMZTranslations,
};

const LANG_INFOS: Record<LangCode, LangInfo> = {
  en: enInfo,
  'pt-MZ': ptMZInfo,
};

export const LANGS: LangInfo[] = Object.values(LANG_INFOS);

/** Check whether a language uses right-to-left layout. */
export function isRTL(lang: Lang): boolean {
  return LANG_INFOS[lang]?.rtl ?? false;
}

/** Get language info (falls back to English). */
export function getLangInfo(lang?: Lang): LangInfo {
  return LANG_INFOS[lang ?? DEFAULT_LANG] ?? LANG_INFOS[DEFAULT_LANG];
}

let currentLang: Lang = DEFAULT_LANG;
const listeners = new Set<(lang: Lang) => void>();

/** Change the active language at module level (notifies React context consumers). */
export function setLang(lang: Lang): void {
  if (!DICTIONARIES[lang]) return;
  const previous = currentLang;
  currentLang = lang;
  if (previous !== lang) {
    applyDirection(lang);
    listeners.forEach((fn) => fn(lang));
  }
}

/** Apply dir/lang attributes to the document root for the given language. */
export function applyDirection(lang: Lang): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const dir = isRTL(lang) ? 'rtl' : 'ltr';
  root.dir = dir;
  root.lang = lang;
}

/** Get the currently active language. */
export function getLang(): Lang {
  return currentLang;
}

/** Translate a key with optional interpolation (module-level, usable outside React). */
export function t(key: string, params?: TranslationParams): string {
  const dict = DICTIONARIES[currentLang as LangCode] ?? DICTIONARIES[DEFAULT_LANG];
  const message = (dict as unknown as Record<string, string>)[key]
    ?? DICTIONARIES[DEFAULT_LANG][key as keyof Translations]
    ?? key;
  if (params) {
    const interpolated = message.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (_match, doubleName, singleName) => {
      const name = doubleName ?? singleName;
      const value = params[name];
      return value !== undefined ? String(value) : _match;
    });
    return interpolated;
  }
  return message;
}

// ─────────────────────────────────────────────────────────────────────────────
// Intl formatters (cached)
// ─────────────────────────────────────────────────────────────────────────────

const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();
const pluralRulesCache = new Map<string, Intl.PluralRules>();

function cacheKey(locale: string, opts: unknown): string {
  return JSON.stringify({ locale, opts });
}

export function formatDate(
  value: Date | number,
  opts?: Intl.DateTimeFormatOptions,
  lang?: Lang,
): string {
  const locale = getLangInfo(lang ?? currentLang).locale;
  const key = cacheKey(locale, opts ?? {});
  let fmt = dateFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, opts);
    dateFormatCache.set(key, fmt);
  }
  return fmt.format(typeof value === 'number' ? new Date(value) : value);
}

export function formatNumber(
  value: number,
  opts?: Intl.NumberFormatOptions,
  lang?: Lang,
): string {
  const locale = getLangInfo(lang ?? currentLang).locale;
  const key = cacheKey(locale, opts ?? {});
  let fmt = numberFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, opts);
    numberFormatCache.set(key, fmt);
  }
  return fmt.format(value);
}

export function plural(
  count: number,
  forms: { zero?: string; one: string; two?: string; few?: string; many?: string; other: string },
  lang?: Lang,
): string {
  const locale = getLangInfo(lang ?? currentLang).locale;
  let pr = pluralRulesCache.get(locale);
  if (!pr) {
    pr = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, pr);
  }
  const rule = pr.select(count);
  return forms[rule as keyof typeof forms] ?? forms.other;
}

// ─────────────────────────────────────────────────────────────────────────────
// React context
// ─────────────────────────────────────────────────────────────────────────────

interface LangContextValue {
  lang: Lang;
  t: (key: string, params?: TranslationParams) => string;
  setLang: (lang: Lang) => void;
  isRTL: (lang?: Lang) => boolean;
  getLangInfo: (lang?: Lang) => LangInfo;
}

const LangContext = createContext<LangContextValue | null>(null);

/** Provider that holds the active language and re-renders consumers on change. */
export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(currentLang);

  const handleSetLang = useCallback((next: Lang) => {
    setLang(next);
    setLangState(next);
  }, []);

  // Apply direction on mount so the initial language is reflected immediately.
  useEffect(() => {
    applyDirection(lang);
  }, [lang]);

  const value = useMemo<LangContextValue>(
    () => ({
      lang,
      t: (key, params) => t(key, params),
      setLang: handleSetLang,
      isRTL: (l?: Lang) => isRTL(l ?? lang),
      getLangInfo: (l?: Lang) => getLangInfo(l ?? lang),
    }),
    [lang, handleSetLang],
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangContextValue {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error('useLang must be used inside <LangProvider>');
  return ctx;
}
