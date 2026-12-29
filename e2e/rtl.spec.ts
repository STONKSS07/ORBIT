import { expect, test, type Page } from '@playwright/test';

async function selectLanguage(page: Page, code: 'en' | 'pt-MZ') {
  await page.goto('/#/settings');
  await expect(page.locator('.page--settings')).toBeVisible();
  await page.getByRole('radio', { name: code === 'en' ? 'English' : 'Português' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', code);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('.save')).toBeVisible();
  await page.waitForTimeout(250);
}

test('language selector exposes only English and Portuguese side by side', async ({ page }) => {
  await page.goto('/#/settings');
  const group = page.getByRole('radiogroup', { name: 'Idioma' });
  await expect(group).toBeVisible();
  await expect(group.getByRole('radio')).toHaveCount(2);
  await expect(group.getByRole('radio', { name: 'English' })).toBeVisible();
  await expect(group.getByRole('radio', { name: 'Português' })).toBeVisible();
});

test('Portuguese keeps LTR layout across every section', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await selectLanguage(page, 'pt-MZ');
  for (const section of ['overview', 'tasks', 'projects', 'notes', 'goals', 'focus', 'insights', 'settings']) {
    await page.goto(`/#/${section}`);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-MZ');
    await expect(page.locator('.page').first()).toBeVisible();
  }

  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.palette__input')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/#/tasks');
  await page.locator('.topbar__new').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('language preference persists after reload', async ({ page }) => {
  await selectLanguage(page, 'pt-MZ');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-MZ');
  const group = page.getByRole('radiogroup', { name: 'Idioma' });
  await expect(group.getByRole('radio', { name: 'Português' })).toHaveAttribute('aria-checked', 'true');
});

test('new or existing profiles start in Portuguese and can keep English after an explicit choice', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.page').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-MZ');

  await selectLanguage(page, 'en');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});

test('sidebar labels switch immediately between English and Portuguese', async ({ page }) => {
  await selectLanguage(page, 'en');
  await page.goto('/#/overview');
  await expect(page.locator('.navlink__label', { hasText: 'Overview' })).toBeVisible();
  await expect(page.locator('.navlink__label', { hasText: 'Tasks' })).toBeVisible();

  await selectLanguage(page, 'pt-MZ');
  await page.goto('/#/overview');
  await expect(page.locator('.navlink__label', { hasText: 'Visão Geral' })).toBeVisible();
  await expect(page.locator('.navlink__label', { hasText: 'Tarefas' })).toBeVisible();

  await selectLanguage(page, 'en');
  await page.goto('/#/overview');
  await expect(page.locator('.navlink__label', { hasText: 'Overview' })).toBeVisible();
  await expect(page.locator('.navlink__label', { hasText: 'Tasks' })).toBeVisible();
});
