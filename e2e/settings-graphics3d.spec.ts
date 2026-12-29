import { expect, test } from '@playwright/test';

async function openSettings(page, lang = 'en') {
  await page.goto('/#/settings');
  await expect(page.locator('.page--settings')).toBeVisible();
  await page.getByRole('radio', { name: lang === 'pt-MZ' ? 'Português' : 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('.save')).toBeVisible();
  await page.waitForTimeout(250);
}

test.describe('Advanced graphics settings', () => {
  test('desktop: section is at the end of Settings with all controls', async ({ page }) => {
    await openSettings(page);

    const panel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
    await expect(panel).toBeVisible();

    // All five controls present
    await expect(panel.getByRole('switch', { name: 'Enable 3D rendering' })).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Auto-rotate' })).toBeVisible();
    await expect(panel.getByRole('radiogroup', { name: 'Graphics quality' })).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Suspend when offscreen' })).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Adaptive limits' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Restore default graphics settings' })).toBeVisible();
  });

  test('3D enabled by default', async ({ page }) => {
    await openSettings(page);

    const panel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
    await expect(panel.getByRole('switch', { name: 'Enable 3D rendering' })).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByRole('switch', { name: 'Auto-rotate' })).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByRole('switch', { name: 'Suspend when offscreen' })).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByRole('switch', { name: 'Adaptive limits' })).toHaveAttribute('aria-checked', 'true');
  });

  test('quality segmented shows three options', async ({ page }) => {
    await openSettings(page);

    const panel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
    const seg = panel.getByRole('radiogroup', { name: 'Graphics quality' });
    await expect(seg.getByRole('radio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true');
    await expect(seg.getByRole('radio', { name: 'Economy' })).toBeVisible();
    await expect(seg.getByRole('radio', { name: 'Balanced' })).toBeVisible();
  });

  test('disabling 3D disables dependent controls', async ({ page }) => {
    await openSettings(page);

    const panel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });

    await panel.getByRole('switch', { name: 'Enable 3D rendering' }).click();
    await expect(panel.getByRole('switch', { name: 'Enable 3D rendering' })).toHaveAttribute('aria-checked', 'false');
    await expect(panel.getByRole('switch', { name: 'Auto-rotate' })).toBeDisabled();
    await expect(panel.getByRole('switch', { name: 'Suspend when offscreen' })).toBeDisabled();
    await expect(panel.getByRole('switch', { name: 'Adaptive limits' })).toBeDisabled();
  });

  test('changing quality persists after reload', async ({ page }) => {
    await openSettings(page);

    const panel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
    await panel.getByRole('radio', { name: 'Economy' }).click();
    await expect(page.locator('.save')).toBeVisible();
    await page.waitForTimeout(250);

    await page.reload();
    await openSettings(page);

    const panel2 = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
    await expect(panel2.getByRole('radio', { name: 'Economy' })).toHaveAttribute('aria-checked', 'true');
  });

  test('restore defaults button resets all graphics settings', async ({ page }) => {
    await openSettings(page);

    const panel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });

    // Change some settings
    await panel.getByRole('switch', { name: 'Auto-rotate' }).click();
    await panel.getByRole('radio', { name: 'Economy' }).click();

    // Restore defaults
    await panel.getByRole('button', { name: 'Restore default graphics settings' }).click();
    await expect(page.locator('.save')).toBeVisible();
    await page.waitForTimeout(250);

    await expect(panel.getByRole('switch', { name: 'Auto-rotate' })).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByRole('radio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true');
  });

  test('translations: Portuguese and English', async ({ page }) => {
    await openSettings(page, 'pt-MZ');

    const panel = page.locator('.settings-panel').filter({ hasText: 'Configurações gráficas avançadas' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Ativar renderização 3D' })).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Rotação automática' })).toBeVisible();
    await expect(panel.getByRole('radiogroup', { name: 'Qualidade gráfica' })).toBeVisible();
    await expect(panel.getByRole('radio', { name: 'Automática' })).toBeVisible();
    await expect(panel.getByRole('radio', { name: 'Económica' })).toBeVisible();
    await expect(panel.getByRole('radio', { name: 'Equilibrada' })).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Suspender fora da área visível' })).toBeVisible();
    await expect(panel.getByRole('switch', { name: 'Limites adaptativos' })).toBeVisible();

    // Back to English
    await page.getByRole('radio', { name: 'English' }).click();
    await expect(page.locator('.save')).toBeVisible();
    await page.waitForTimeout(250);

    const enPanel = page.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
    await expect(enPanel.getByRole('switch', { name: 'Enable 3D rendering' })).toBeVisible();
  });

  test('Portuguese layout and graphics settings persist', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await openSettings(page, 'pt-MZ');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-MZ');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    const panel = page.locator('.settings-panel').filter({ hasText: 'Configurações gráficas avançadas' });
    const enabled = panel.getByRole('switch', { name: 'Ativar renderização 3D' });
    await expect(enabled).toBeVisible();
    await enabled.click();
    await expect(enabled).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('.save')).toBeVisible();
    await page.waitForTimeout(250);

    await page.reload();
    await openSettings(page, 'pt-MZ');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    const panelAfterReload = page.locator('.settings-panel').filter({ hasText: 'Configurações gráficas avançadas' });
    await expect(panelAfterReload.getByRole('switch', { name: 'Ativar renderização 3D' })).toHaveAttribute('aria-checked', 'false');

    expect(errors).toEqual([]);
  });
});
