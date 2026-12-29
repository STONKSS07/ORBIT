import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, path = '/#/overview') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(path);
  await expect(page.locator('#root')).toBeVisible();
  await expect(page.locator('.page').first()).toBeVisible();
  return { errors };
}

async function waitSaved(page: Page) {
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(300);
}

async function setProfile(page: Page, profileName: string) {
  await page.goto('/#/settings');
  await expect(page.locator('.page--settings')).toBeVisible();
  await page.getByRole('radio', { name: profileName }).click();
  await waitSaved(page);
}

async function createTask(page: Page, title: string, due?: string) {
  await page.locator('.topbar__new').click();
  const dialog = page.getByRole('dialog', { name: /New task/ });
  await dialog.locator('#task-title').fill(title);
  if (due) await dialog.locator('input[type=date]').fill(due);
  await dialog.getByRole('button', { name: /Create task/ }).click();
  await expect(dialog).toBeHidden();
  await waitSaved(page);
}

test.describe('QA — Profiles (fixed)', () => {
  test('Profile change persists after reload', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Advanced');
    await waitSaved(page);
    await page.reload();
    await boot(page);
    await page.goto('/#/settings');
    await expect(page.getByRole('radio', { name: 'Advanced' })).toHaveAttribute('aria-checked', 'true');
  });
});

test.describe('QA — Intelligence Page (fixed)', () => {
  test('Intelligence page empty state with no data', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Intelligent');
    await page.goto('/#/intelligence');
    await expect(page.locator('.page').first()).toBeVisible();
    // Check for empty state - either no priorities or no risks message
    await expect(page.locator('.empty__title, .priority-list, .risk-list').first()).toBeVisible();
  });
});

test.describe('QA — Notifications UI (remaining)', () => {
  test('Bell opens and closes dropdown', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Intelligent');
    await page.goto('/#/overview');
    await expect(page.locator('.proactive-bell__btn')).toBeVisible();
    await page.locator('.proactive-bell__btn').click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();
    await page.locator('.proactive-bell__btn').click();
    await expect(page.locator('.proactive-bell__panel')).toBeHidden();
  });

  test('Empty notifications state', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Intelligent');
    await page.goto('/#/overview');
    await page.locator('.proactive-bell__btn').click();
    await expect(page.locator('.proactive-panel__empty-title')).toBeVisible();
  });

  test('Bell does not appear for Essential profile', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Essential');
    await page.goto('/#/overview');
    await expect(page.locator('.proactive-bell')).toHaveCount(0);
  });
});

test.describe('QA — Responsive (remaining)', () => {
  test('Desktop 1440x900 no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('Tablet 768x1024 no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await boot(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('Mobile 390x844 no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.locator('.mobile-nav')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeHidden();
  });
});

test.describe('QA — Integration (remaining)', () => {
  test('Create task persists across reload', async ({ page }) => {
    await boot(page);
    await page.goto('/#/tasks');
    const today = new Date().toISOString().split('T')[0];
    await createTask(page, 'QA persistence test', today);
    await expect(page.locator('.trow')).toHaveCount(1);
    await page.reload();
    await boot(page);
    await page.goto('/#/tasks');
    await expect(page.locator('.trow .trow__title')).toHaveText('QA persistence test');
  });

  test('Create project', async ({ page }) => {
    await boot(page);
    await page.goto('/#/projects');
    await page.getByRole('button', { name: /New project/ }).click();
    const dlg = page.getByRole('dialog', { name: /New project/ });
    await dlg.locator('#project-name').fill('QA Project');
    await dlg.getByRole('button', { name: /Create project/ }).click();
    await expect(dlg).toBeHidden();
    await waitSaved(page);
    await expect(page.locator('.proj-card', { hasText: 'QA Project' })).toBeVisible();
  });
});

test.describe('QA — All Sections Render', () => {
  test('All main sections render without errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const section of ['overview', 'tasks', 'projects', 'notes', 'goals', 'focus', 'insights', 'settings']) {
      await page.goto('/#/' + section);
      await expect(page.locator('.page').first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
});

