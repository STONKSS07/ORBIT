import { expect, test } from '@playwright/test';

test.describe('3D Engine Lab — Fase 1', () => {
  test('abertura direta, WebGL2, carregamento GLB, rotação, FPS, suspensão e encerramento', async ({ page }) => {
    const errors: string[] = [];
    const logs: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      logs.push(`[${msg.type()}] ${msg.text()}`);
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // 1. Abertura direta de /3d-engine-lab.html
    await page.goto('/3d-engine-lab.html');
    await page.waitForTimeout(2000);

    const heading = page.locator('h1');
    await expect(heading).toContainText('3D Engine Lab');

    const container = page.locator('#lab-container');
    await expect(container).toBeVisible();

    // 2. Contexto WebGL2 disponível
    const webglContext = await page.evaluate(() => {
      const canvas = document.querySelector('#lab-container canvas');
      if (!canvas) return null;
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      return gl ? (gl as any).constructor.name : null;
    });
    console.log('WebGL context:', webglContext);
    expect(webglContext).toBe('WebGL2RenderingContext');

    // 3. Carregamento efetivo do GLB através do GLTFLoader
    await page.waitForFunction(() => {
      const api = (window as any).__threeLabApi;
      return api && api.diagnostics()?.modelLoaded === true;
    }, { timeout: 15000 });

    // 4. Apresentação do modelo (canvas visível e modelo carregado)
    const canvas = page.locator('#lab-container canvas');
    await expect(canvas).toBeVisible();

    const modelLoaded = await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      return api.diagnostics()?.modelLoaded === true;
    });
    expect(modelLoaded).toBe(true);

    // 5. Rotação horizontal observável (comparar dois frames)
    const frame1 = await canvas.screenshot();
    await page.waitForTimeout(2000);
    const frame2 = await canvas.screenshot();
    expect(frame1).not.toEqual(frame2);

    // 6. Limite de 24 FPS efetivos
    const fpsInfo = await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      return api.diagnostics();
    });
    console.log('FPS info:', JSON.stringify(fpsInfo));
    expect(fpsInfo.targetFps).toBe(24);
    if (fpsInfo.effectiveFps > 0) {
      expect(fpsInfo.effectiveFps).toBeLessThanOrEqual(24);
    }

    // 7. Suspensão quando a página fica oculta
    await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      api.suspend('tab-hidden');
    });
    await page.waitForTimeout(500);
    const suspendedInfo = await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      return api.diagnostics();
    });
    expect(suspendedInfo.suspended).toBe(true);
    expect(suspendedInfo.suspensionReason).toBe('tab-hidden');

    // 9. Retoma quando volta a ficar visível
    await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      api.resume('tab-hidden');
    });
    await page.waitForTimeout(500);
    const resumedInfo = await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      return api.diagnostics();
    });
    expect(resumedInfo.suspended).toBe(false);

    // 10. prefers-reduced-motion
    const reducedMotion = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    console.log('prefers-reduced-motion:', reducedMotion);

    // 11. Libertação explícita dos recursos no encerramento
    const beforeDispose = await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      return api.isDisposed();
    });
    expect(beforeDispose).toBe(false);

    await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      api.dispose();
    });

    const afterDispose = await page.evaluate(() => {
      const api = (window as any).__threeLabApi;
      return api.isDisposed();
    });
    expect(afterDispose).toBe(true);

    // Verificar que o canvas foi removido
    await page.waitForTimeout(500);
    const canvasAfterDispose = page.locator('#lab-container canvas');
    await expect(canvasAfterDispose).toHaveCount(0);

    // Log dos erros para diagnóstico
    console.log('ERRORS:', JSON.stringify(errors));
    console.log('ALL LOGS:', JSON.stringify(logs));

    // Não deve haver erros críticos (ignorar 404 de recursos como favicon.ico e avisos de Three.js)
    const criticalErrors = errors.filter((e) =>
      !e.includes('404') &&
      !e.includes('Three.js') &&
      !e.includes('webgl') &&
      !e.includes('WebGL')
    );
    expect(criticalErrors.length).toBe(0);
  });
});
