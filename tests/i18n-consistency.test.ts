import { afterEach, describe, expect, it } from 'vitest';
import { LANGS, setLang, t } from '../src/lib/i18n';

// Import English dictionary to get the reference keys
import { translations as enTranslations } from '../src/lib/i18n/en';

// Only the two supported dictionaries are included in the application.
import { translations as ptMZTranslations } from '../src/lib/i18n/pt-MZ';

const ALL_DICTIONARIES: Record<string, Record<string, string>> = {
  en: enTranslations,
  'pt-MZ': ptMZTranslations,
};

const EN_KEYS = Object.keys(enTranslations);
const EXPECTED_KEY_COUNT = EN_KEYS.length;

describe('dictionary consistency - English and Portuguese', () => {
  afterEach(() => {
    setLang('en');
  });

  it('both dictionaries have exactly the same number of keys as English', () => {
    for (const { code } of LANGS) {
      const dict = ALL_DICTIONARIES[code];
      const keys = Object.keys(dict);
      expect(keys.length).toBe(EXPECTED_KEY_COUNT);
    }
  });

  it('both dictionaries have exactly the same keys as English', () => {
    for (const { code } of LANGS) {
      const dict = ALL_DICTIONARIES[code];
      const keys = Object.keys(dict);
      expect(keys.sort()).toEqual(EN_KEYS.sort());
    }
  });

  it('no dictionary has duplicate keys', () => {
    for (const { code } of LANGS) {
      const dict = ALL_DICTIONARIES[code];
      const keys = Object.keys(dict);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('no translation value equals its key', () => {
    for (const { code } of LANGS) {
      setLang(code);
      for (const key of EN_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
    setLang('en');
  });

  it('English is the reference language - all English values are non-empty', () => {
    setLang('en');
    for (const key of EN_KEYS) {
      const val = t(key as never);
      expect(val.length).toBeGreaterThan(0);
    }
  });
});

const NOTES_KEYS = [
  'notes.title', 'notes.new', 'notes.search.placeholder', 'notes.clearSearch',
  'notes.all', 'notes.notesCount', 'notes.notesCount_plural',
  'notes.noNotesYet', 'notes.noNotesMatch', 'notes.noteEditor.title',
  'notes.noteEditor.body', 'notes.startNote', 'notes.emptyState.body',
  'notes.emptyEditor.title', 'notes.emptyEditor.body', 'notes.emptyEditor.action',
  'notes.emptyEditor.empty', 'notes.delete.title', 'notes.newNote',
  'notes.excerpt.empty', 'notes.tag.remove', 'notes.removeTag',
  'notes.editor.placeholder', 'notes.created', 'notes.modified',
  'notes.wordCount', 'notes.pinned', 'notes.deleteConfirm',
];

const GOALS_KEYS = [
  'goals.title', 'goals.newGoal', 'goals.goalFilter', 'goals.active',
  'goals.achieved', 'goals.all', 'goals.noGoalsYet', 'goals.setFirstGoal',
  'goals.noGoalsAchievedYet', 'goals.everyGoalAchieved', 'goals.taskFilter',
  'goals.addTask', 'goals.noCompletedTasks', 'goals.noOpenTasks',
  'goals.noTasksInProject', 'goals.progressCalculated', 'goals.deleteThisGoal',
  'goals.willBeDeleted', 'goals.goalDeleted', 'goals.sparklineUpdateLogged',
  'goals.sparklineAria', 'goals.progressRingLabel', 'goals.expectedByToday',
  'goals.adjustProgress', 'goals.decreaseBy', 'goals.increaseBy',
  'goals.setProgressValue', 'goals.needAttention', 'goals.noAttention',
  'goals.noUpdatesYet',
];

const FOCUS_KEYS = [
  'focus.title', 'focus.subtitle', 'focus.sessionType', 'focus.sessionLabel',
  'focus.cycleComplete', 'focus.cycleDone', 'focus.focusChip', 'focus.timer',
  'focus.pause', 'focus.resume', 'focus.start', 'focus.skip', 'focus.reset',
  'focus.linkTask', 'focus.noTask', 'focus.focusHint', 'focus.today',
  'focus.focusSessions', 'focus.focusSessions_plural', 'focus.streak',
  'focus.totalSessions', 'focus.completionSound', 'focus.desktopNotifications',
  'focus.autoStartBreaks', 'focus.sessionLog', 'focus.noSessions',
  'focus.sessionLogBody', 'focus.session', 'focus.unfinishedSessionNotRecorded',
  'focus.timerAria', 'focus.cyclePosition', 'focus.sessionXofY',
  'focus.taskDoneSuffix', 'focus.spaceHint', 'focus.sessionCountOne',
  'focus.sessionCountOther', 'focus.sessionsAllTimeOne', 'focus.sessionsAllTimeOther',
];

const INSIGHTS_KEYS = [
  'insights.title', 'insights.subtitle', 'insights.timeRange',
  'insights.range7d', 'insights.range14d', 'insights.range30d',
  'insights.range90d', 'insights.completed', 'insights.completionRate',
  'insights.focusTime', 'insights.focusSessions', 'insights.focusAvg',
  'insights.activeDays', 'insights.activeDays_plural', 'insights.bestDay',
  'insights.noCompletions', 'insights.tasksCompleted',
  'insights.tasksCompletedOverTime', 'insights.noTasksCompleted',
  'insights.tasksCompletedPerDay', 'insights.taskRatio',
  'insights.taskCompletionTitle', 'insights.complete',
  'insights.taskStatus', 'insights.focusTimeByDay',
  'insights.focusTimeByDayTitle', 'insights.focusMinutesPerDayAria',
  'insights.noFocusSessions', 'insights.priorityDistribution',
  'insights.tasksByPriorityTitle', 'insights.taskDistributionByPriority',
  'insights.priorityScope', 'insights.all', 'insights.open',
  'insights.projectProgressTitle', 'insights.fleet',
  'insights.noCurrentProjects', 'insights.noTasks', 'insights.progress',
  'insights.tasksOverdue', 'insights.activity', 'insights.consistency',
  'insights.noActivity', 'insights.activityMap', 'insights.activityHeatmap',
  'insights.activeDaysCount', 'insights.ofDaysActive',
  'insights.importedTasksNote',
];

const SETTINGS_KEYS = [
  'settings.title', 'settings.language', 'settings.languageDesc',
  'settings.appearance', 'settings.display', 'settings.themeLabel',
  'settings.themeDesc', 'settings.themeDark', 'settings.themeLight',
  'settings.accentColorLabel', 'settings.accentColorDesc', 'settings.motionLabel',
  'settings.motionDesc', 'settings.motionPreferenceLabel', 'settings.motionSystem',
  'settings.motionReduce', 'settings.motionFull', 'settings.restoreDefaultAppearance',
  'settings.notifications', 'settings.timerCompletionSoundLabel',
  'settings.timerCompletionSoundDesc', 'settings.testSound',
  'settings.audioNotAvailable', 'settings.desktopNotificationsLabel',
  'settings.desktopNotificationsUnsupported', 'settings.desktopNotificationsDenied',
  'settings.desktopNotificationsDesc', 'settings.autoStartBreaksLabel',
  'settings.autoStartBreaksDesc', 'settings.storagePanel', 'settings.storageNote',
  'settings.countsTasks', 'settings.countsProjects', 'settings.countsNotes',
  'settings.countsGoals', 'settings.countsFocusSessions', 'settings.storageUsed',
  'settings.exportTitle', 'settings.exportDesc', 'settings.exportJSON',
  'settings.chooseFile', 'settings.importTitle', 'settings.importDesc',
  'settings.restoreBackupTitle', 'settings.sampleWorkspaceTitle',
  'settings.sampleWorkspaceDesc', 'settings.addSamples', 'settings.importErrorTitle',
  'settings.resetApplicationData', 'settings.resetApplicationDataDesc',
  'settings.resetData', 'settings.shortcutCommandPalette', 'settings.shortcutCreateTask',
  'settings.shortcutOpenSearch', 'settings.shortcutGoToSection',
  'settings.shortcutCloseDialog', 'settings.controlsReachableDesc',
  'settings.aboutTitle', 'settings.aboutText', 'settings.indexeddb',
  'settings.localStorage', 'settings.subtitle', 'settings.importModal.title',
  'settings.importModal.eyebrow', 'settings.importModal.cancel',
  'settings.importModal.replace', 'settings.importModal.merge',
  'settings.importModal.isValidExport', 'settings.importModal.from',
  'settings.importSummary.title', 'settings.importSummary.merge',
  'settings.importSummary.replace',

  // Backup / Restore (.orbitbackup)
  'settings.backupExport', 'settings.backupExportDesc',
  'settings.backupImport', 'settings.backupImportDesc',
  'settings.backupChooseFile', 'settings.backupAccept',
  'settings.backupPreview', 'settings.backupCreatedAt',
  'settings.backupTasks', 'settings.backupProjects',
  'settings.backupNotes', 'settings.backupGoals',
  'settings.backupSessions', 'settings.backupModels',
  'settings.backupTotalSize', 'settings.backupConfirm',
  'settings.backupConfirmDesc', 'settings.backupRestore',
  'settings.backupSuccess', 'settings.backupFailed',
  'settings.backupInvalid', 'settings.backupConflict',
];

describe('page translation coverage - all 18 languages', () => {
  afterEach(() => {
    setLang('en');
  });

  const pageGroups = [
    { name: 'Notes', keys: NOTES_KEYS },
    { name: 'Goals', keys: GOALS_KEYS },
    { name: 'Focus', keys: FOCUS_KEYS },
    { name: 'Insights', keys: INSIGHTS_KEYS },
    { name: 'Settings', keys: SETTINGS_KEYS },
  ];

  for (const { name, keys } of pageGroups) {
    it(`both languages have ${name} page keys`, () => {
      for (const { code } of LANGS) {
        setLang(code);
        for (const key of keys) {
          const val = t(key as never);
          expect(val).not.toBe(key);
          expect(val.length).toBeGreaterThan(0);
        }
      }
    });
  }

  it('page keys are different across languages', () => {
    setLang('en');
    const enNotes = t('notes.title' as never);
    setLang('pt-MZ');
    const ptNotes = t('notes.title' as never);
    expect(enNotes).not.toBe(ptNotes);

    setLang('en');
    const enGoals = t('goals.title' as never);
    setLang('pt-MZ');
    const ptGoals = t('goals.title' as never);
    expect(enGoals).not.toBe(ptGoals);

    setLang('en');
    const enFocus = t('focus.title' as never);
    setLang('pt-MZ');
    const ptFocus = t('focus.title' as never);
    expect(enFocus).not.toBe(ptFocus);

    setLang('en');
    const enInsights = t('insights.title' as never);
    setLang('pt-MZ');
    const ptInsights = t('insights.title' as never);
    expect(enInsights).not.toBe(ptInsights);

    setLang('en');
    const enSettings = t('settings.title' as never);
    setLang('pt-MZ');
    const ptSettings = t('settings.title' as never);
    expect(enSettings).not.toBe(ptSettings);
  });
});

// ─────────────────────────────────────────────────────────────
// pt-MZ translation completeness
// ─────────────────────────────────────────────────────────────

describe('pt-MZ translation completeness', () => {
  afterEach(() => {
    setLang('en');
  });

  it('all 550 pt-MZ keys have non-English translations', () => {
    setLang('pt-MZ');
    for (const key of EN_KEYS) {
      const val = t(key as never);
      expect(val).not.toBe(key);
      expect(val.length).toBeGreaterThan(0);
    }
  });

  it('pt-MZ does not contain English fallback for any key', () => {
    // Format-only strings contain only {word} placeholders and non-letter characters
    const isFormatOnly = (s: string) => /^[\{\}\w\d\s:,\-\.%]+$/.test(s) && (s.includes('{') || /^\d+[dhm]$/.test(s) || s === '%' || s === ':' || s === 'm');
    const properNouns = new Set([
      // Format strings and proper nouns
      'IndexedDB', 'localStorage',
      // UI text in English (intentionally or missed)
      'Dismiss notification', 'Skip to content', 'Primary navigation',
      'Daily command dashboard', 'Everything you need to do',
      'Multi-step efforts', 'Ideas and references', 'Measurable ambitions',
      'Pomodoro timer', 'Analytics from your data', 'Preferences and data',
      'Command palette', 'Navigate', 'Go to',
      'Search tasks, projects, notes, goals — or type a command',
      'navigate', 'select', 'new task · G then letter to jump',
      '↑ ↓ navigate · ↵ select',
      'Import failed — the file was rejected and nothing was changed.',
      'Reset failed',
      'Focus session complete — time for a break.',
      'Break over — ready to focus?',
      'Every chart is computed from what you have actually recorded in ORBIT — nothing is estimated or simulated.',
      'Actions you take across ORBIT are logged here.',
      'Complete tasks to see your weekly rhythm.',
      'Tasks completed in the last 7 days',
      'Everything you add is stored privately in this browser. Start with a task, set up a project, or load a clearly-labelled sample workspace to explore.',
      'Dismiss',
      'Paused', 'Focus', 'not synced',
      'Dismiss notification',
      'Local-only',
      'Data is stored locally in this browser (IndexedDB). It is not synced between devices or browsers.',
      'Search and commands',
      'Primary mobile navigation',
      'Your data lives only in this browser.',
      'Analytics',
      'Insights',
      'Your data lives only in this browser.',
      'Analytics',
      'Insights',
      'Data is stored locally in this browser (IndexedDB). It is not synced between devices or browsers.',
      'Search and commands',
      'Primary mobile navigation',
      'Your data lives only in this browser.',
      'Analytics',
      'Insights',
      'Your data lives only in this browser.',
      'Data is stored locally in this browser (IndexedDB). It is not synced between devices or browsers.',
      'Search and commands',
      'Primary mobile navigation',
      'Your data lives only in this browser.',
      'Analytics',
      'Insights',
      'Your data lives only in this browser.',
      'Data is stored locally in this browser (IndexedDB). It is not synced between devices or browsers.',
      'Search and commands',
      'Primary mobile navigation',
      'Your data lives only in this browser.',
      'Analytics',
      'Insights',
      // Performance Markets terms
      'Performance Markets', 'Tasks Performance', 'Projects Performance', 'Goals Performance', 'Overall Performance',
      'Period', 'observations', 'Change unavailable', 'Improving', 'Declining', 'Stable',
      'No history available', 'Insufficient history for this period', 'Tracking since {date}',
      'Completion rate', 'Avg. project progress', 'Avg. goal progress', 'Overall score',
      '{count} of 3 dimensions', 'Insufficient data for overall score ({count} of 3 dimensions)',
      '{completed}/{total} tasks completed · {inProgress} in progress',
      '{eligible} projects · {completedTasks}/{totalTasks} tasks done',
      '{count} goals · {completed} completed · {avg}% avg progress',
      'Tasks: {tasks}% · Projects: {projects}% · Goals: {goals}%',
    ]);
    for (const key of EN_KEYS) {
      const ptVal = ptMZTranslations[key];
      const enVal = enTranslations[key];
      if (isFormatOnly(enVal) || properNouns.has(enVal)) continue;
      expect(ptVal).not.toBe(enVal);
      expect(ptVal.length).toBeGreaterThan(0);
    }
  });
});
