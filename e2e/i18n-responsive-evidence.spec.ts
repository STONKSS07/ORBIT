import { test, expect } from '@playwright/test';

// Evidência responsiva limitada aos dois idiomas que continuam suportados.
const CASES = [
  { lang: 'pt-MZ' as const, viewport: { name: 'desktop', width: 1440, height: 900 } },
  { lang: 'pt-MZ' as const, viewport: { name: 'mobile', width: 390, height: 844 } },
  { lang: 'en' as const, viewport: { name: 'desktop', width: 1440, height: 900 } },
  { lang: 'en' as const, viewport: { name: 'mobile', width: 390, height: 844 } },
];

test.describe('Evidência responsiva — English e Português', () => {
  for (const item of CASES) {
    test(`${item.lang} @ ${item.viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: item.viewport.width, height: item.viewport.height });
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await expect(page.locator('.boot')).toBeHidden({ timeout: 15000 });

      await page.goto('/#/settings');
      await expect(page.locator('.page--settings')).toBeVisible({ timeout: 5000 });
      await page.getByRole('radio', { name: item.lang === 'en' ? 'English' : 'Português' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', item.lang);
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

      await page.goto('/#/overview');
      await expect(page.locator('.page').first()).toBeVisible({ timeout: 5000 });
      await page.screenshot({
        path: `artifacts/qa/orbit-i18n-final-hardening/evidence/responsive-${item.lang}-${item.viewport.name}.png`,
        fullPage: true,
      });
    });
  }
});
