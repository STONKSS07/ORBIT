import { expect, test, type Page } from '@playwright/test';

const LANGS = [
  { code: 'pt-MZ' as const, name: 'Portuguese' },
  { code: 'en' as const, name: 'English' },
];

const SECTIONS: Array<{ path: string; code: string; key: string }> = [
  { path: '/#/overview', code: '01', key: 'overview.title' },
  { path: '/#/tasks', code: '02', key: 'pages.tasks.title' },
  { path: '/#/projects', code: '03', key: 'pages.projects.title' },
  { path: '/#/notes', code: '04', key: 'pages.notes.title' },
  { path: '/#/goals', code: '05', key: 'pages.goals.title' },
  { path: '/#/focus', code: '06', key: 'pages.focus.title' },
  { path: '/#/insights', code: '07', key: 'pages.insights.title' },
  { path: '/#/settings', code: '08', key: 'pages.settings.title' },
];

const ENGLISH_NAMES: Record<string, string> = {
  'pages.tasks.title': 'TASKS',
  'pages.projects.title': 'PROJECTS',
  'pages.notes.title': 'NOTES',
  'pages.goals.title': 'GOALS',
  'pages.focus.title': 'FOCUS',
  'pages.settings.title': 'SETTINGS',
};

async function selectLanguage(page: Page, code: 'en' | 'pt-MZ') {
  await page.goto('/#/settings');
  await expect(page.locator('.page--settings')).toBeVisible();
  await page.getByRole('radio', { name: code === 'en' ? 'English' : 'Português' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', code);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
}

test.describe('Page header i18n — English and Portuguese', () => {
  for (const lang of LANGS) {
    test.describe(`${lang.name} (${lang.code})`, () => {
      test('headings keep translated labels and section numbers', async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));

        await selectLanguage(page, lang.code);
        for (const section of SECTIONS) {
          await page.goto(section.path);
          const eyebrow = page.locator('.eyebrow').first();
          await expect(eyebrow).toBeVisible();
          const text = (await eyebrow.textContent())?.trim() ?? '';
          if (!text.includes(' · ')) errors.push(`${section.path}: missing separator in "${text}"`);
          if (!text.startsWith(section.code)) errors.push(`${section.path}: missing section number ${section.code} in "${text}"`);

          const englishName = ENGLISH_NAMES[section.key];
          if (lang.code === 'pt-MZ' && englishName && text.toUpperCase().includes(englishName)) {
            errors.push(`${section.path}: English label "${englishName}" remained in Portuguese header`);
          }
        }

        expect(errors).toEqual([]);
      });
    });
  }
});
