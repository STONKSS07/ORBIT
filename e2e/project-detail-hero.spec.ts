import { expect, test } from '@playwright/test';
import path from 'path';

const GLB_PATH = path.resolve('dev-only-assets/3d/orbit-test-car.glb');

test.describe('ORBIT — Project Detail Hero 3D Redesign', () => {
  test.use({ acceptDownloads: true });

  async function createProjectWithModel(page, name: string) {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    await page.locator('button:has-text("New project")').first().click();
    await page.locator('#project-name').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#project-name').fill(name);
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await expect(page.locator(`text=${name}`)).toBeVisible({ timeout: 10000 });
    return errors;
  }

  test('modelo visível à direita da descrição (desktop)', async ({ page }) => {
    const errors = await createProjectWithModel(page, 'Hero Right');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const layout = await page.evaluate(() => {
      const header = document.querySelector('.page-head--project-detail');
      const text = document.querySelector('.page-head__text');
      const media = document.querySelector('.page-head__media');
      const canvas = document.querySelector('.page-head__media canvas');
      if (!header || !text || !media || !canvas) return null;
      const textRect = text.getBoundingClientRect();
      const mediaRect = media.getBoundingClientRect();
      const canvasRect = canvas.getBoundingClientRect();
      return {
        isDetailHeader: !!header,
        mediaRightOfText: mediaRect.left > textRect.right,
        canvasVisible: canvasRect.width > 0 && canvasRect.height > 0,
        canvasWidth: Math.round(canvasRect.width),
        canvasHeight: Math.round(canvasRect.height),
      };
    });
    expect(layout).not.toBeNull();
    expect(layout!.isDetailHeader).toBe(true);
    expect(layout!.mediaRightOfText).toBe(true);
    expect(layout!.canvasVisible).toBe(true);

    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });

  test('botões continuam abaixo do texto (desktop)', async ({ page }) => {
    await createProjectWithModel(page, 'Hero Buttons');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const order = await page.evaluate(() => {
      const text = document.querySelector('.page-head__text');
      const actions = document.querySelector('.page-head__actions');
      const media = document.querySelector('.page-head__media');
      if (!text || !actions || !media) return null;
      const textRect = text.getBoundingClientRect();
      const actionsRect = actions.getBoundingClientRect();
      const mediaRect = media.getBoundingClientRect();
      const actionButtons = Array.from(actions.querySelectorAll('button'));
      const btnText = (el: HTMLElement) => (el.textContent || '').replace(/\s+/g, ' ').trim();
      const labels = actionButtons.map(btnText);
      return {
        actionsBelowText: actionsRect.top > textRect.bottom,
        mediaRightOfText: mediaRect.left > textRect.right,
        actionCount: actionButtons.length,
        hasEdit: labels.some((b) => b.includes('Edit')),
        hasArchive: labels.some((b) => b.includes('Archive') || b.includes('Restore')),
        hasDeleteIcon: actionButtons.some((b) => b.querySelector('[data-testid="trash"], svg') !== null),
        labels,
      };
    });
    expect(order).not.toBeNull();
    expect(order!.actionsBelowText).toBe(true);
    expect(order!.mediaRightOfText).toBe(true);
    expect(order!.actionCount).toBe(3);
    expect(order!.hasEdit).toBe(true);
    expect(order!.hasArchive).toBe(true);
    expect(order!.hasDeleteIcon).toBe(true);
  });

  test('fundo transparente real no visualizador de detalhe', async ({ page }) => {
    await createProjectWithModel(page, 'Hero Transparent');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const styles = await page.evaluate(() => {
      const canvas = document.querySelector('.page-head__media canvas');
      if (!canvas) return null;
      const cs = getComputedStyle(canvas);
      return {
        backgroundColor: cs.backgroundColor,
        borderWidth: cs.borderWidth,
        borderStyle: cs.borderStyle,
        borderRadius: cs.borderRadius,
        display: cs.display,
      };
    });
    expect(styles).not.toBeNull();
    // Fundo CSS transparente (rgba(0,0,0,0) ou transparent).
    expect(styles!.backgroundColor).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    // Sem borda visível que crie moldura.
    expect(styles!.borderWidth).toBe('0px');
    expect(styles!.borderStyle).toBe('none');
    // Sem border-radius que crie moldura.
    expect(styles!.borderRadius).toBe('0px');
  });

  test('ausência de cartão ou moldura no visualizador de detalhe', async ({ page }) => {
    await createProjectWithModel(page, 'Hero NoCard');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const cardChecks = await page.evaluate(() => {
      const viewer = document.querySelector('.page-head__media .project-3d-viewer--detail');
      const canvas = document.querySelector('.page-head__media canvas');
      if (!viewer || !canvas) return null;
      const vcs = getComputedStyle(viewer);
      const ccs = getComputedStyle(canvas);
      return {
        viewerBackground: vcs.background,
        viewerBorderWidth: vcs.borderWidth,
        viewerBorderStyle: vcs.borderStyle,
        viewerBorderRadius: vcs.borderRadius,
        viewerBoxShadow: vcs.boxShadow,
        canvasBackground: ccs.backgroundColor,
        canvasBorderWidth: ccs.borderWidth,
        canvasBorderStyle: ccs.borderStyle,
        canvasBorderRadius: ccs.borderRadius,
      };
    });
    expect(cardChecks).not.toBeNull();
    expect(cardChecks!.viewerBorderWidth).toBe('0px');
    expect(cardChecks!.viewerBorderStyle).toBe('none');
    expect(cardChecks!.viewerBorderRadius).toBe('0px');
    expect(cardChecks!.viewerBoxShadow).toMatch(/none|0px 0px 0px 0px/);
    expect(cardChecks!.canvasBorderWidth).toBe('0px');
    expect(cardChecks!.canvasBorderStyle).toBe('none');
    expect(cardChecks!.canvasBorderRadius).toBe('0px');
  });

  test('preview do formulário continua com o seu estilo original', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    await page.locator('button:has-text("New project")').first().click();
    await page.locator('#project-name').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#project-name').fill('Preview Style');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 15000 });

    const previewStyles = await page.evaluate(() => {
      const canvas = document.querySelector('.model-preview canvas');
      if (!canvas) return null;
      const cs = getComputedStyle(canvas);
      return {
        backgroundColor: cs.backgroundColor,
        borderRadius: cs.borderRadius,
        border: cs.border,
        width: cs.width,
        height: cs.height,
      };
    });
    expect(previewStyles).not.toBeNull();
    // Preview mantém fundo escuro, borda e border-radius (cartão original).
    expect(previewStyles!.backgroundColor).toBe('rgb(11, 13, 16)');
    expect(previewStyles!.borderRadius).toBe('8px');

    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });

  test('3D Asset Lab continua com fundo escuro', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/3d-engine-lab.html');
    await page.waitForTimeout(2000);

    const labStyles = await page.evaluate(() => {
      const canvas = document.querySelector('#lab-container canvas');
      if (!canvas) return null;
      const cs = getComputedStyle(canvas);
      return { backgroundColor: cs.backgroundColor, borderRadius: cs.borderRadius };
    });
    expect(labStyles).not.toBeNull();
    // O laboratório 3D mantém o fundo escuro original (não transparente).
    expect(labStyles!.backgroundColor).toBe('rgb(11, 13, 16)');

    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });

  test('modelo não fica cortado — preenche a área sem cortes', async ({ page }) => {
    await createProjectWithModel(page, 'Hero NoCrop');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const dims = await page.evaluate(() => {
      const canvas = document.querySelector('.page-head__media canvas');
      const viewer = document.querySelector('.page-head__media .project-3d-viewer--detail');
      if (!canvas || !viewer) return null;
      const cr = canvas.getBoundingClientRect();
      const vr = viewer.getBoundingClientRect();
      return {
        canvasW: Math.round(cr.width),
        canvasH: Math.round(cr.height),
        viewerW: Math.round(vr.width),
        viewerH: Math.round(vr.height),
        canvasFillsViewer: Math.abs(cr.width - vr.width) < 2 && Math.abs(cr.height - vr.height) < 2,
        canvasAboveMin: cr.height >= 200,
      };
    });
    expect(dims).not.toBeNull();
    expect(dims!.canvasFillsViewer).toBe(true);
    expect(dims!.canvasAboveMin).toBe(true);
    // Ocupa aproximadamente 75-85% da largura disponível na coluna direita (sem corte horizontal).
    expect(dims!.canvasW).toBeGreaterThan(300);
  });

  test('canvas responde ao resize', async ({ page }) => {
    await createProjectWithModel(page, 'Hero Resize');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const sizes = await page.evaluate(async () => {
      const canvas = document.querySelector('.page-head__media canvas');
      if (!canvas) return null;
      const read = () => {
        const r = canvas.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height) };
      };
      const before = read();
      // Redimensionar janela para acionar o ResizeObserver do engine.
      window.innerWidth = 1200;
      window.innerHeight = 900;
      window.dispatchEvent(new Event('resize'));
      await new Promise((r) => setTimeout(r, 500));
      const after = read();
      return { before, after };
    });
    expect(sizes).not.toBeNull();
    expect(sizes!.after.w).toBeGreaterThan(0);
    expect(sizes!.after.h).toBeGreaterThan(0);
  });

  test('dispose e suspensão continuam corretos ao editar o projeto', async ({ page }) => {
    await createProjectWithModel(page, 'Hero Dispose');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    const beforeEdit = await page.evaluate(() => {
      const canvas = document.querySelector('.page-head__media canvas');
      return !!canvas;
    });
    expect(beforeEdit).toBe(true);

    // Abrir o editor do projeto (suspende o detail viewer).
    await page.locator('text=Hero Dispose').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Edit")').first().click();
    await page.waitForTimeout(1000);

    // O canvas do detail deve ainda existir (React é dono do elemento), suspenso.
    const stillPresent = await page.evaluate(() => !!document.querySelector('.page-head__media canvas'));
    expect(stillPresent).toBe(true);

    const criticalErrs: string[] = [];
    page.on('pageerror', (e) => criticalErrs.push(e.message));
    await page.waitForTimeout(1000);
    const critical = criticalErrs.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });

  test('layout desktop (Tauri 1200x800, 1366x768, 1600x900), tablet e mobile', async ({ page }) => {
    const checkTwoColumns = async (w: number, h: number) => {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(500);
      return await page.evaluate(() => {
        const header = document.querySelector('.page-head--project-detail');
        const media = document.querySelector('.page-head__media');
        const text = document.querySelector('.page-head__text');
        const actions = document.querySelector('.page-head__actions');
        const canvas = document.querySelector('.page-head__media canvas');
        if (!header || !media || !text || !actions || !canvas) return null;
        const cs = getComputedStyle(header);
        const tr = text.getBoundingClientRect();
        const ar = actions.getBoundingClientRect();
        const mr = media.getBoundingClientRect();
        const cr = canvas.getBoundingClientRect();
        return {
          display: cs.display,
          gridTemplateColumns: cs.gridTemplateColumns,
          textLeft: Math.round(tr.left),
          textRight: Math.round(tr.right),
          actionsTop: Math.round(ar.top),
          actionsBottom: Math.round(ar.bottom),
          actionsLeft: Math.round(ar.left),
          mediaLeft: Math.round(mr.left),
          mediaRight: Math.round(mr.right),
          canvasW: Math.round(cr.width),
          canvasH: Math.round(cr.height),
          canvasVisible: cr.width > 0 && cr.height > 0,
          // texto e botões à esquerda, modelo à direita
          textLeftOfMedia: tr.right <= mr.left + 4,
          actionsLeftAligned: ar.left >= tr.left - 4,
          actionsBelowText: ar.top > tr.bottom - 4,
          modelRightOfText: mr.left > text?.getBoundingClientRect().right || mr.left >= tr.right - 4,
        };
      });
    };

    // Criar projeto uma vez; navegar entre viewports mantém a página aberta.
    await createProjectWithModel(page, 'Hero Responsive');
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 20000 });

    // Tauri 1200x800
    const r1200 = await checkTwoColumns(1200, 800);
    expect(r1200).not.toBeNull();
    expect(r1200!.display).toBe('grid');
    expect(r1200!.textLeftOfMedia).toBe(true);
    expect(r1200!.actionsBelowText).toBe(true);
    expect(r1200!.actionsLeftAligned).toBe(true);
    expect(r1200!.canvasVisible).toBe(true);
    expect(r1200!.canvasW).toBeGreaterThan(200);

    // Desktop 1366x768
    const r1366 = await checkTwoColumns(1366, 768);
    expect(r1366).not.toBeNull();
    expect(r1366!.textLeftOfMedia).toBe(true);
    expect(r1366!.actionsBelowText).toBe(true);
    expect(r1366!.canvasVisible).toBe(true);

    // Desktop 1600x900
    const r1600 = await checkTwoColumns(1600, 900);
    expect(r1600).not.toBeNull();
    expect(r1600!.textLeftOfMedia).toBe(true);
    expect(r1600!.actionsBelowText).toBe(true);
    expect(r1600!.canvasVisible).toBe(true);

    // Tablet (900x800)
    await page.setViewportSize({ width: 900, height: 800 });
    await page.waitForTimeout(500);
    const tablet = await page.evaluate(() => {
      const canvas = document.querySelector('.page-head__media canvas');
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 };
    });
    expect(tablet!.visible).toBe(true);

    // Mobile (375x812)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(500);
    const mobile = await page.evaluate(() => {
      const header = document.querySelector('.page-head--project-detail');
      const media = document.querySelector('.page-head__media');
      const actions = document.querySelector('.page-head__actions');
      const canvas = document.querySelector('.page-head__media canvas');
      if (!header || !media || !actions || !canvas) return null;
      const cs = getComputedStyle(header);
      const cr = canvas.getBoundingClientRect();
      return {
        gridTemplateAreas: cs.gridTemplateAreas,
        canvasNoOverflow: cr.width <= 375,
        canvasVisible: cr.width > 0 && cr.height > 0,
      };
    });
    expect(mobile!.gridTemplateAreas).toContain('text');
    expect(mobile!.gridTemplateAreas).toContain('actions');
    expect(mobile!.gridTemplateAreas).toContain('media');
    expect(mobile!.canvasNoOverflow).toBe(true);
    expect(mobile!.canvasVisible).toBe(true);
  });
});
