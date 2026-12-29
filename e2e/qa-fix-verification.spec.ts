import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, path = '/#/overview') {
  const errors: string[] = [];
  const networkRequests: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('ProactiveNotifications') || url.includes('proactive')) {
      networkRequests.push(url);
    }
  });
  await page.goto(path);
  await expect(page.locator('#root')).toBeVisible();
  await expect(page.locator('.page').first()).toBeVisible();
  return { errors, networkRequests };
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

test.describe('Fix 1 — Sino de notificações', () => {
  test.beforeEach(async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Intelligent');
  });

  test('Abrir e fechar painel clicando no sino (toggle)', async ({ page }) => {
    await page.goto('/#/overview');
    const bell = page.locator('.proactive-bell__btn');
    await expect(bell).toBeVisible();

    // Primeiro clique: abre
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();
    await expect(bell).toHaveAttribute('aria-expanded', 'true');

    // Segundo clique: fecha
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeHidden();
    await expect(bell).toHaveAttribute('aria-expanded', 'false');
  });

  test('Abrir, fechar pelo backdrop, abrir novamente', async ({ page }) => {
    await page.goto('/#/overview');
    const bell = page.locator('.proactive-bell__btn');
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();

    // Fechar pelo backdrop
    await page.locator('.proactive-bell__backdrop').click();
    await expect(page.locator('.proactive-bell__panel')).toBeHidden();

    // Abrir novamente
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();
  });

  test('Fechar com tecla Escape', async ({ page }) => {
    await page.goto('/#/overview');
    const bell = page.locator('.proactive-bell__btn');
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('.proactive-bell__panel')).toBeHidden();
    await expect(bell).toHaveAttribute('aria-expanded', 'false');
    await expect(bell).toBeFocused();
  });

  test('Fechar pelo botão X', async ({ page }) => {
    await page.goto('/#/overview');
    const bell = page.locator('.proactive-bell__btn');
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();

    await page.locator('.proactive-bell__panel').getByRole('button', { name: /Close|Fechar/ }).first().click();
    await expect(page.locator('.proactive-bell__panel')).toBeHidden();
  });

  test('Clicar dentro do painel não o fecha', async ({ page }) => {
    await page.goto('/#/overview');
    const bell = page.locator('.proactive-bell__btn');
    await bell.click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();

    // Clicar dentro do conteúdo do painel (não no X, não no backdrop)
    await page.locator('.proactive-panel__title').click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();
  });

  test('Sino ausente no perfil Essential', async ({ page }) => {
    await setProfile(page, 'Essential');
    await page.goto('/#/overview');
    await expect(page.locator('.proactive-bell')).toHaveCount(0);
  });
});

test.describe('Fix 2 — Code splitting (perfil Essential)', () => {
  test('Nenhum chunk ProactiveNotifications carregado no Essential', async ({ page }) => {
    const proactiveRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('ProactiveNotifications') || url.includes('proactive')) {
        proactiveRequests.push(url);
      }
    });

    await boot(page);
    await setProfile(page, 'Essential');
    await page.goto('/#/overview');
    await page.waitForTimeout(3000);

    // Verificar que nenhum chunk proativo foi solicitado
    expect(proactiveRequests).toEqual([]);

    // Verificar que a aplicação funciona normalmente
    await expect(page.locator('#root')).toBeVisible();
    await expect(page.locator('.page').first()).toBeVisible();
    await expect(page.locator('.topbar__crumb')).toContainText('OVERVIEW');
    await expect(page.locator('.proactive-bell')).toHaveCount(0);
  });

  test('Perfil Essential: sem ecrã preto, conteúdo visível', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Essential');
    await page.reload();
    await boot(page);

    const rootText = await page.locator('#root').textContent();
    expect(rootText?.length).toBeGreaterThan(10);
    await expect(page.locator('.page').first()).toBeVisible();
  });

  test('Perfil Intelligent: chunk carregado quando sino é apresentado', async ({ page }) => {
    const proactiveRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('ProactiveNotifications')) {
        proactiveRequests.push(url);
      }
    });

    await boot(page);
    await setProfile(page, 'Intelligent');
    await page.goto('/#/overview');
    await page.waitForTimeout(3000);

    // O chunk deve ser solicitado quando o perfil é Intelligent
    expect(proactiveRequests.length).toBeGreaterThan(0);
    await expect(page.locator('.proactive-bell__btn')).toBeVisible();
  });

  test('Mudança de perfil: Intelligent para Essential remove o sino', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Intelligent');
    await page.goto('/#/overview');
    await expect(page.locator('.proactive-bell__btn')).toBeVisible();

    await setProfile(page, 'Essential');
    await page.reload();
    await boot(page);
    await page.goto('/#/overview');
    await expect(page.locator('.proactive-bell')).toHaveCount(0);
  });

  test('Reload consecutivo não quebra a aplicação', async ({ page }) => {
    await boot(page);
    await setProfile(page, 'Intelligent');
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await boot(page);
      await expect(page.locator('#root')).toBeVisible();
    }
  });
});
