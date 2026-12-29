import { expect, test, type Page } from '@playwright/test';

test.describe('QA Test', () => {
  test('basic load', async ({ page }) => {
    await page.goto('/#/overview');
    await expect(page.locator('.page').first()).toBeVisible();
  });
});
