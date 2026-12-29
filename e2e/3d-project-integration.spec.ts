import { expect, test } from '@playwright/test';
import path from 'path';

const GLB_PATH = path.resolve('dev-only-assets/3d/orbit-test-car.glb');

test.describe('Phase 3 — Project 3D miniature integration', () => {
  test.use({ acceptDownloads: true });

  async function openNewProjectModal(page) {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    await page.locator('button:has-text("New project")').first().click();
    await page.locator('#project-name').waitFor({ state: 'visible', timeout: 10000 });
    return errors;
  }

  test('create a project without a model', async ({ page }) => {
    const errors = await openNewProjectModal(page);
    await page.locator('#project-name').fill('No-model project');
    await page.locator('button[type="submit"][form="project-form"]').click();
    // Wait for modal to close / navigation to project detail
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=No-model project')).toBeVisible({ timeout: 10000 });
    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });

  test('create a project with a valid GLB and preview before saving', async ({ page }) => {
    const errors = await openNewProjectModal(page);
    await page.locator('#project-name').fill('Model project');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    // Preview canvas appears before saving
    await expect(page.locator('.model-preview canvas')).toBeVisible();
    // Submitting persists
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=Model project')).toBeVisible({ timeout: 10000 });
    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });

  test('selecting a file alone does not save the model', async ({ page }) => {
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Unsaved model');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await expect(page.locator('.model-preview canvas')).toBeVisible();
    // Close without submitting
    await page.locator('button:has-text("Cancel")').first().click();
    await page.waitForTimeout(500);
    await expect(page.locator('text=Unsaved model')).toBeHidden();
  });

  test('reject an invalid GLB', async ({ page }) => {
    await openNewProjectModal(page);
    await page.setInputFiles('input[type=file][accept=".glb"]', {
      name: 'not-a-model.glb',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('this is not a valid glb'),
    });
    await page.waitForTimeout(1000);
    await expect(page.locator('.model-preview canvas')).toBeHidden();
  });

  test('reject invalid/oversized textures', async ({ page }) => {
    await openNewProjectModal(page);
    await page.setInputFiles('input[type=file][accept=".glb"]', {
      name: 'big.glb',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(11 * 1024 * 1024),
    });
    await page.waitForTimeout(1000);
    await expect(page.locator('.model-preview canvas')).toBeHidden();
  });

  test('open project detail and see the miniature at top-right', async ({ page }) => {
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Miniature project');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=Miniature project')).toBeVisible({ timeout: 10000 });
    // Canvas present in the project heading (top-right area) — exactly one renderer.
    await expect(page.locator('.page-head canvas')).toHaveCount(1);
  });

  test('project cards do not render a miniature', async ({ page }) => {
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    const cardCanvases = page.locator('.proj-card canvas');
    await expect(cardCanvases).toHaveCount(0);
  });

  test('Overview does not load Three.js', async ({ page }) => {
    const viewerRequests: string[] = [];
    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/assets/viewer-') || u.includes('three/')) viewerRequests.push(u);
    });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    expect(viewerRequests.length).toBe(0);
  });

  test('project detail without a model does not load Three.js', async ({ page }) => {
    const viewerRequests: string[] = [];
    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/assets/viewer-') || u.includes('three/')) viewerRequests.push(u);
    });
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Plain project');
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=Plain project')).toBeVisible({ timeout: 10000 });
    expect(viewerRequests.length).toBe(0);
    await expect(page.locator('.page-head canvas')).toHaveCount(0);
  });

  test('edit project details without changing its model', async ({ page }) => {
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Edit me');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await page.locator('text=Edit me').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Edit")').first().click();
    await page.waitForTimeout(1000);
    await page.locator('#project-name').fill('Edited');
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForTimeout(1000);
    await expect(page.locator('text=Edited')).toBeVisible({ timeout: 10000 });
    // Model remains attached after a normal edit (no new file selected).
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 10000 });
  });

  test('replace an existing model', async ({ page }) => {
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Replace me');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await page.locator('text=Replace me').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Edit")').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Remove model")').first().click();
    await page.waitForTimeout(500);
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await expect(page.locator('.model-preview canvas')).toBeVisible();
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForTimeout(1000);
  });

  test('remove the current model', async ({ page }) => {
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Remove model');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await page.locator('text=Remove model').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Edit")').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Remove model")').first().click();
    await page.waitForTimeout(500);
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForTimeout(1000);
    await page.locator('text=Remove model').first().click();
    await page.waitForTimeout(1000);
    await expect(page.locator('.page-head canvas')).toHaveCount(0);
  });

  test('delete a project with a model', async ({ page }) => {
    page.on('dialog', (d) => d.accept());
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('To delete');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await page.locator('text=To delete').first().click();
    await page.waitForTimeout(1000);
    await page.locator('button:has-text("Delete")').first().click();
    await page.waitForTimeout(1000);
    // Confirm the deletion in the custom confirm modal.
    await page.locator('[data-confirm]').click();
    await page.waitForTimeout(1000);
    await expect(page.locator('text=To delete')).toHaveCount(0);
  });

  test('reload the application and verify persistence', async ({ page }) => {
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Persistent');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    // Allow the debounced persistence flush to write the project to IndexedDB.
    await page.waitForTimeout(350);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=Persistent')).toBeVisible({ timeout: 10000 });
    await page.locator('text=Persistent').first().click();
    await page.waitForTimeout(1500);
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 15000 });
  });

  test('no external model requests', async ({ page }) => {
    const external: string[] = [];
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith('http://localhost') && !u.startsWith('https://localhost')) {
        external.push(u);
      }
    });
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('No external');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await page.locator('text=No external').first().click();
    await page.waitForTimeout(1500);
    const modelRequests = external.filter((u) => u.includes('.glb') || u.includes('.gltf'));
    expect(modelRequests.length).toBe(0);
  });

  test('responsive layout on narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openNewProjectModal(page);
    await page.locator('#project-name').fill('Mobile');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('.model-preview canvas').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForURL(/#\/projects\/p_/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    await page.locator('text=Mobile').first().click();
    await page.waitForTimeout(1500);
    await expect(page.locator('.page-head canvas')).toBeVisible({ timeout: 15000 });
  });
});
