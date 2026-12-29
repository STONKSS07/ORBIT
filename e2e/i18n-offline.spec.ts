import { test, expect } from '@playwright/test';

// ─────────────────────────────────────────────────────────────────────────────
// Teste Offline Explícito.
// Confirma que, após o carregamento, a aplicação não faz qualquer requisição
// de rede externa (fetch / XHR / WebSocket / axios / APIs de tradução /
// telemetria / serviços cloud). Toda a lógica é local (IndexedDB/localStorage
// + dicionários embutidos + inteligência determinística local).
//
// Limitação documentada: não existe Service Worker nem PWA, pelo que a
// aplicação NÃO consegue iniciar totalmente offline a partir de cache;
// requer o servidor local para servir os bundles iniciais.
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Offline — funcionamento sem rede externa', () => {
  test('não faz requisições externas durante navegação, troca de idioma e operações locais', async ({ page }) => {
    const externalRequests: string[] = [];
    const localhostRequests: string[] = [];

    page.on('request', (request) => {
      const url = request.url();
      try {
        const hostname = new URL(url).hostname;
        if (hostname === 'localhost' || hostname === '127.0.0.1') {
          localhostRequests.push(url);
        } else {
          externalRequests.push(url);
        }
      } catch {
        externalRequests.push(url);
      }
    });

    // 1. Abrir a aplicação (servidor local apenas).
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.boot')).toBeHidden({ timeout: 15000 });
    await expect(page.locator('.page').first()).toBeVisible({ timeout: 15000 });

    // 2. Percorrer páginas.
    for (const path of ['/#/overview', '/#/tasks', '/#/projects', '/#/notes', '/#/goals', '/#/focus', '/#/insights', '/#/intelligence', '/#/settings']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('.page').first()).toBeVisible({ timeout: 5000 });
    }

    // 3. Trocar idioma (operação local, dicionários embutidos).
    await page.getByRole('link', { name: 'Configurações' }).click();
    await expect(page.locator('.page--settings')).toBeVisible({ timeout: 5000 });
    const languageGroup = page.getByRole('radiogroup', { name: 'Idioma' });
    await expect(languageGroup).toBeVisible({ timeout: 5000 });
    await languageGroup.getByRole('radio', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en', { timeout: 5000 });
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr', { timeout: 5000 });
    await page.goto('/#/overview');
    await page.waitForLoadState('networkidle');

    // 4. Abrir e fechar o editor de tarefa (operação local IndexedDB).
    await page.locator('.topbar__new').click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');

    // 5. Continuar operando e confirmar que não surgem requisições externas.
    await page.goto('/#/settings');
    await page.waitForLoadState('networkidle');
    await page.locator('.topbar__new').click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.goto('/#/overview');
    await page.waitForLoadState('networkidle');

    // 6. Verificação final: zero requisições externas observadas.
    expect(externalRequests.length).toBe(0);
    // Deve haver pelo menos requisições locais (bundles do servidor).
    expect(localhostRequests.length).toBeGreaterThan(0);
  });
});
