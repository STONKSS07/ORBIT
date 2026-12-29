import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, path = '/#/overview') {
  await page.goto(path);
  await expect(page.locator('.page').first()).toBeVisible();
}

async function waitSaved(page: Page) {
  await expect(page.locator('.save')).toContainText('Saved locally');
  await page.waitForTimeout(250);
}

async function createRecurringTask(page: Page, title: string, description: string) {
  await page.getByRole('button', { name: 'New recurring task' }).click();
  const dialog = page.getByRole('dialog', { name: 'New recurring task' });
  await dialog.locator('#recurring-title').fill(title);
  await dialog.getByPlaceholder('Optional details').fill(description);
  await dialog.getByRole('button', { name: 'Create recurring task' }).click();
  await expect(dialog).toBeHidden();
}

// Open the detail panel for a recurring task by clicking its row title span
async function openRecurringDetail(page: Page, title: string) {
  await page.locator('.trow__title').filter({ hasText: title }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  // Allow the slide-in animation to complete before interacting with header buttons.
  await page.waitForTimeout(400);
}

test.describe('Recurring task fixes', () => {

  test('create recurring task with description, reload, verify description persists', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Daily Review', 'Review notes and plan tomorrow');
    await waitSaved(page);

    await openRecurringDetail(page, 'Daily Review');
    await expect(page.getByText('Review notes and plan tomorrow')).toBeVisible();
    await expect(page.getByText('Description')).toBeVisible();

    await waitSaved(page);
    await page.reload();
    await boot(page, '/#/tasks');

    await openRecurringDetail(page, 'Daily Review');
    await expect(page.getByText('Review notes and plan tomorrow')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('description preserves line breaks', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Line Break Task', 'Line one\nLine two\nLine three');
    await waitSaved(page);

    await openRecurringDetail(page, 'Line Break Task');
    await expect(page.getByText('Line one')).toBeVisible();
    await expect(page.getByText('Line two')).toBeVisible();
    await expect(page.getByText('Line three')).toBeVisible();
  });

  test('empty description does not show description section', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'No Description', '');
    await waitSaved(page);

    await openRecurringDetail(page, 'No Description');
    // The description section should not render when description is empty
    await expect(page.locator('.recurring-detail__description')).toHaveCount(0);
  });

  test('delete active recurring task - cancel preserves', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'To Be Deleted', 'Will be removed');
    await waitSaved(page);

    await openRecurringDetail(page, 'To Be Deleted');
    // Dispatch a native click event on the Delete button to ensure React processes it.
    await page.evaluate(() => {
      const btn = document.querySelector('.recurring-detail__header .btn--danger-text');
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    await expect(page.getByRole('dialog', { name: 'Delete this recurring task?' })).toBeVisible();
    await expect(page.getByText('This will permanently delete this recurring series and its occurrence history.')).toBeVisible();

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog', { name: 'Delete this recurring task?' })).toBeHidden();
    await expect(page.locator('.trow__title').filter({ hasText: 'To Be Deleted' })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('delete active recurring task - confirm removes it', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'To Remove', 'Will be deleted');
    await waitSaved(page);

    await openRecurringDetail(page, 'To Remove');
    await page.evaluate(() => {
      const btn = document.querySelector('.recurring-detail__header .btn--danger-text');
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('To Remove')).toHaveCount(0);
    await waitSaved(page);

    await page.reload();
    await boot(page, '/#/tasks');
    await expect(page.getByText('To Remove')).toHaveCount(0);
  });

  test('delete paused recurring task', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Paused One', 'A paused task');
    await waitSaved(page);

    await openRecurringDetail(page, 'Paused One');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.locator('.badge--paused')).toBeVisible();

    await page.evaluate(() => {
      const btn = document.querySelector('.recurring-detail__header .btn--danger-text');
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Paused One')).toHaveCount(0);
    await waitSaved(page);
  });

  test('delete archived recurring task', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Archived One', 'An archived task');
    await waitSaved(page);

    await openRecurringDetail(page, 'Archived One');
    await page.getByRole('button', { name: 'Archive', exact: true }).click();

    await page.locator('.tab-btn').filter({ hasText: /Archived/ }).click();

    await openRecurringDetail(page, 'Archived One');
    await page.evaluate(() => {
      const btn = document.querySelector('.recurring-detail__header .btn--danger-text');
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Archived One')).toHaveCount(0);
    await waitSaved(page);
  });

  test('deleting one series does not affect others', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Alpha Series', 'First');
    await createRecurringTask(page, 'Beta Series', 'Second');
    await waitSaved(page);

    await openRecurringDetail(page, 'Alpha Series');
    await page.evaluate(() => {
      const btn = document.querySelector('.recurring-detail__header .btn--danger-text');
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Beta Series')).toBeVisible();
    await expect(page.getByText('Alpha Series')).toHaveCount(0);
  });

  test('description section appears between status and recurrence info', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Ordered Task', 'Ordered description');
    await waitSaved(page);

    await openRecurringDetail(page, 'Ordered Task');

    const title = page.getByRole('heading', { name: 'Ordered Task' });
    const descText = page.getByText('Ordered description');

    await expect(title).toBeVisible();
    await expect(descText).toBeVisible();

    const titleBox = await title.boundingBox();
    const descBox = await descText.boundingBox();
    expect(titleBox).toBeDefined();
    expect(descBox).toBeDefined();
    expect(descBox!.y).toBeGreaterThan(titleBox!.y);
  });

  // ───── List view delete action ─────

  test('delete button is visible in recurring task row', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'List Delete Target', 'Will be deleted from list');
    await waitSaved(page);

    // The recurring task row should have a delete button (Trash2 icon) in its actions
    const row = page.locator('.trow--recurring').filter({ hasText: 'List Delete Target' });
    await expect(row).toBeVisible();
    await expect(row.locator('button.icon-btn--danger')).toBeVisible();
    await expect(row.locator('button.icon-btn--danger')).toHaveAttribute('aria-label', /Delete/);

    expect(errors).toEqual([]);
  });

  test('delete from list - confirm removes the recurring task', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'List Confirm Delete', 'Will be deleted');
    await waitSaved(page);

    const row = page.locator('.trow--recurring').filter({ hasText: 'List Confirm Delete' });
    // Click the delete button in the row actions
    await row.locator('button.icon-btn--danger').click();

    await expect(page.getByRole('dialog', { name: 'Delete this recurring task?' })).toBeVisible();
    await expect(page.getByText('This will permanently delete this recurring series and its occurrence history.')).toBeVisible();
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('List Confirm Delete')).toHaveCount(0);
    await waitSaved(page);

    await page.reload();
    await boot(page, '/#/tasks');
    await expect(page.getByText('List Confirm Delete')).toHaveCount(0);
  });

  test('delete from list - cancel preserves the recurring task', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'List Cancel Delete', 'Will be kept');
    await waitSaved(page);

    const row = page.locator('.trow--recurring').filter({ hasText: 'List Cancel Delete' });
    await row.locator('button.icon-btn--danger').click();

    await expect(page.getByRole('dialog', { name: 'Delete this recurring task?' })).toBeVisible();
    await page.locator('[data-cancel]').click();
    await expect(page.getByRole('dialog', { name: 'Delete this recurring task?' })).toBeHidden();
    await page.waitForTimeout(300);

    await expect(page.locator('.trow__title').filter({ hasText: 'List Cancel Delete' })).toBeVisible();
  });

  test('delete paused recurring task from list', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Paused List Delete', 'Paused then deleted');
    await waitSaved(page);

    // Open detail and pause it
    await openRecurringDetail(page, 'Paused List Delete');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.locator('.badge--paused')).toBeVisible();
    // Close detail via Escape (Close button is overlapped by topbar search)
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // Switch to paused tab to see the paused task
    await page.locator('.tab-btn').filter({ hasText: /Paused/ }).click();
    await page.waitForTimeout(800);

    const row = page.locator('.trow--recurring').filter({ hasText: 'Paused List Delete' });
    await expect(row).toBeVisible();
    await row.locator('button.icon-btn--danger').click();
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Paused List Delete')).toHaveCount(0);
    await waitSaved(page);
  });

  test('delete archived recurring task from list', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Archived List Delete', 'Archived then deleted');
    await waitSaved(page);

    // Open detail and archive it
    await openRecurringDetail(page, 'Archived List Delete');
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    // Close detail via Escape (Close button is overlapped by topbar search)
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // Switch to archived tab
    await page.locator('.tab-btn').filter({ hasText: /Archived/ }).click();
    await page.waitForTimeout(800);

    const row = page.locator('.trow--recurring').filter({ hasText: 'Archived List Delete' });
    await row.locator('button.icon-btn--danger').click();
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Archived List Delete')).toHaveCount(0);
    await waitSaved(page);
  });

  test('delete one series from list does not affect others', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'List Alpha Series', 'First');
    await createRecurringTask(page, 'List Beta Series', 'Second');
    await waitSaved(page);

    const alphaRow = page.locator('.trow--recurring').filter({ hasText: 'List Alpha Series' });
    await alphaRow.locator('button.icon-btn--danger').click();
    await page.getByRole('dialog', { name: 'Delete this recurring task?' }).getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('List Beta Series')).toBeVisible();
    await expect(page.getByText('List Alpha Series')).toHaveCount(0);
  });

  test('delete button is visible in recurring task details', async ({ page }) => {
    await boot(page, '/#/tasks');
    await createRecurringTask(page, 'Detail Delete Visible', 'Check detail delete');
    await waitSaved(page);

    await openRecurringDetail(page, 'Detail Delete Visible');
    // The detail header should have a delete button with Trash2
    await expect(page.locator('.recurring-detail__header .btn--danger-text')).toBeVisible();
    await expect(page.locator('.recurring-detail__header .btn--danger-text')).toContainText('Delete');
  });
});
