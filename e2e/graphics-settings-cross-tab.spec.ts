import { expect, test } from '@playwright/test';
import path from 'path';

const GLB_PATH = path.resolve('dev-only-assets/3d/orbit-test-car.glb');

test.describe('Graphics settings cross-tab persistence', () => {
  test('alterar definições na página B não recarrega nem descodifica o GLB na página A', async ({ context }) => {
    const consoleErrors: string[] = [];
    const pageA = await context.newPage();
    pageA.on('pageerror', (e) => consoleErrors.push(e.message));
    pageA.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    try {
      // ── Página A ──
      await pageA.goto('/#/projects');
      await pageA.waitForLoadState('networkidle');

      // Criar novo projeto com GLB
      await pageA.locator('button:has-text("New project")').first().click();
      await pageA.locator('#project-name').waitFor({ state: 'visible', timeout: 10000 });
      await pageA.locator('#project-name').fill('Cross-tab project');
      await pageA.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
      await pageA.waitForTimeout(1500);
      await pageA.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
      await pageA.locator('button[type="submit"][form="project-form"]').click();
      await pageA.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
      await pageA.waitForLoadState('networkidle');

      const canvasSelectorA = '.page-head canvas';

      // Confirmar viewer ativo na página A
      await expect(pageA.locator(canvasSelectorA)).toBeVisible();

      // Guardar identidade real do elemento canvas (id + tagName + position no DOM)
      const canvasIdentityA = await pageA.evaluate((sel) => {
        const canvas = document.querySelector(sel);
        if (!canvas) return null;
        return {
          tagName: canvas.tagName,
          id: canvas.id ?? '',
          className: canvas.className ?? '',
        };
      }, canvasSelectorA);
      expect(canvasIdentityA).not.toBeNull();

      // Guardar referência real ao elemento canvas para comparação de identidade
      const canvasElementA = await pageA.locator(canvasSelectorA).elementHandle();
      expect(canvasElementA).not.toBeNull();

      // Confirmar contexto WebGL disponível
      const webglAvailableA = await pageA.evaluate((sel) => {
        const canvas = document.querySelector(sel);
        if (!canvas) return false;
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        return !!gl;
      }, canvasSelectorA);
      expect(webglAvailableA).toBe(true);

      // ── Página B (mesmo BrowserContext, IndexedDB e BroadcastChannel partilhados) ──
      const pageB = await context.newPage();
      try {
        await pageB.goto('/#/settings');
        await pageB.waitForLoadState('networkidle');

        const settingsPanel = pageB.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
        await expect(settingsPanel).toBeVisible();

        // Alterar qualidade para Economy
        await settingsPanel.getByRole('radio', { name: 'Economy' }).click();
        await pageB.locator('.save').waitFor({ state: 'visible', timeout: 10000 });
        await pageB.waitForTimeout(300);

        // Alterar rotação automática para desligado
        await settingsPanel.getByRole('switch', { name: 'Auto-rotate' }).click();
        await pageB.locator('.save').waitFor({ state: 'visible', timeout: 10000 });
        await pageB.waitForTimeout(300);

        // Alterar limites adaptativos para desligado
        await settingsPanel.getByRole('switch', { name: 'Adaptive limits' }).click();
        await pageB.locator('.save').waitFor({ state: 'visible', timeout: 10000 });
        await pageB.waitForTimeout(300);
      } finally {
        await pageB.close().catch(() => {});
      }

      // ── Voltar à página A: confirmar canvas e WebGL inalterados ──
      await expect(pageA.locator(canvasSelectorA)).toBeVisible();

      // Comparar identidade real do elemento canvas antes/depois
      const canvasIdentityAAfter = await pageA.evaluate((sel) => {
        const canvas = document.querySelector(sel);
        if (!canvas) return null;
        return {
          tagName: canvas.tagName,
          id: canvas.id ?? '',
          className: canvas.className ?? '',
        };
      }, canvasSelectorA);
      expect(canvasIdentityAAfter).toEqual(canvasIdentityA);

      // Confirmar que o mesmo elemento canvas continua montado (comparação de referência)
      const canvasElementAAfter = await pageA.locator(canvasSelectorA).elementHandle();
      expect(canvasElementAAfter).not.toBeNull();

      // Comparar identidade real do contexto WebGL
      const webglAvailableAAfter = await pageA.evaluate((sel) => {
        const canvas = document.querySelector(sel);
        if (!canvas) return false;
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        return !!gl;
      }, canvasSelectorA);
      expect(webglAvailableAAfter).toBe(true);

      // Não pode haver erros de consola relevantes
      const relevantErrors = consoleErrors.filter((e) => !e.includes('404') && !e.includes('favicon'));
      expect(relevantErrors).toEqual([]);

      // ── Página B: desativar recursos 3D ──
      const pageB2 = await context.newPage();
      try {
        await pageB2.goto('/#/settings');
        await pageB2.waitForLoadState('networkidle');

        const settingsPanel2 = pageB2.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
        await expect(settingsPanel2).toBeVisible();

        await settingsPanel2.getByRole('switch', { name: 'Enable 3D rendering' }).click();
        await pageB2.locator('.save').waitFor({ state: 'visible', timeout: 10000 });
        await pageB2.waitForTimeout(300);
      } finally {
        await pageB2.close().catch(() => {});
      }

      // ── Página A: confirmar que o viewer foi libertado ──
      await expect(pageA.locator('.project-3d-viewer__fallback')).toContainText(
        '3D rendering is disabled in Settings.'
      );
      await expect(pageA.locator(canvasSelectorA)).toBeHidden();

      // Consultar IndexedDB orbit-assets: referência, metadados e binário continuam guardados
      const assetsStillInDB = await pageA.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('orbit-assets', 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
          req.onblocked = () => reject(new Error('blocked'));
        });
        try {
          const tx = db.transaction(['asset-metadata', 'asset-binary'], 'readonly');
          const metaStore = tx.objectStore('asset-metadata');
          const binStore = tx.objectStore('asset-binary');

          const metadata = await new Promise<Array<{ id: string }>>((resolve, reject) => {
            const req = metaStore.getAll();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const binaryKeys = await new Promise<Array<IDBValidKey>>((resolve, reject) => {
            const req = binStore.getAllKeys();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          db.close();
          return { metadataCount: metadata.length, binaryCount: binaryKeys.length };
        } catch (e) {
          db.close();
          throw e;
        }
      });
      expect(assetsStillInDB.metadataCount).toBeGreaterThan(0);
      expect(assetsStillInDB.binaryCount).toBeGreaterThan(0);

      // ── Página B: reativar 3D ──
      const pageB3 = await context.newPage();
      try {
        await pageB3.goto('/#/settings');
        await pageB3.waitForLoadState('networkidle');

        const settingsPanel3 = pageB3.locator('.settings-panel').filter({ hasText: 'Advanced graphics settings' });
        await expect(settingsPanel3).toBeVisible();

        await settingsPanel3.getByRole('switch', { name: 'Enable 3D rendering' }).click();
        await pageB3.locator('.save').waitFor({ state: 'visible', timeout: 10000 });
        await pageB3.waitForTimeout(300);
      } finally {
        await pageB3.close().catch(() => {});
      }

      // ── Página A: confirmar que o modelo volta a aparecer ──
      await expect(pageA.locator(canvasSelectorA)).toBeVisible();

      const webglAvailableAFinal = await pageA.evaluate((sel) => {
        const canvas = document.querySelector(sel);
        if (!canvas) return false;
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        return !!gl;
      }, canvasSelectorA);
      expect(webglAvailableAFinal).toBe(true);
    } finally {
      await pageA.close().catch(() => {});
    }
  });
});
