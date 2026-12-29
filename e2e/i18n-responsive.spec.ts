import { test, expect } from '@playwright/test';

// Responsividade dos dois idiomas suportados em Desktop, Tablet e Mobile.
const LANGUAGES = ['pt-MZ', 'en'] as const;
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

test.describe('i18n Responsividade — 2 idiomas × 3 viewports', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.boot')).toBeHidden({ timeout: 15000 });
    await expect(page.locator('.page').first()).toBeVisible({ timeout: 15000 });
  });

  for (const lang of LANGUAGES) {
    for (const viewport of VIEWPORTS) {
      test(`${lang} @ ${viewport.name}: no horizontal overflow`, async ({ page }) => {
        test.slow();
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto('/#/settings');
        await expect(page.locator('.page--settings')).toBeVisible({ timeout: 5000 });
        await page.getByRole('radio', { name: lang === 'en' ? 'English' : 'Português' }).click();
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

        await page.goto('/#/overview');
        await expect(page.locator('.page').first()).toBeVisible({ timeout: 5000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(overflow).toBe(false);

        await page.screenshot({
          path: `artifacts/qa/orbit-i18n-final-hardening/screenshots/resp-${lang}-${viewport.name}-overview.png`,
          fullPage: true,
        });
      });
    }
  }
});
