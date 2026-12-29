import { test, expect } from '@playwright/test';

const LANGUAGES = [
  { code: 'pt-MZ' as const, name: 'Português', label: 'Português' },
  { code: 'en' as const, name: 'English', label: 'English' },
];

const PAGES = [
  { path: '/#/overview', name: 'Overview' },
  { path: '/#/tasks', name: 'Tasks' },
  { path: '/#/projects', name: 'Projects' },
  { path: '/#/notes', name: 'Notes' },
  { path: '/#/goals', name: 'Goals' },
  { path: '/#/focus', name: 'Focus' },
  { path: '/#/insights', name: 'Insights' },
  { path: '/#/intelligence', name: 'Intelligence' },
  { path: '/#/settings', name: 'Settings' },
];

test.describe('i18n Visual Validation — English and Portuguese', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.boot')).toBeHidden({ timeout: 15000 });
    await expect(page.locator('.page').first()).toBeVisible({ timeout: 15000 });
  });

  for (const lang of LANGUAGES) {
    test(`${lang.name}: applies across pages and persists after reload`, async ({ page }) => {
      await page.goto('/#/settings');
      await expect(page.locator('.page--settings')).toBeVisible({ timeout: 5000 });
      await page.getByRole('radio', { name: lang.label }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', lang.code);
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

      await page.screenshot({
        path: `artifacts/qa/orbit-i18n-final-hardening/screenshots/${lang.code}-settings.png`,
        fullPage: true,
      });

      for (const pageInfo of PAGES) {
        await page.goto(pageInfo.path);
        await expect(page.locator('.page').first()).toBeVisible({ timeout: 5000 });
        await expect(page.locator('h1.page-title')).toBeVisible({ timeout: 5000 });
        await expect(page.locator('html')).toHaveAttribute('lang', lang.code);
        await page.screenshot({
          path: `artifacts/qa/orbit-i18n-final-hardening/screenshots/${lang.code}-${pageInfo.name.toLowerCase()}.png`,
          fullPage: true,
        });
      }

      await page.reload();
      await expect(page.locator('.boot')).toBeHidden({ timeout: 15000 });
      await expect(page.locator('html')).toHaveAttribute('lang', lang.code);
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
      await expect(page.locator('.page').first()).toBeVisible({ timeout: 5000 });
    });
  }
});
