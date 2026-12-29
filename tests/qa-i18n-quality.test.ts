import { describe, expect, it } from 'vitest';
import { LANGS } from '../src/lib/i18n';
import { translations as enTranslations } from '../src/lib/i18n/en';
import { translations as ptMZTranslations } from '../src/lib/i18n/pt-MZ';

const DICTS: Record<string, Record<string, string>> = {
  en: enTranslations,
  'pt-MZ': ptMZTranslations,
};

const EN_KEYS = Object.keys(enTranslations);
const properNouns = new Set([
  'IndexedDB', 'localStorage', 'Dismiss notification', 'Skip to content', 'Primary navigation',
  'Daily command dashboard', 'Everything you need to do', 'Multi-step efforts', 'Ideas and references',
  'Measurable ambitions', 'Pomodoro timer', 'Analytics from your data', 'Preferences and data',
  'Command palette', 'Navigate', 'Go to', 'Search tasks, projects, notes, goals — or type a command',
  'navigate', 'select', 'new task · G then letter to jump', '↑ ↓ navigate · ↵ select',
  'Import failed — the file was rejected and nothing was changed.', 'Reset failed',
  'Focus session complete — time for a break.', 'Break over — ready to focus?',
  'Every chart is computed from what you have actually recorded in ORBIT — nothing is estimated or simulated.',
  'Actions you take across ORBIT are logged here.', 'Complete tasks to see your weekly rhythm.',
  'Tasks completed in the last 7 days', 'Dismiss', 'Paused', 'Focus', 'not synced',
  'Local-only', 'Data is stored locally in this browser (IndexedDB). It is not synced between devices or browsers.',
  'Search and commands', 'Primary mobile navigation', 'Your data lives only in this browser.',
  'Analytics', 'Insights',
  'ORBIT v1.0 · Personal Command Center. Local-first, no tracking, no network requests. Feito por STONKSS07. Data schema v1.',
  'Data is stored locally in this browser (IndexedDB). It is not synced to other devices.',
  'Essential', 'Intelligent', 'Advanced', 'Intelligence', 'Contextual',
  'Notes', 'Notifications', 'Archive', 'Pause', 'Performance', 'Stable', 'Date', 'Description',
  'Total sessions', 'Total minutes', 'sessions', '07 · INSIGHTS',
  'Performance Markets', 'Tasks Performance', 'Projects Performance', 'Goals Performance', 'Overall Performance',
  'Period', 'observations', 'observation', '{count} observations', 'Change unavailable', 'Improving', 'Declining',
  'No history available', 'Insufficient history for this period', 'Tracking since {date}',
  'Completion rate', 'Avg. project progress', 'Avg. goal progress', 'Overall score',
  '{count} of 3 dimensions', 'Insufficient data for overall score ({count} of 3 dimensions)',
  '{completed}/{total} tasks completed · {inProgress} in progress',
  '{eligible} projects · {completedTasks}/{totalTasks} tasks done',
  '{count} goals · {completed} completed · {avg}% avg progress',
  'Tasks: {tasks}% · Projects: {projects}% · Goals: {goals}%',
]);

const isFormatOnly = (value: string) =>
  /^[\{\}\w\d\s:,\-.%]+$/.test(value) &&
  (value.includes('{') || /^\d+[dhm]$/.test(value) || value === '%' || value === ':');

describe('ORBIT language configuration', () => {
  it('exposes exactly English and Portuguese', () => {
    expect(LANGS.map((language) => language.code)).toEqual(['en', 'pt-MZ']);
  });

  it('keeps both dictionaries aligned with the English reference', () => {
    for (const dictionary of Object.values(DICTS)) {
      expect(Object.keys(dictionary).sort()).toEqual([...EN_KEYS].sort());
      expect(new Set(Object.keys(dictionary)).size).toBe(EN_KEYS.length);
    }
  });

  it('has no empty or missing translations', () => {
    for (const key of EN_KEYS) {
      expect(enTranslations[key as keyof typeof enTranslations].trim(), `en.${key}`).not.toBe('');
      expect(ptMZTranslations[key as keyof typeof ptMZTranslations].trim(), `pt-MZ.${key}`).not.toBe('');
      expect(ptMZTranslations[key as keyof typeof ptMZTranslations], `pt-MZ.${key}`).not.toBe(key);
    }
  });

  it('has no untranslated English text in Portuguese outside documented shared terms', () => {
    const leaks = EN_KEYS.filter((key) => {
      const portuguese = ptMZTranslations[key as keyof typeof ptMZTranslations];
      const english = enTranslations[key as keyof typeof enTranslations];
      if (portuguese !== english || isFormatOnly(portuguese) || properNouns.has(portuguese)) return false;
      return key !== 'insights.minutesAbbr' || portuguese !== 'm';
    });
    expect(leaks).toEqual([]);
  });

  it('uses left-to-right layout for both supported languages', () => {
    expect(LANGS.every((language) => !language.rtl)).toBe(true);
  });

  it('keeps the exact creator attribution immediately before the data schema sentence', () => {
    expect(ptMZTranslations['settings.aboutText']).toContain('Feito por STONKSS07. Esquema de dados v1.');
    expect(enTranslations['settings.aboutText']).toContain('Feito por STONKSS07. Data schema v1.');
  });
});
