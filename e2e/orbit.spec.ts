import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';

async function boot(page: Page, path = '/#/overview') {
  await page.goto(path);
  await expect(page.locator('.page').first()).toBeVisible();
}

async function createTask(page: Page, title: string, opts: { priority?: 'Low' | 'Medium' | 'High'; project?: string; due?: string; description?: string } = {}) {
  await page.locator('.topbar__new').click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.locator('#task-title').fill(title);
  if (opts.description) await dialog.getByPlaceholder('Optional details').fill(opts.description);
  if (opts.priority) await dialog.getByRole('radio', { name: opts.priority }).click();
  if (opts.due) await dialog.locator('input[type=date]').fill(opts.due);
  if (opts.project) await dialog.locator('select').nth(1).selectOption({ label: opts.project });
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
}

/** Wait until the debounced IndexedDB write has finished. */
async function waitSaved(page: Page) {
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(250);
}

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('task lifecycle: create, complete, edit, delete — persists across reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page, '/#/tasks');
  await expect(page.getByText('No tasks yet')).toBeVisible();

  // validation
  await page.locator('.topbar__new').click();
  await page.getByRole('button', { name: 'Create task' }).click();
  await expect(page.getByText('Give the task a title.')).toBeVisible();
  await page.keyboard.press('Escape');

  await createTask(page, 'Draft quarterly plan', { priority: 'High', due: todayKey(), description: 'Outline Q4 priorities' });
  await createTask(page, 'Water the plants', { priority: 'Low' });
  await expect(page.locator('.trow')).toHaveCount(2);
  await expect(page.locator('.page-sub')).toContainText('2 open');

  // complete
  await page.getByRole('checkbox', { name: 'Mark “Water the plants” as done' }).click();
  await expect(page.locator('.page-sub')).toContainText('1 open · 1 completed');
  await expect(page.locator('[aria-label="Completed tasks"] .trow')).toHaveCount(1);

  // edit
  await page.getByRole('button', { name: 'Edit task: Draft quarterly plan' }).click();
  const dlg = page.getByRole('dialog', { name: 'Edit task' });
  await dlg.locator('#task-title').fill('Draft Q4 plan');
  await dlg.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Draft Q4 plan')).toBeVisible();

  // persistence
  await waitSaved(page);
  await page.reload();
  await expect(page.getByText('Draft Q4 plan')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Mark “Water the plants” as not done' })).toBeChecked();

  // dashboard reflects data
  await page.goto('/#/overview');
  await expect(page.locator('.stat', { hasText: 'Due today' }).locator('.stat__value')).toHaveText('1');
  await expect(page.locator('.stat', { hasText: 'Completed today' }).locator('.stat__value')).toHaveText('1');
  await expect(page.locator('.stat', { hasText: 'Completion rate' }).locator('.stat__value')).toHaveText('50%');

  // delete with confirmation
  await page.goto('/#/tasks');
  await page.getByRole('button', { name: 'Delete Draft Q4 plan' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete this task?' })).toBeVisible();
  await page.locator('[data-confirm]').click();
  await expect(page.getByText('Draft Q4 plan')).toHaveCount(0);
  await waitSaved(page);
  await page.reload();
  await expect(page.locator('.trow')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('filters, search, sort and kanban board', async ({ page }) => {
  await boot(page, '/#/tasks');
  await createTask(page, 'Alpha high', { priority: 'High' });
  await createTask(page, 'Bravo low', { priority: 'Low' });
  await createTask(page, 'Charlie medium overdue', { due: '2020-01-01' });

  await page.getByLabel('Search tasks').fill('bravo');
  await expect(page.locator('.trow')).toHaveCount(1);
  await page.getByLabel('Search tasks').fill('');
  await page.getByLabel('Filter by priority').selectOption('high');
  await expect(page.locator('.trow')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByLabel('Filter by due date').selectOption('overdue');
  await expect(page.locator('.trow .trow__title')).toHaveText(['Charlie medium overdue']);
  await page.getByLabel('Filter by due date').selectOption('any');
  await page.getByLabel('Sort tasks').selectOption('title');
  await expect(page.locator('.trow .trow__title')).toHaveText(['Alpha high', 'Bravo low', 'Charlie medium overdue']);

  // Kanban
  await page.getByRole('radio', { name: 'Board view' }).click();
  const todo = page.locator('.board__col--todo');
  await expect(todo.locator('.kcard')).toHaveCount(3);
  await page.getByLabel('Move “Alpha high” to').selectOption('in_progress');
  await expect(page.locator('.board__col--in_progress .kcard')).toHaveCount(1);
  // drag & drop
  await page.locator('.kcard', { hasText: 'Bravo low' }).dragTo(page.locator('.board__col--done'));
  await expect(page.locator('.board__col--done .kcard')).toHaveText(/Bravo low/);
});

test('project progress is calculated from its tasks', async ({ page }) => {
  await boot(page, '/#/projects');
  await page.getByRole('button', { name: 'New project' }).click();
  const dlg = page.getByRole('dialog', { name: 'New project' });
  await dlg.locator('#project-name').fill('Website launch');
  await dlg.locator('input[type=date]').nth(0).fill('2026-10-01');
  await dlg.locator('input[type=date]').nth(1).fill('2026-09-01');
  await dlg.getByRole('button', { name: 'Create project' }).click();
  await expect(dlg.getByText('Deadline must be on or after the start date.')).toBeVisible();
  await dlg.locator('input[type=date]').nth(1).fill('2026-12-01');
  await dlg.getByRole('button', { name: 'Create project' }).click();

  // lands on detail view
  await expect(page.getByRole('heading', { name: 'Website launch', level: 1 })).toBeVisible();
  await expect(page.locator('.proj-status .ring__big')).toHaveText('—');
  for (const t of ['Wireframes', 'Copywriting', 'Build', 'Deploy']) {
    await page.getByLabel('Quick add task to this project').fill(t);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.proj-status .ring__big')).toHaveText('0%');
  await page.getByRole('checkbox', { name: 'Mark “Wireframes” as done' }).click();
  await expect(page.locator('.proj-status .ring__big')).toHaveText('25%');
  await page.getByRole('checkbox', { name: 'Mark “Copywriting” as done' }).click();
  await expect(page.locator('.proj-status .ring__big')).toHaveText('50%');

  // shows on projects list and overview
  await page.goto('/#/projects');
  await expect(page.locator('.proj-card', { hasText: 'Website launch' })).toContainText('50%');
  await page.goto('/#/overview');
  await expect(page.locator('.mini-proj', { hasText: 'Website launch' })).toContainText('50%');

  // archive & restore
  await page.goto('/#/projects');
  await page.locator('.proj-card', { hasText: 'Website launch' }).click();
  await page.getByRole('button', { name: 'Archive' }).click();
  await page.goto('/#/projects');
  await expect(page.locator('.proj-card')).toHaveCount(0);
  await page.getByRole('radio', { name: /Archived/ }).click();
  await expect(page.locator('.proj-card')).toHaveCount(1);

  // delete project, keep tasks
  await page.locator('.proj-card').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.locator('[data-confirm]').click();
  await expect(page).toHaveURL(/#\/projects$/);
  await page.goto('/#/tasks');
  await expect(page.locator('.trow')).toHaveCount(4);
});

test('notes: create, edit, tag, pin, search, persist', async ({ page }) => {
  await boot(page, '/#/notes');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Note title').fill('Meeting with Ana');
  await page.getByLabel('Note content').fill('Discussed **budget** and the launch timeline.\n- [ ] send recap');
  await page.getByLabel('Add tag').fill('work');
  await page.keyboard.press('Enter');
  await expect(page.locator('.editor__tags .tag')).toHaveText(['#work']);
  await expect(page.locator('.editor__status')).toContainText('Saved');

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Note title').fill('Groceries');
  await page.getByLabel('Note content').fill('eggs, rice, coffee');
  await page.waitForTimeout(600);

  // search by content
  await page.getByLabel('Search notes').fill('timeline');
  await expect(page.locator('.note-item')).toHaveCount(1);
  await expect(page.locator('.note-item')).toContainText('Meeting with Ana');
  await page.getByLabel('Search notes').fill('');

  // edit existing note
  await page.locator('.note-item', { hasText: 'Meeting with Ana' }).click();
  await page.getByRole('radio', { name: 'Write' }).click();
  await page.getByLabel('Note content').fill('Updated content about the roadmap');
  await page.getByRole('button', { name: 'Pin note' }).click();
  await page.waitForTimeout(700);
  await waitSaved(page);
  await page.reload();
  await page.goto('/#/notes');
  await expect(page.locator('.note-item').first()).toContainText('Meeting with Ana'); // pinned first
  await page.getByLabel('Search notes').fill('roadmap');
  await expect(page.locator('.note-item')).toHaveCount(1);

  // delete
  await page.locator('.note-item').click();
  await page.getByRole('button', { name: 'Delete note' }).click();
  await page.locator('[data-confirm]').click();
  await page.getByLabel('Search notes').fill('');
  await expect(page.locator('.note-item')).toHaveCount(1);
});

test('goals: create, update progress, dashboard reflects it', async ({ page }) => {
  await boot(page, '/#/goals');
  await page.getByRole('button', { name: 'New goal' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New goal' });
  await dlg.locator('#goal-title').fill('Run 50 km');
  await dlg.locator('input[type=number]').nth(1).fill('0');
  await dlg.getByRole('button', { name: 'Create goal' }).click();
  await expect(dlg.getByText('Target must be a number greater than 0.')).toBeVisible();
  await dlg.locator('input[type=number]').nth(1).fill('50');
  await dlg.getByPlaceholder('books, km…').fill('km');
  await dlg.getByRole('button', { name: 'Create goal' }).click();

  const card = page.locator('.goal', { hasText: 'Run 50 km' });
  await expect(card.locator('.ring__big')).toHaveText('0%');
  await card.getByRole('button', { name: 'Increase by 5' }).click();
  await expect(card.locator('.ring__big')).toHaveText('10%');
  await card.getByLabel('Set progress value for Run 50 km').fill('25');
  await card.getByRole('button', { name: 'Log' }).click();
  await expect(card.locator('.ring__big')).toHaveText('50%');
  await expect(card.locator('.spark')).toHaveAttribute('aria-label', '2 progress updates');

  await page.goto('/#/overview');
  await expect(page.locator('.mini-goals li', { hasText: 'Run 50 km' })).toContainText('25/50 km');

  await page.goto('/#/goals');
  await page.locator('.goal').getByLabel('Set progress value for Run 50 km').fill('50');
  await page.locator('.goal').getByRole('button', { name: 'Log' }).click();
  await expect(page.getByText('Goal achieved: Run 50 km')).toBeVisible();
  await page.getByRole('radio', { name: 'Achieved' }).click();
  await expect(page.locator('.goal .pill')).toHaveText('Completed');
});

test('focus timer: start, pause, resume, complete and record', async ({ page }) => {
  await page.clock.install({ time: new Date() });
  await boot(page, '/#/focus');
  const time = page.locator('.dial__time');
  await expect(time).toHaveText('25:00');
  await page.getByTestId('timer-toggle').click();
  await expect(page.getByTestId('timer-toggle')).toHaveText(/Pause/);
  await page.clock.fastForward('05:00');
  await expect(time).toHaveText('20:00');
  await expect(page.locator('.topbar .focus-chip')).toContainText('20:00');

  // pause: time passing must not count
  await page.getByTestId('timer-toggle').click();
  await expect(page.getByTestId('timer-toggle')).toHaveText(/Resume/);
  await page.clock.fastForward('10:00');
  await expect(time).toHaveText('20:00');

  // survives refresh while paused
  await page.reload();
  await expect(page.locator('.dial__time')).toHaveText('20:00');

  // resume and finish
  await page.getByTestId('timer-toggle').click();
  await page.clock.fastForward('20:01');
  await expect(page.getByText('Focus session complete — time for a break.')).toBeVisible();
  await expect(page.locator('.dial__mode')).toContainText('Short break');
  await expect(page.locator('.session-log__item')).toHaveCount(1);
  await expect(page.locator('.stat', { hasText: 'Today' }).locator('.stat__value')).toHaveText('25m');

  // insights uses the recorded session
  await page.goto('/#/insights');
  await expect(page.locator('.stat', { hasText: 'Focus · 14d' }).locator('.stat__value')).toHaveText('25m');
  await expect(page.getByRole('img', { name: /Focus minutes per day/ })).toBeVisible();
});

test('focus timer completes a session that ended while the tab was closed', async ({ page }) => {
  await page.clock.install({ time: new Date() });
  await boot(page, '/#/focus');
  await page.getByTestId('timer-toggle').click();
  await page.clock.fastForward('01:00');
  await page.goto('about:blank');
  await page.clock.fastForward('30:00');
  await boot(page, '/#/focus');
  await expect(page.getByText(/finished while ORBIT was closed/)).toBeVisible();
  await expect(page.locator('.session-log__item')).toHaveCount(1);
});

test('export, rejected import, replace import and reset', async ({ page }) => {
  await boot(page);
  await createTask(page, 'Exported task');
  await waitSaved(page);
  await page.goto('/#/settings');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-btn').click()]);
  const file = await download.path();
  const json = JSON.parse(fs.readFileSync(file!, 'utf8'));
  expect(json.app).toBe('orbit');
  expect(json.schemaVersion).toBe(1);
  expect(json.data.tasks[0].title).toBe('Exported task');

  // malformed import is rejected with explanation, nothing changes
  await page.getByTestId('import-input').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"orbit","schemaVersion":1,"data":{"tasks":[{"id":"x","title":"","priority":"urgent"}]}}') });
  await expect(page.locator('.import-errors')).toContainText('tasks[0].title must not be empty');
  await expect(page.locator('.import-errors')).toContainText('priority must be one of');
  await page.getByTestId('import-input').setInputFiles({ name: 'junk.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await expect(page.locator('.import-errors')).toContainText('not valid JSON');
  await expect(page.locator('.counts dd').first()).toHaveText('1');

  // reset requires typing RESET
  await page.getByTestId('reset-btn').click();
  const confirmBtn = page.locator('[data-confirm]');
  await expect(confirmBtn).toBeDisabled();
  await page.getByRole('dialog').locator('input[type=text]').fill('RESET');
  await confirmBtn.click();
  await expect(page.locator('.counts dd').first()).toHaveText('0');

  // backup can be restored
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await page.locator('[data-confirm]').click();
  await expect(page.locator('.counts dd').first()).toHaveText('1');

  // reset again, then import exported file (replace)
  await page.getByTestId('reset-btn').click();
  await page.getByRole('dialog').locator('input[type=text]').fill('RESET');
  await page.locator('[data-confirm]').click();
  await expect(page.locator('.counts dd').first()).toHaveText('0');
  await page.getByTestId('import-input').setInputFiles(file!);
  await expect(page.getByRole('dialog', { name: 'Import data' })).toContainText('valid ORBIT export');
  await page.getByTestId('import-replace').click();
  await page.locator('[data-confirm]').click();
  await expect(page.locator('.counts dd').first()).toHaveText('1');

  // merge import of same file does not duplicate
  await page.getByTestId('import-input').setInputFiles(file!);
  await page.getByTestId('import-merge').click();
  await expect(page.getByText('Data merged successfully')).toBeVisible();
  await expect(page.locator('.counts dd').first()).toHaveText('1');
  await waitSaved(page);
  await page.reload();
  await page.goto('/#/tasks');
  await expect(page.getByText('Exported task')).toBeVisible();
});

test('settings persist: theme, accent, motion', async ({ page }) => {
  await boot(page, '/#/settings');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('radio', { name: 'Light' }).click();
  await page.getByRole('radio', { name: 'Ion violet' }).click();
  await page.getByRole('radio', { name: 'Reduced' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'ion');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  await waitSaved(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'ion');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  await expect(page.getByRole('radio', { name: 'Ion violet' })).toHaveAttribute('aria-checked', 'true');
});

test('command palette, global search and keyboard navigation', async ({ page }) => {
  await boot(page);
  await createTask(page, 'Prepare tax documents');
  await page.locator('body').click({ position: { x: 5, y: 500 } });

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('tax');
  await expect(palette.getByRole('option', { name: /Prepare tax documents/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Edit task' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Meta+k');
  await page.keyboard.type('insights');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/insights/);

  // palette action: create note
  await page.keyboard.press('Control+k');
  await page.keyboard.type('create note');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/notes\/n_/);

  // g + letter navigation and "c" quick-create
  await page.locator('.main').focus();
  await page.keyboard.press('g');
  await page.keyboard.press('f');
  await expect(page).toHaveURL(/#\/focus/);
  await page.keyboard.press('g');
  await page.keyboard.press('t');
  await expect(page).toHaveURL(/#\/tasks/);
  await page.keyboard.press('c');
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
  await expect(page.locator('#task-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeHidden();

  // keyboard-only navigation through sidebar
  await page.locator('.navlink', { hasText: 'Goals' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/goals/);
});

test('sample workspace + every section renders without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await boot(page);
  await page.getByTestId('load-sample').click();
  await page.locator('[data-confirm]').click();
  await expect(page.locator('.mini-proj')).toHaveCount(3);
  for (const s of ['tasks', 'projects', 'notes', 'goals', 'focus', 'insights', 'settings', 'overview']) {
    await page.goto(`/#/${s}`);
    await expect(page.locator('.page').first()).toBeVisible();
  }
  // No fabricated history: sample has no focus sessions
  await page.goto('/#/insights');
  await expect(page.locator('.stat', { hasText: 'Focus · 14d' }).locator('.stat__value')).toHaveText('0m');
  expect(errors).toEqual([]);
});
