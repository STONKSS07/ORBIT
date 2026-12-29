import { expect, test } from '@playwright/test';

async function openSettings(page, lang: 'en' | 'pt-MZ' = 'en') {
  await page.goto('/#/settings');
  await expect(page.locator('.page--settings')).toBeVisible();
  await page.getByRole('radio', { name: lang === 'en' ? 'English' : 'Português' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
}

test.describe('Operating profile and language settings', () => {
  test('language selector contains two side-by-side options', async ({ page }) => {
    await openSettings(page);
    const group = page.getByRole('radiogroup', { name: 'Language' });
    await expect(group.getByRole('radio')).toHaveCount(2);
    const english = await group.getByRole('radio', { name: 'English' }).boundingBox();
    const portuguese = await group.getByRole('radio', { name: 'Português' }).boundingBox();
    expect(english).not.toBeNull();
    expect(portuguese).not.toBeNull();
    expect(portuguese!.x).toBeGreaterThan(english!.x);
  });

  test('desktop: section is below language and shows the three profiles', async ({ page }) => {
    await openSettings(page);
    const languagePanel = page.locator('.settings-panel').filter({ hasText: 'Language' });
    const profilePanel = page.locator('.settings-panel').filter({ hasText: 'Operating profile' });
    await expect(languagePanel).toBeVisible();
    await expect(profilePanel).toBeVisible();
    const cards = profilePanel.locator('.profile-card');
    await expect(cards).toHaveCount(3);
    const labels = await cards.locator('.profile-card__name').allTextContents();
    expect(labels).toEqual(expect.arrayContaining(['Essential', 'Intelligent', 'Advanced']));
    await expect(profilePanel.locator('.profile-card.is-active .profile-card__name')).toHaveText('Essential');
    await expect(profilePanel.locator('.profile-grid')).toHaveCSS(
      'grid-template-columns',
      /^\d+(\.\d+)?px \d+(\.\d+)?px \d+(\.\d+)?px$/,
    );
  });

  test('selecting profiles persists after reload', async ({ page }) => {
    await openSettings(page);
    const profilePanel = page.locator('.settings-panel').filter({ hasText: 'Operating profile' });
    await profilePanel.getByRole('radio', { name: 'Intelligent' }).click();
    await expect(profilePanel.locator('.profile-card.is-active .profile-card__name')).toHaveText('Intelligent');
    await profilePanel.getByRole('radio', { name: 'Advanced' }).click();
    await expect(profilePanel.locator('.profile-card.is-active .profile-card__name')).toHaveText('Advanced');
    await expect(page.locator('.save')).toContainText('Saved locally');
    await page.waitForTimeout(250);
    await page.reload();
    await openSettings(page);
    const reloaded = page.locator('.settings-panel').filter({ hasText: 'Operating profile' });
    await expect(reloaded.locator('.profile-card.is-active .profile-card__name')).toHaveText('Advanced');
  });

  test('tablet: profile cards display in two columns', async ({ page }) => {
    await openSettings(page);
    await page.setViewportSize({ width: 860, height: 900 });
    const grid = page.locator('.settings-panel').filter({ hasText: 'Operating profile' }).locator('.profile-grid');
    await expect(grid).toHaveCSS('grid-template-columns', /^\d+(\.\d+)?px \d+(\.\d+)?px$/);
  });

  test('mobile: profile cards stack without horizontal scrolling', async ({ page }) => {
    await openSettings(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const grid = page.locator('.settings-panel').filter({ hasText: 'Operating profile' }).locator('.profile-grid');
    await expect(grid).toHaveCSS('grid-template-columns', /^\d+(\.\d+)?px$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test('Portuguese and English translations work and switch immediately', async ({ page }) => {
    await openSettings(page, 'pt-MZ');
    const ptPanel = page.locator('.settings-panel').filter({ hasText: 'Perfil de funcionamento' });
    await expect(ptPanel.locator('p.profile-desc')).toContainText('Escolhe como pretendes utilizar o ORBIT');
    const ptLabels = await ptPanel.locator('.profile-card__name').allTextContents();
    expect(ptLabels).toEqual(expect.arrayContaining(['Essencial', 'Inteligente', 'Avançado']));
    await page.getByRole('radio', { name: 'English' }).click();
    const enPanel = page.locator('.settings-panel').filter({ hasText: 'Operating profile' });
    await expect(enPanel.locator('p.profile-desc')).toContainText('Choose how you want to use ORBIT');
    const enLabels = await enPanel.locator('.profile-card__name').allTextContents();
    expect(enLabels).toEqual(expect.arrayContaining(['Essential', 'Intelligent', 'Advanced']));
  });

  test('Portuguese language and profile persist after reload with LTR layout', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openSettings(page, 'pt-MZ');
    const panel = page.locator('.settings-panel').filter({ hasText: 'Perfil de funcionamento' });
    await panel.getByRole('radio', { name: 'Avançado' }).click();
    await expect(panel.locator('.profile-card.is-active .profile-card__name')).toHaveText('Avançado');
    await expect(page.locator('.save')).toBeVisible();
    await page.waitForTimeout(250);
    await page.reload();
    await openSettings(page, 'pt-MZ');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    const reloaded = page.locator('.settings-panel').filter({ hasText: 'Perfil de funcionamento' });
    await expect(reloaded.locator('.profile-card.is-active .profile-card__name')).toHaveText('Avançado');
    expect(errors).toEqual([]);
  });
});
