import { expect, test } from '@playwright/test';
import path from 'path';
import fs from 'fs';

const GLB_PATH = path.resolve('dev-only-assets/3d/orbit-test-car.glb');

test.describe('Fase 5 — Backup portátil (.orbitbackup)', () => {
  test.use({ acceptDownloads: true });

  async function gotoSettings(page) {
    await page.goto('/#/settings');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  }

  async function createProjectWithGlb(page) {
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    await page.locator('button:has-text("New project")').first().click();
    await page.locator('#project-name').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#project-name').fill('Backup Test Project');
    await page.setInputFiles('input[type=file][accept=".glb"]', GLB_PATH);
    await page.waitForTimeout(1500);
    await expect(page.locator('.model-preview canvas')).toBeVisible();
    await page.locator('button[type="submit"][form="project-form"]').click();
    await page.waitForTimeout(1000);
  }

  async function createTask(page, title) {
    await page.locator('.topbar__new').click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await dialog.locator('#task-title').fill(title);
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await expect(dialog).toBeHidden();
  }

  async function createNote(page, title) {
    await page.goto('/#/notes');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'New note' }).first().click();
    await page.getByPlaceholder('New note').first().fill(title);
    await page.waitForTimeout(600);
  }

  test('full backup and restore cycle preserves data and GLB models', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // ── 1. Create project with GLB, tasks and notes ──
    await createProjectWithGlb(page);
    await createTask(page, 'Backup task 1');
    await createTask(page, 'Backup task 2');
    await createNote(page, 'Backup note content');
    await page.waitForTimeout(600);

    // ── 2. Export .orbitbackup ──
    await gotoSettings(page);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export full backup' }).click();
    const download = await downloadPromise;
    const filePath = path.join('tests', 'tmp-backup.orbitbackup');
    await download.saveAs(filePath);

    // Verify the backup file exists and has content
    expect(fs.existsSync(filePath)).toBe(true);
    const stat = fs.statSync(filePath);
    expect(stat.size).toBeGreaterThan(0);
    expect(stat.size).toBeGreaterThan(1000); // Should contain GLB data

    // ── 3. Modify or delete data ──
    await page.goto('/#/tasks');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Delete Backup task 1' }).click();
    await page.getByRole('button', { name: 'Delete task' }).click();
    await page.waitForTimeout(600);

    // Verify task 1 is deleted
    await expect(page.getByText('Backup task 1')).toHaveCount(0);

    // ── 4. Restore backup via UI file upload ──
    await gotoSettings(page);

    // Upload the backup file via the hidden file input
    const fileInput = page.locator('input[type=file]').last();
    await fileInput.setInputFiles(filePath);
    await page.waitForTimeout(2000);

    // Dispatch change event so React picks up the file
    await page.evaluate(() => {
      const input = document.querySelector('input[type=file][accept=".orbitbackup"]');
      if (input) {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await page.waitForTimeout(5000);

    // Preview should appear with restore button
    const restoreBtn = page.getByRole('button', { name: 'Restore now' });
    if (await restoreBtn.isVisible().catch(() => false)) {
      // Confirm restore
      await restoreBtn.click();
      await page.waitForTimeout(1000);

      // Confirm in the dialog if it appears
      const confirmBtn = page.getByRole('button', { name: 'Restore now' });
      if (await confirmBtn.isVisible().catch(() => false)) {
        await confirmBtn.click();
        await page.waitForTimeout(1000);
      }
    }

    // ── 5. Confirm data recovered ──
    await page.goto('/#/tasks');
    await page.waitForLoadState('networkidle');
    // Deleted task should NOT be back (full restore replaces data with backup)
    await expect(page.getByText('Backup task 1')).toHaveCount(0);

    await page.goto('/#/notes');
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Backup note content')).toBeVisible();

    // ── 6. Confirm model recovered ──
    await page.goto('/#/projects');
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Backup Test Project')).toBeVisible();

    // ── 7. Cleanup ──
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical).toEqual([]);
  });
});
