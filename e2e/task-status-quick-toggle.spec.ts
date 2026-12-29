import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, path = '/#/tasks') {
  await page.goto(path);
  await expect(page.locator('.page').first()).toBeVisible();
}

async function createTask(page: Page, title: string, opts: { due?: boolean } = {}) {
  await page.locator('.topbar__new').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#task-title').fill(title);
  if (opts.due) await dialog.locator('input[type=date]').fill(todayKey());
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden();
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Wait until the debounced IndexedDB write has finished. `expected` is the localized "saved" text. */
async function waitSaved(page: Page, expected = 'Saved locally') {
  await expect(page.locator('.save')).toContainText(expected);
  await page.waitForTimeout(250);
}

/** The quick-toggle button inside a task row whose title matches. */
function toggleFor(page: Page, title: string, name = 'In Progress') {
  return page.locator('.trow').filter({ hasText: title }).getByRole('button', { name }).first();
}

test('quick status toggle: todo <-> in_progress in the main task list', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await createTask(page, 'Review quarterly plan');

  const row = page.locator('.trow').filter({ hasText: 'Review quarterly plan' });
  // Starts as todo: toggle shows the "In Progress" action.
  await expect(toggleFor(page, 'Review quarterly plan', 'In Progress')).toBeVisible();

  // Click → in_progress.
  await toggleFor(page, 'Review quarterly plan', 'In Progress').click();
  await waitSaved(page);
  await expect(toggleFor(page, 'Review quarterly plan', 'To Do')).toBeVisible();

  // Click back → todo.
  await toggleFor(page, 'Review quarterly plan', 'To Do').click();
  await waitSaved(page);
  await expect(toggleFor(page, 'Review quarterly plan', 'In Progress')).toBeVisible();
  expect(errors).toEqual([]);
});

test('quick toggle persists after reload', async ({ page }) => {
  await boot(page);
  await createTask(page, 'Persistent task');

  const row = page.locator('.trow').filter({ hasText: 'Persistent task' });
  await toggleFor(page, 'Persistent task', 'In Progress').click();
  await waitSaved(page);
  await page.reload();
  await boot(page);
  await expect(toggleFor(page, 'Persistent task', 'To Do')).toBeVisible();
});

test('completed task keeps current behaviour and shows no toggle', async ({ page }) => {
  await boot(page);
  await createTask(page, 'To complete');
  const row = page.locator('.trow').filter({ hasText: 'To complete' });

  await row.getByRole('checkbox', { name: 'Mark “To complete” as done' }).click();
  await waitSaved(page);

  // No quick toggle on a done task.
  await expect(toggleFor(page, 'To complete', 'In Progress')).toHaveCount(0);
  await expect(toggleFor(page, 'To complete', 'To Do')).toHaveCount(0);

  // Checkbox still toggles done/not done.
  await row.getByRole('checkbox', { name: 'Mark “To complete” as not done' }).click();
  await waitSaved(page);
  await expect(toggleFor(page, 'To complete', 'In Progress')).toBeVisible();
});

test('checkbox continues to conclude tasks and edit still opens', async ({ page }) => {
  await boot(page);
  await createTask(page, 'Editable task');
  const row = page.locator('.trow').filter({ hasText: 'Editable task' });

  await row.getByRole('checkbox', { name: 'Mark “Editable task” as done' }).click();
  await waitSaved(page);
  await expect(page.locator('.trow.is-done')).toHaveCount(1);

  await row.getByRole('checkbox', { name: 'Mark “Editable task” as not done' }).click();
  await waitSaved(page);
  await row.getByRole('button', { name: 'Edit task: Editable task' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit task' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('quick toggle works in compact rows (Overview) and in projects', async ({ page }) => {
  await boot(page);
  await createTask(page, 'Compact task', { due: true });

  // Overview: compact row shows only the toggle (no edit/delete).
  await page.goto('/#/overview');
  const compactRow = page.locator('.trow--compact').filter({ hasText: 'Compact task' });
  await expect(compactRow).toBeVisible();
  // Todo task shows the "In Progress" toggle.
  await expect(compactRow.getByRole('button', { name: 'In Progress' })).toBeVisible();
  await compactRow.getByRole('button', { name: 'In Progress' }).click();
  await waitSaved(page);
  await expect(compactRow.getByRole('button', { name: 'To Do' })).toBeVisible();

  // Projects: task inside a project shows the toggle as the last action.
  await page.goto('/#/projects');
  await page.getByRole('button', { name: 'New project' }).click();
  const pd = page.getByRole('dialog', { name: 'New project' });
  await pd.locator('#project-name').fill('Project X');
  await pd.getByRole('button', { name: 'Create project' }).click();
  await expect(pd).toBeHidden();
  // Already on the project detail page (openProject navigates after creation).
  await page.locator('.page').getByRole('button', { name: 'Task' }).click();
  const td = page.getByRole('dialog', { name: 'New task' });
  await td.locator('#task-title').fill('Project task');
  await td.getByRole('button', { name: 'Create task' }).click();
  await expect(td).toBeHidden();
  const projectRow = page.locator('.trow').filter({ hasText: 'Project task' });
  await expect(projectRow).toBeVisible();
  await expect(projectRow.getByRole('button', { name: 'In Progress' })).toBeVisible();
});

test('kanban keeps all existing functionality and accepts the toggle', async ({ page }) => {
  await boot(page);
  await createTask(page, 'Kanban todo');
  await createTask(page, 'Kanban doing');

  await page.getByRole('radio', { name: 'Board view' }).click();
  await expect(page.locator('.board__col--todo .kcard')).toHaveCount(2);

  // Existing functionality: move a card via the dropdown.
  await page.locator('.kcard', { hasText: 'Kanban todo' }).locator('select').selectOption('in_progress');
  await expect(page.locator('.board__col--in_progress .kcard')).toHaveCount(1);

  // The remaining todo card still exposes the quick toggle as an action.
  await expect(page.locator('.board__col--todo .kcard').filter({ hasText: 'Kanban doing' }).locator('button', { name: 'To Do' })).toBeDefined();
});

test('Portuguese interface stays LTR and task actions remain usable', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('radio', { name: 'Português' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-MZ');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

  await page.goto('/#/tasks');
  await createTask(page, 'Tarefa nova');
  const row = page.locator('.trow').filter({ hasText: 'Tarefa nova' });
  const toggle = row.locator('.trow__actions button').last();
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('.save')).toBeVisible();
  await page.waitForTimeout(250);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});
