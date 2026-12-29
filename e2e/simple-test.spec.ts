import { expect, test, type Page } from '@playwright/test';

test('simple test', async ({ page }) => {
  await page.goto('/#/overview');
  await expect(page.locator('.page').first()).toBeVisible();
});
