import { expect, test } from '@playwright/test';

test('mobile: bottom navigation, more sheet, task creation, notes single pane', async ({ page }) => {
  await page.goto('/#/overview');
  await expect(page.locator('.mobile-nav')).toBeVisible();
  await expect(page.locator('.sidebar')).toBeHidden();

  await page.locator('.mobile-nav__item', { hasText: 'Tasks' }).click();
  await expect(page).toHaveURL(/#\/tasks/);

  await page.getByRole('button', { name: 'Create task' }).click();
  await page.locator('#task-title').fill('Mobile task');
  await page.getByRole('button', { name: 'Create task' }).last().click();
  await expect(page.locator('.trow', { hasText: 'Mobile task' })).toBeVisible();

  await page.locator('.mobile-nav__item', { hasText: 'More' }).click();
  await expect(page.locator('.sheet.is-open')).toBeVisible();
  await page.locator('.sheet__link', { hasText: 'Insights' }).click();
  await expect(page).toHaveURL(/#\/insights/);
  await expect(page.locator('.sheet.is-open')).toHaveCount(0);

  await page.locator('.mobile-nav__item', { hasText: 'Notes' }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(page.locator('.notes-side')).toBeHidden();
  await page.getByLabel('Note title').fill('On the go');
  await page.getByLabel('Back to notes list').click();
  await expect(page.locator('.note-item', { hasText: 'On the go' })).toBeVisible();

  for (const s of ['overview', 'tasks', 'projects', 'notes', 'goals', 'focus', 'insights', 'settings']) {
    await page.goto(`/#/${s}`);
    await expect(page.locator('.page').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `horizontal overflow on ${s}`).toBeLessThanOrEqual(0);
  }
});
