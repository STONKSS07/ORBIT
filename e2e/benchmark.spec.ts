import { expect, test, type Page } from '@playwright/test';

/**
 * PERFORMANCE BASELINE — ORBIT Command Center
 * 
 * Mede operações de criação sem modificar o código-fonte da aplicação.
 * Executa medições a frio (primeira interação após boot) e a quente (após cache).
 */

async function boot(page: Page, path = '/#/overview') {
  const t0 = performance.now();
  await page.goto(path);
  await expect(page.locator('.page').first()).toBeVisible();
  const t1 = performance.now();
  return { bootMs: t1 - t0 };
}

async function measureOpenForm(page: Page, selector: string, dialogName: string) {
  const t0 = performance.now();
  await page.locator(selector).click();
  const dialog = page.getByRole('dialog', { name: dialogName });
  await expect(dialog).toBeVisible();
  const t1 = performance.now();
  await dialog.getByRole('button', { name: /Close|Cancel/ }).click() || await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const t2 = performance.now();
  return { openMs: t1 - t0, closeMs: t2 - t1, totalMs: t2 - t0 };
}

async function measureCreateTask(page: Page, title: string) {
  const t0 = performance.now();
  await page.locator('.topbar__new').click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toBeVisible();
  const tOpen = performance.now();
  await dialog.locator('#task-title').fill(title);
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
  const t1 = performance.now();
  // Wait for persistence indicator
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(250);
  const t2 = performance.now();
  return { openMs: tOpen - t0, submitMs: t1 - tOpen, persistMs: t2 - t1, totalMs: t2 - t0 };
}

async function measureCreateProject(page: Page, name: string) {
  const t0 = performance.now();
  await page.locator('button:has-text("New project")').first().click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await expect(dialog).toBeVisible();
  const tOpen = performance.now();
  await dialog.locator('#project-name').fill(name);
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog).toBeHidden();
  const t1 = performance.now();
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(250);
  const t2 = performance.now();
  return { openMs: tOpen - t0, submitMs: t1 - tOpen, persistMs: t2 - t1, totalMs: t2 - t0 };
}

async function measureCreateNote(page: Page) {
  const t0 = performance.now();
  await page.locator('button:has-text("New")').first().click();
  const dialog = page.getByRole('dialog', { name: 'New note' });
  // Note: Notes page uses inline create, not a dialog. We navigate to notes and click New.
  // Actually Notes page has a "New" button that creates inline and navigates.
  // Let's handle it differently.
  return { openMs: 0, submitMs: 0, persistMs: 0, totalMs: 0 };
}

async function measureCreateGoal(page: Page, title: string) {
  const t0 = performance.now();
  await page.locator('button:has-text("New goal")').first().click();
  const dialog = page.getByRole('dialog', { name: 'New goal' });
  await expect(dialog).toBeVisible();
  const tOpen = performance.now();
  await dialog.locator('#goal-title').fill(title);
  await dialog.getByRole('button', { name: 'Create goal' }).click();
  await expect(dialog).toBeHidden();
  const t1 = performance.now();
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(250);
  const t2 = performance.now();
  return { openMs: tOpen - t0, submitMs: t1 - tOpen, persistMs: t2 - t1, totalMs: t2 - t0 };
}

async function measureCreate10Tasks(page: Page) {
  const t0 = performance.now();
  for (let i = 1; i <= 10; i++) {
    await page.locator('.topbar__new').click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog).toBeVisible();
    await dialog.locator('#task-title').fill(`Benchmark task ${i}`);
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await expect(dialog).toBeHidden();
  }
  const t1 = performance.now();
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(250);
  const t2 = performance.now();
  return { totalMs: t2 - t0, persistMs: t2 - t1 };
}

async function getStorageBackend(page: Page): Promise<string> {
  return await page.evaluate(() => {
    try {
      if (typeof indexedDB !== 'undefined') {
        // Check if orbit DB exists
        return 'indexeddb-available';
      }
      return 'unknown';
    } catch {
      return 'unknown';
    }
  });
}

async function getConsoleErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  return errors;
}

async function countExistingElements(page: Page): Promise<{ tasks: number; projects: number; notes: number; goals: number }> {
  return await page.evaluate(() => {
    // Try to read from the store via window if exposed, otherwise count DOM elements
    return {
      tasks: document.querySelectorAll('.trow, .kcard').length,
      projects: document.querySelectorAll('.proj-card').length,
      notes: document.querySelectorAll('.note-item').length,
      goals: document.querySelectorAll('.goal').length,
    };
  });
}

test.describe('Performance Baseline — Cold', () => {
  test('cold boot and form operations', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    const boot = await boot(page, '/#/overview');
    console.log(`COLD_BOOT_MS: ${boot.bootMs.toFixed(0)}`);

    // Navigate to tasks and open form (cold)
    await page.goto('/#/tasks');
    await expect(page.locator('.page').first()).toBeVisible();
    const openTaskCold = await measureOpenForm(page, '.topbar__new', 'New task');
    console.log(`COLD_OPEN_TASK_FORM_MS: ${openTaskCold.totalMs.toFixed(0)}`);

    // Create task (cold)
    const createTaskCold = await measureCreateTask(page, 'Cold baseline task');
    console.log(`COLD_CREATE_TASK_MS: ${createTaskCold.totalMs.toFixed(0)}`);
    console.log(`COLD_CREATE_TASK_OPEN_MS: ${createTaskCold.openMs.toFixed(0)}`);
    console.log(`COLD_CREATE_TASK_SUBMIT_MS: ${createTaskCold.submitMs.toFixed(0)}`);
    console.log(`COLD_CREATE_TASK_PERSIST_MS: ${createTaskCold.persistMs.toFixed(0)}`);

    // Navigate to projects and create project (cold)
    await page.goto('/#/projects');
    await expect(page.locator('.page').first()).toBeVisible();
    const createProjectCold = await measureCreateProject(page, 'Cold baseline project');
    console.log(`COLD_CREATE_PROJECT_MS: ${createProjectCold.totalMs.toFixed(0)}`);

    // Navigate to notes and create note (cold)
    await page.goto('/#/notes');
    await expect(page.locator('.page').first()).toBeVisible();
    const tNote0 = performance.now();
    await page.locator('button:has-text("New")').first().click();
    await page.waitForTimeout(100);
    const tNote1 = performance.now();
    console.log(`COLD_CREATE_NOTE_CLICK_MS: ${(tNote1 - tNote0).toFixed(0)}`);

    // Navigate to goals and create goal (cold)
    await page.goto('/#/goals');
    await expect(page.locator('.page').first()).toBeVisible();
    const createGoalCold = await measureCreateGoal(page, 'Cold baseline goal');
    console.log(`COLD_CREATE_GOAL_MS: ${createGoalCold.totalMs.toFixed(0)}`);

    // Create 10 tasks (cold)
    await page.goto('/#/tasks');
    await expect(page.locator('.page').first()).toBeVisible();
    const create10Cold = await measureCreate10Tasks(page);
    console.log(`COLD_CREATE_10_TASKS_MS: ${create10Cold.totalMs.toFixed(0)}`);

    const backend = await getStorageBackend(page);
    console.log(`STORAGE_BACKEND: ${backend}`);
    console.log(`CONSOLE_ERRORS: ${JSON.stringify(errors)}`);
  });
});

test.describe('Performance Baseline — Warm', () => {
  test('warm form operations after cache', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    // Warm up: boot and navigate once
    await boot(page, '/#/overview');
    await page.goto('/#/tasks');
    await expect(page.locator('.page').first()).toBeVisible();

    // Open form (warm)
    const openTaskWarm = await measureOpenForm(page, '.topbar__new', 'New task');
    console.log(`WARM_OPEN_TASK_FORM_MS: ${openTaskWarm.totalMs.toFixed(0)}`);

    // Create task (warm)
    const createTaskWarm = await measureCreateTask(page, 'Warm baseline task');
    console.log(`WARM_CREATE_TASK_MS: ${createTaskWarm.totalMs.toFixed(0)}`);
    console.log(`WARM_CREATE_TASK_OPEN_MS: ${createTaskWarm.openMs.toFixed(0)}`);
    console.log(`WARM_CREATE_TASK_SUBMIT_MS: ${createTaskWarm.submitMs.toFixed(0)}`);
    console.log(`WARM_CREATE_TASK_PERSIST_MS: ${createTaskWarm.persistMs.toFixed(0)}`);

    // Create project (warm)
    await page.goto('/#/projects');
    await expect(page.locator('.page').first()).toBeVisible();
    const createProjectWarm = await measureCreateProject(page, 'Warm baseline project');
    console.log(`WARM_CREATE_PROJECT_MS: ${createProjectWarm.totalMs.toFixed(0)}`);

    // Create goal (warm)
    await page.goto('/#/goals');
    await expect(page.locator('.page').first()).toBeVisible();
    const createGoalWarm = await measureCreateGoal(page, 'Warm baseline goal');
    console.log(`WARM_CREATE_GOAL_MS: ${createGoalWarm.totalMs.toFixed(0)}`);

    // Create 10 tasks (warm)
    await page.goto('/#/tasks');
    await expect(page.locator('.page').first()).toBeVisible();
    const create10Warm = await measureCreate10Tasks(page);
    console.log(`WARM_CREATE_10_TASKS_MS: ${create10Warm.totalMs.toFixed(0)}`);

    const backend = await getStorageBackend(page);
    console.log(`STORAGE_BACKEND: ${backend}`);
    console.log(`CONSOLE_ERRORS: ${JSON.stringify(errors)}`);
  });
});
