import { test, expect, type Page } from '@playwright/test';

async function waitAppReady(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('.boot')).toBeHidden({ timeout: 25_000 });
  await expect(page.locator('.app')).toBeVisible({ timeout: 25_000 });
}

async function seedIndexedDB(page: Page, fixture: Record<string, unknown>) {
  await page.goto('/#/overview', { waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  await page.evaluate(async (data) => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('orbit', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(data, 'data');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, fixture);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  await page.waitForTimeout(220);
}

function localDateKey(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function localMs(offsetDays = 0, hour = 12): number {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

function makeBaseSettings(overrides: Record<string, unknown> = {}) {
  return {
    theme: 'dark',
    accent: 'ion',
    motion: 'reduce',
    sound: true,
    desktopNotifications: false,
    autoStartBreaks: false,
    sidebarCollapsed: false,
    language: 'pt-MZ',
    profile: 'intelligent',
    graphics3dEnabled: false,
    graphics3dAutoRotate: false,
    graphics3dQuality: 'economy',
    graphics3dSuspendOffscreen: true,
    graphics3dAdaptiveLimits: true,
    glassMode: 'immersive',
    memoryEnabled: true,
    ...overrides,
  };
}

function makeBaseFixture(overrides: Record<string, unknown> = {}) {
  return {
    projects: [],
    tasks: [],
    notes: [],
    goals: [],
    focusSessions: [],
    activity: [],
    recurringTasks: [],
    performanceHistory: [],
    memories: [],
    memoryTombstones: [],
    settings: makeBaseSettings(),
    ...overrides,
  };
}

test.describe('ORBIT UI/UX Refinement & Real Data Visualization', () => {
  test('Overview WeeklyRhythmChart: 7 equal tracks, zero fake bars when empty, message below SVG', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(page, makeBaseFixture());

    const tracks = page.locator('[data-testid="rhythm-track"]');
    await expect(tracks).toHaveCount(7);
    const bars = page.locator('[data-testid="rhythm-bar"]');
    await expect(bars).toHaveCount(0);

    const trackBoxes = await tracks.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { y: r.y, h: r.height };
      }),
    );
    const first = trackBoxes[0];
    for (const b of trackBoxes) {
      expect(Math.abs(b.h - first.h)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(b.y - first.y)).toBeLessThanOrEqual(0.5);
    }

    const msg = page.locator('.ov-chart-empty-pill');
    await expect(msg).toBeVisible();
    await expect(msg).toContainText('Complete tarefas para ver o seu ritmo semanal.');
    const svgBox = await page.locator('.ov-rhythm__canvas svg').boundingBox();
    const msgBox = await msg.boundingBox();
    const panelBox = await page.locator('.panel--prod').boundingBox();
    expect(msgBox!.y).toBeGreaterThanOrEqual(svgBox!.y + svgBox!.height - 1);
    expect(msgBox!.y + msgBox!.height).toBeLessThanOrEqual(panelBox!.y + panelBox!.height + 1);
  });

  test('Overview WeeklyRhythmChart: fills only days with real completed tasks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const d2 = localDateKey(-2);
    const today = localDateKey(0);
    await seedIndexedDB(
      page,
      makeBaseFixture({
        tasks: [
          { id: 't1', title: 'Task A', description: '', priority: 'medium', status: 'done', dueDate: d2, projectId: null, createdAt: localMs(-3), updatedAt: localMs(-2), completedAt: localMs(-2, 10) },
          { id: 't2', title: 'Task B', description: '', priority: 'high', status: 'done', dueDate: today, projectId: null, createdAt: localMs(-1), updatedAt: localMs(0, 9), completedAt: localMs(0, 9) },
          { id: 't3', title: 'Task C', description: '', priority: 'low', status: 'done', dueDate: today, projectId: null, createdAt: localMs(-1), updatedAt: localMs(0, 11), completedAt: localMs(0, 11) },
        ],
      }),
    );

    const tracks = page.locator('[data-testid="rhythm-track"]');
    await expect(tracks).toHaveCount(7);
    const trackHeights = await tracks.evaluateAll((els) => els.map((el) => Number(el.getAttribute('height'))));
    expect(new Set(trackHeights).size).toBe(1);

    const bars = page.locator('[data-testid="rhythm-bar"]');
    await expect(bars).toHaveCount(2);
    const barData = await bars.evaluateAll((els) =>
      els.map((el) => ({ day: el.getAttribute('data-day'), value: Number(el.getAttribute('data-value')) })),
    );
    expect(barData).toEqual([
      { day: d2, value: 1 },
      { day: today, value: 2 },
    ]);
    await expect(page.locator('.ov-chart-empty-pill')).toHaveCount(0);
  });

  test('Performance Markets: strictly 4 periods (7D, 30D, 90D, 1A/1Y), no ALL', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(
      page,
      makeBaseFixture({
        tasks: [
          { id: 't1', title: 'Task 1', description: '', priority: 'medium', status: 'done', dueDate: localDateKey(-1), projectId: null, createdAt: localMs(-2), updatedAt: localMs(-1), completedAt: localMs(-1) },
        ],
        activity: [
          { id: 'a1', kind: 'task', verb: 'activity.createdTask', label: 'Task 1', refId: 't1', at: localMs(-2) },
          { id: 'a2', kind: 'task', verb: 'activity.completedTask', label: 'Task 1', refId: 't1', at: localMs(-1) },
        ],
      }),
    );

    const buttons = page.locator('.performance-markets__period button');
    await expect(buttons).toHaveCount(4);
    expect(await buttons.allTextContents()).toEqual(['7D', '30D', '90D', '1A']);
    await buttons.nth(3).click();
    await expect(buttons.nth(3)).toHaveAttribute('aria-pressed', 'true');

    // Switch to English and verify 1Y
    await page.goto('/#/settings');
    await page.getByRole('radio', { name: 'English' }).click();
    await page.goto('/#/overview');
    const enButtons = page.locator('.performance-markets__period button');
    await expect(enButtons).toHaveCount(4);
    expect(await enButtons.allTextContents()).toEqual(['7D', '30D', '90D', '1Y']);
  });

  test('Sidebar: no numeric codes, pill active item, lock icon, no backdrop-filter', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(page, makeBaseFixture());

    await expect(page.locator('.navlink__code')).toHaveCount(0);
    const activeRadius = await page.locator('.navlink.is-active').evaluate((el) => getComputedStyle(el).borderRadius);
    expect(parseFloat(activeRadius)).toBeGreaterThanOrEqual(20);
    const sidebarBf = await page.locator('.sidebar').evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(sidebarBf).toBe('none');
    await expect(page.locator('.sidebar__local svg')).toBeVisible();
    await page.locator('.sidebar__collapse').click();
    await expect(page.locator('.sidebar')).toHaveClass(/is-collapsed/);
  });

  test('Goals: Evolução real section definitively removed in PT-MZ & EN with 0, 1, and many goals', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    const assertNoEvolucaoReal = async () => {
      await expect(page.locator('#goal-progress-history')).toHaveCount(0);
      await expect(page.locator('.goal-history-panel')).toHaveCount(0);
      await expect(page.locator('.goal-history-wrap')).toHaveCount(0);
      await expect(page.locator('[data-testid="goal-history-svg"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="goal-history-filter"]')).toHaveCount(0);
      await expect(page.locator('.goal-terminal')).toHaveCount(0);
      await expect(page.getByText('Evolução real', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Progresso dos objetivos ao longo do tempo', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Real evolution', { exact: true })).toHaveCount(0);
    };

    // 0 goals
    await seedIndexedDB(page, makeBaseFixture({ goals: [] }));
    await page.goto('/#/goals');
    await assertNoEvolucaoReal();

    // 1 goal
    await seedIndexedDB(
      page,
      makeBaseFixture({
        goals: [
          {
            id: 'g1',
            title: 'Exames Passados',
            description: 'Sem histórico',
            targetDate: localDateKey(30),
            target: 7,
            current: 2,
            unit: 'exames',
            createdAt: localMs(-5),
            updatedAt: localMs(-2),
            completedAt: null,
            log: [{ at: localMs(-2, 10), value: 2, target: 7 }],
          },
        ],
      }),
    );
    await page.goto('/#/goals');
    await assertNoEvolucaoReal();

    // Many goals + English mode
    const d1 = localMs(-10, 9);
    await seedIndexedDB(
      page,
      makeBaseFixture({
        goals: Array.from({ length: 4 }, (_, i) => ({
          id: `g_${i}`,
          title: `Objetivo ${i + 1}`,
          description: '',
          targetDate: localDateKey(10 + i),
          target: 10,
          current: i + 2,
          unit: 'pts',
          createdAt: localMs(-12),
          updatedAt: d1,
          completedAt: null,
          log: [
            { at: d1, value: i + 1, target: 10 },
            { at: localMs(-2, 11), value: i + 2, target: 10 },
          ],
        })),
      }),
    );
    await page.goto('/#/goals');
    await assertNoEvolucaoReal();

    // Check clean bottom balance (no leftover giant trailing wrapper after .goal-grid)
    const spacing = await page.evaluate(() => {
      const pageEl = document.querySelector('.page--goals')!;
      const gridEl = document.querySelector('.goal-grid')!;
      return pageEl.getBoundingClientRect().bottom - gridEl.getBoundingClientRect().bottom;
    });
    expect(spacing).toBeLessThanOrEqual(80);

    await page.goto('/#/settings');
    await page.getByRole('radio', { name: 'English' }).click();
    await page.goto('/#/goals');
    await assertNoEvolucaoReal();
  });

  test('Goals: top KPI labels fixed, mini-chart empty/1/multi observations, CRUD + reload persistence', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Legacy goal with empty log
    await seedIndexedDB(
      page,
      makeBaseFixture({
        goals: [
          { id: 'g1', title: 'Exames Passados', description: 'Sem histórico', targetDate: localDateKey(30), target: 7, current: 2, unit: 'exames', createdAt: localMs(-5), updatedAt: localMs(-2), completedAt: null, log: [] },
        ],
      }),
    );

    await page.goto('/#/goals');
    await expect(page.locator('.page--goals')).toBeVisible();
    await expect(page.locator('.page-sub')).not.toHaveText(/^Objetivos$/);
    await expect(page.locator('.page--goals .stat__label').first()).toHaveText('Objetivos');
    await expect(page.locator('[data-testid="goal-mini-point"]')).toHaveCount(0);

    // Log 1st real observation today (+1) -> 1 point, 0 segments
    await page.getByRole('button', { name: /Aumentar 1/i }).click();
    await expect(page.locator('[data-testid="goal-mini-point"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="goal-mini-segment"]')).toHaveCount(0);

    // Log 2nd real observation same day (+1) -> 2 points, 1 blue 'up' segment
    await page.getByRole('button', { name: /Aumentar 1/i }).click();
    await expect(page.locator('[data-testid="goal-mini-point"]')).toHaveCount(2);
    await expect(page.locator('[data-testid="goal-mini-segment"]').first()).toHaveAttribute('data-direction', 'up');

    // Wait for debounced IndexedDB save and reload to verify persistence
    await page.waitForTimeout(450);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppReady(page);
    await page.goto('/#/goals');
    await expect(page.locator('[data-testid="goal-mini-point"]')).toHaveCount(2);
    await expect(page.locator('[data-testid="goal-mini-segment"]').first()).toHaveAttribute('data-direction', 'up');

    // Log a decrease (-1) -> produces red 'down' segment
    await page.getByRole('button', { name: /Diminuir 1/i }).click();
    await expect(page.locator('[data-testid="goal-mini-point"]')).toHaveCount(3);
    await expect(page.locator('[data-testid="goal-mini-segment"]').nth(1)).toHaveAttribute('data-direction', 'down');

    // Create a second goal via UI -> persists across reload
    await page.getByRole('button', { name: /Novo objetivo/i }).click();
    const modal = page.locator('.modal');
    await expect(modal).toBeVisible();
    await modal.getByLabel(/Título/i).fill('Meta Nova');
    await modal.getByLabel('Meta', { exact: true }).fill('4');
    await modal.getByLabel(/Atual/i).fill('4');
    await modal.getByRole('button', { name: /Criar objetivo/i }).click();
    await expect(modal).toBeHidden();
    await page.getByRole('radio', { name: /Todas/i }).click();
    await expect(page.locator('.goal')).toHaveCount(2);

    await page.waitForTimeout(450);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppReady(page);
    await page.goto('/#/goals');
    await page.getByRole('radio', { name: /Todas/i }).click();
    await expect(page.locator('.goal')).toHaveCount(2);

    // Delete first goal via UI -> persists across reload
    await page.getByRole('button', { name: /Eliminar Exames Passados/i }).click();
    const confirmModal = page.locator('.modal');
    await expect(confirmModal).toBeVisible();
    await confirmModal.getByRole('button', { name: /Eliminar/i }).click();
    await expect(confirmModal).toBeHidden();
    await expect(page.locator('.goal')).toHaveCount(1);

    await page.waitForTimeout(450);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppReady(page);
    await page.goto('/#/goals');
    await page.getByRole('radio', { name: /Todas/i }).click();
    await expect(page.locator('.goal')).toHaveCount(1);
    await expect(page.locator('.goal__title')).toHaveText('Meta Nova');
  });

  test('Goal mini-chart: compact technical canvas, smooth curves, keyboard tooltip & horizontal drag-to-pan (ZERO scrollbar)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const longLog = Array.from({ length: 30 }, (_, i) => ({
      at: localMs(-(30 - i), 12),
      value: (i % 7) + 1,
      target: 10,
    }));

    await seedIndexedDB(
      page,
      makeBaseFixture({
        goals: [
          {
            id: 'g_long',
            title: 'Meta Longa',
            description: '30 observações reais',
            targetDate: localDateKey(30),
            target: 10,
            current: 2,
            unit: 'pts',
            createdAt: localMs(-35),
            updatedAt: localMs(-1, 12),
            completedAt: null,
            log: longLog,
          },
        ],
      }),
    );

    await page.goto('/#/goals');
    const mini = page.locator('[data-testid="goal-mini-chart"]').first();
    const miniBox = await mini.boundingBox();
    const miniSvg = mini.locator('svg');
    const miniSvgBox = await miniSvg.boundingBox();
    expect(miniSvgBox!.height).toBeLessThanOrEqual(42);
    expect(miniBox!.height).toBeLessThanOrEqual(78);

    await expect(mini.locator('.goal-mini__canvas')).toBeVisible();
    expect(await mini.locator('.goal-mini__grid').count()).toBeGreaterThanOrEqual(3);
    expect(await mini.locator('.goal-mini__grid-minor').count()).toBeGreaterThanOrEqual(3);
    const miniCanvasBf = await mini.locator('.goal-mini__canvas').evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(miniCanvasBf).toBe('none');
    await expect(miniSvg.locator('title')).toHaveCount(0);

    // Smooth Bezier curve paths ('C' command)
    const firstCurveD = await mini.locator('[data-testid="goal-mini-segment"]').first().getAttribute('d');
    expect(firstCurveD).toContain('C');

    // ZERO scrollbar inside mini-chart canvas (overflow stays visible so floating tooltip isn't clipped)
    const scrollInfo = await mini.locator('.goal-mini__canvas').evaluate((el) => ({
      overflowX: getComputedStyle(el).overflowX,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(['auto', 'scroll']).not.toContain(scrollInfo.overflowX);
    expect(scrollInfo.scrollWidth).toBeLessThanOrEqual(scrollInfo.clientWidth + 1);

    // Horizontal drag-to-pan across >24 entries (drag right -> older history, drag left -> clamps at 0)
    await expect(miniSvg).toHaveAttribute('data-can-pan', 'true');
    await expect(miniSvg).toHaveAttribute('data-pan-offset', '0');

    await miniSvg.scrollIntoViewIfNeeded();
    const box = await miniSvg.boundingBox();
    const startX = box!.x + box!.width * 0.25;
    const startY = box!.y + box!.height * 0.5;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    for (let step = 1; step <= 8; step++) {
      await page.mouse.move(startX + (step / 8) * (box!.width * 0.6), startY);
    }
    await page.mouse.up();
    expect(Number(await miniSvg.getAttribute('data-pan-offset'))).toBeGreaterThan(0);

    const rightX = box!.x + box!.width * 0.85;
    await page.mouse.move(rightX, startY);
    await page.mouse.down();
    for (let step = 1; step <= 10; step++) {
      await page.mouse.move(rightX - (step / 10) * (box!.width * 0.7), startY);
    }
    await page.mouse.up();
    await expect(miniSvg).toHaveAttribute('data-pan-offset', '0');

    // Keyboard tooltip displays real date/time, prev -> curr, %, direction, and delta
    await miniSvg.focus();
    await miniSvg.press('End');
    const miniTip = mini.locator('[data-testid="goal-mini-tooltip"]');
    await expect(miniTip).toBeVisible();
    await expect(miniTip).toContainText('→');
    await expect(miniTip).toContainText('%');
    await expect(miniTip).toContainText(/Subida|Descida|Sem variação/);
    await expect(miniTip).toContainText('pp');
    await miniSvg.press('Escape');
    await expect(miniTip).toHaveCount(0);
  });

  test('TopBar: 3 floating pill capsules aligned across desktop, tablet, mobile + functional search/Ctrl+K/bell/theme', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(page, makeBaseFixture());

    const topbarBf = await page.locator('.topbar').evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(topbarBf).toBe('none');

    const crumbBox = await page.locator('.topbar__crumb').boundingBox();
    const searchBox = await page.locator('.topbar__search-wrap').boundingBox();
    const rightBox = await page.locator('.topbar__right').boundingBox();

    expect(crumbBox).not.toBeNull();
    expect(searchBox).not.toBeNull();
    expect(rightBox).not.toBeNull();

    // All 3 capsules share the same height and vertical alignment with zero overlap
    expect(Math.abs(crumbBox!.height - searchBox!.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(searchBox!.height - rightBox!.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(crumbBox!.y - searchBox!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(searchBox!.y - rightBox!.y)).toBeLessThanOrEqual(2);
    expect(crumbBox!.x + crumbBox!.width).toBeLessThan(searchBox!.x);
    expect(searchBox!.x + searchBox!.width).toBeLessThan(rightBox!.x);

    // Search trigger opens command palette; Ctrl+K opens & Escape closes
    await page.locator('.search-trigger').click();
    await expect(page.locator('.palette')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.palette')).toBeHidden();
    await page.keyboard.press('Control+k');
    await expect(page.locator('.palette')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.palette')).toBeHidden();

    // Bell icon normalized to 16px, save indicator visible, theme toggle works
    const bellSvg = page.locator('.proactive-bell__btn svg');
    if (await bellSvg.isVisible().catch(() => false)) {
      const bellRect = await bellSvg.boundingBox();
      expect(Math.round(bellRect!.width)).toBe(16);
      expect(Math.round(bellRect!.height)).toBe(16);
    }
    await expect(page.locator('.topbar .save')).toBeVisible();
    await page.locator('.topbar__theme-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.locator('.topbar__theme-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Tablet & mobile: zero overflow, zero overlapping capsules
    for (const vp of [
      { width: 1024, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(120);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `TopBar overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
      const sBox = await page.locator('.topbar__search-wrap').boundingBox();
      const rBox = await page.locator('.topbar__right').boundingBox();
      expect(sBox!.x + sBox!.width, `Overlap at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(rBox!.x + 1);
    }
  });

  test('Goal mini-chart: directional colors (up=blue, down=red, flat=neutral) across themes & all 5 accents', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const values = [1, 3, 5, 5, 4, 2, 4, 6];
    const multiDayLog = values.map((v, i) => ({
      at: localMs(-(values.length - i), 12),
      value: v,
      target: 7,
    }));
    await seedIndexedDB(
      page,
      makeBaseFixture({
        goals: [
          {
            id: 'g_dense',
            title: 'Exames Finais',
            description: 'Histórico multi-dia',
            targetDate: localDateKey(10),
            target: 7,
            current: 6,
            unit: 'exames',
            createdAt: localMs(-12),
            updatedAt: localMs(-1),
            completedAt: null,
            log: multiDayLog,
          },
        ],
      }),
    );

    await page.goto('/#/goals');
    await expect(page.locator('[data-testid="goal-mini-chart"]')).toBeVisible();
    await expect(page.locator('[data-testid="goal-history-svg"]')).toHaveCount(0);

    // Every observation has strictly increasing X position
    const xs = await page.locator('[data-testid="goal-mini-point"]').evaluateAll((els) =>
      els.map((el) => Number(el.getAttribute('cx'))),
    );
    expect(xs.length).toBe(values.length);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    }

    // Mini-chart contains up, down, and flat segments
    await expect(page.locator('[data-testid="goal-mini-segment"][data-direction="up"]').first()).toBeVisible();
    await expect(page.locator('[data-testid="goal-mini-segment"][data-direction="down"]').first()).toBeVisible();
    const flatSeg = page.locator('[data-testid="goal-mini-segment"][data-direction="flat"]').first();
    await expect(flatSeg).toBeAttached();
    await expect(flatSeg).toHaveCSS('opacity', '1');
    await expect(flatSeg).toHaveAttribute('stroke', 'var(--trend-flat)');

    // Directional colors stay strictly blue/red regardless of accent across dark and light themes
    const accents = ['electric', 'mint', 'ion', 'solar', 'plasma'] as const;
    for (const theme of ['dark', 'light'] as const) {
      for (const accent of accents) {
        await page.evaluate(
          ({ th, ac }) => {
            document.documentElement.setAttribute('data-theme', th);
            document.documentElement.setAttribute('data-accent', ac);
          },
          { th: theme, ac: accent },
        );
        const colors = await page.evaluate(() => {
          const upEl = document.querySelector('[data-testid="goal-mini-segment"][data-direction="up"]')!;
          const downEl = document.querySelector('[data-testid="goal-mini-segment"][data-direction="down"]')!;
          const root = getComputedStyle(document.documentElement);
          return {
            upToken: root.getPropertyValue('--trend-up').trim(),
            downToken: root.getPropertyValue('--trend-down').trim(),
            upStroke: getComputedStyle(upEl).stroke,
            downStroke: getComputedStyle(downEl).stroke,
          };
        });
        expect(colors.upToken, `${theme}/${accent} up`).toBe(theme === 'dark' ? '#3b82ff' : '#2563eb');
        expect(colors.downToken, `${theme}/${accent} down`).toBe(theme === 'dark' ? '#ff4d5e' : '#dc2626');
        expect(colors.upStroke).toBe(theme === 'dark' ? 'rgb(59, 130, 255)' : 'rgb(37, 99, 235)');
        expect(colors.downStroke).toBe(theme === 'dark' ? 'rgb(255, 77, 94)' : 'rgb(220, 38, 38)');
      }
    }

    // Zero backdrop-filter on mini-chart container
    const bf = await page.evaluate(() => getComputedStyle(document.querySelector('.goal-mini')!).backdropFilter);
    expect(bf).toBe('none');
  });

  test('Overview keeps real-data guard: zero .premium-chart when IndexedDB has no real events', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(page, makeBaseFixture());
    await expect(page.locator('.performance-markets')).toBeVisible();
    await expect(page.locator('.premium-chart')).toHaveCount(0);
  });

  test('Focus: distinct headers and aligned side panel bottom on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(page, makeBaseFixture());
    await page.goto('/#/focus');
    await expect(page.locator('.focus-options-panel .panel__title')).toHaveText('Opções de foco');
    await expect(page.locator('.focus-log-panel .panel__title')).toHaveText('Sessões concluídas');
    const dialBox = await page.locator('.focus-dial').boundingBox();
    const sideBox = await page.locator('.focus-side').boundingBox();
    expect(Math.abs(dialBox!.y + dialBox!.height - (sideBox!.y + sideBox!.height))).toBeLessThanOrEqual(4);
  });

  test('Intelligence: 100% ring contrast in dark & light themes + non-truncated hints', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(
      page,
      makeBaseFixture({
        goals: [
          { id: 'g1', title: 'Meta Concluída', description: '', targetDate: null, target: 5, current: 5, unit: 'itens', createdAt: localMs(-5), updatedAt: localMs(0), completedAt: localMs(0), log: [{ at: localMs(0), value: 5, target: 5 }] },
        ],
      }),
    );

    await page.goto('/#/intelligence');
    await expect(page.locator('.page--intelligence')).toBeVisible();
    const darkFill = await page.locator('.progress-ring__text').first().evaluate((el) => getComputedStyle(el).fill);
    expect(darkFill).toBe('rgb(255, 255, 255)');
    const hintWhiteSpace = await page.locator('.page--intelligence .stat__hint').first().evaluate((el) => getComputedStyle(el).whiteSpace);
    expect(hintWhiteSpace).toBe('normal');

    // Light theme keeps dark high-contrast text
    await page.goto('/#/settings');
    await page.getByRole('radiogroup', { name: /Tema/i }).getByRole('radio', { name: /Claro/i }).click();
    await page.goto('/#/intelligence');
    const lightFill = await page.locator('.progress-ring__text').first().evaluate((el) => getComputedStyle(el).fill);
    expect(lightFill).not.toBe('rgb(255, 255, 255)');
  });

  test('Settings: Notifications moved below Language without duplication', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(page, makeBaseFixture());
    await page.goto('/#/settings');
    const notifPanels = page.locator('.settings-panel').filter({ has: page.locator('.panel__title', { hasText: 'Notificações' }) });
    await expect(notifPanels).toHaveCount(1);
    const langPanel = page.locator('.settings-panel').filter({ has: page.locator('.panel__title', { hasText: 'Idioma' }) });
    const langBox = await langPanel.boundingBox();
    const notifBox = await notifPanels.boundingBox();
    expect(notifBox!.y).toBeGreaterThan(langBox!.y + langBox!.height - 1);
    expect(Math.abs(notifBox!.x - langBox!.x)).toBeLessThanOrEqual(2);
    // Display eyebrow fixed
    const displayEyebrow = page.locator('.settings-panel').first().locator('.panel__label');
    await expect(displayEyebrow).toHaveText('Aparência');
  });

  test('Overview Productivity ring: clean 44% rendering, no selection box, no clipped glow across themes, accents & glass modes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const doneTasks = Array.from({ length: 4 }, (_, i) => ({
      id: `done_${i}`,
      title: `Concluída ${i + 1}`,
      description: '',
      priority: 'medium',
      status: 'done',
      dueDate: localDateKey(0),
      projectId: null,
      createdAt: localMs(-2),
      updatedAt: localMs(0, 9 + i),
      completedAt: localMs(0, 9 + i),
    }));
    const openTasks = Array.from({ length: 5 }, (_, i) => ({
      id: `open_${i}`,
      title: `Aberta ${i + 1}`,
      description: '',
      priority: 'medium',
      status: 'todo',
      dueDate: localDateKey(1),
      projectId: null,
      createdAt: localMs(-1),
      updatedAt: localMs(0, 8),
      completedAt: null,
    }));
    await seedIndexedDB(page, makeBaseFixture({ tasks: [...doneTasks, ...openTasks] }));

    const ring = page.locator('.panel--prod .prod-summary .ring');
    const big = ring.locator('.ring__big');
    const small = ring.locator('.ring__small');
    const svg = ring.locator('svg');

    await expect(big).toHaveText('44%');
    await expect(svg).toHaveCSS('overflow', 'visible');
    const svgBox = await svg.boundingBox();
    expect(Math.round(svgBox!.width)).toBe(92);
    expect(Math.round(svgBox!.height)).toBe(92);

    // Check dark/light × 5 accents × 3 glass modes
    const accents = ['electric', 'mint', 'ion', 'solar', 'plasma'] as const;
    const glassModes = ['off', 'balanced', 'immersive'] as const;
    for (const theme of ['dark', 'light'] as const) {
      for (const accent of accents) {
        for (const glass of glassModes) {
          await page.evaluate(
            ({ th, ac, gl }) => {
              document.documentElement.setAttribute('data-theme', th);
              document.documentElement.setAttribute('data-accent', ac);
              document.documentElement.setAttribute('data-glass', gl);
            },
            { th: theme, ac: accent, gl: glass },
          );
          const styles = await page.evaluate(() => {
            const b = document.querySelector('.panel--prod .ring__big')!;
            const s = document.querySelector('.panel--prod .ring__small')!;
            const bs = getComputedStyle(b);
            const ss = getComputedStyle(s);
            const root = getComputedStyle(document.documentElement);
            return {
              bigBg: bs.backgroundColor,
              bigShadow: bs.textShadow,
              bigFilter: bs.filter,
              bigSelect: bs.userSelect,
              bigColor: bs.color,
              smallBg: ss.backgroundColor,
              smallShadow: ss.textShadow,
              smallFilter: ss.filter,
              smallSelect: ss.userSelect,
              textToken: root.getPropertyValue('--text').trim(),
            };
          });
          const label = `${theme}/${accent}/${glass}`;
          expect(styles.bigBg, label).toBe('rgba(0, 0, 0, 0)');
          expect(styles.bigShadow, label).toBe('none');
          expect(styles.bigFilter, label).toBe('none');
          expect(styles.bigSelect, label).toBe('none');
          expect(styles.smallBg, label).toBe('rgba(0, 0, 0, 0)');
          expect(styles.smallShadow, label).toBe('none');
          expect(styles.smallFilter, label).toBe('none');
          expect(styles.smallSelect, label).toBe('none');
          if (theme === 'dark') {
            expect(styles.bigColor, label).toBe('rgb(230, 234, 240)');
          } else {
            expect(styles.bigColor, label).toBe('rgb(14, 19, 25)');
          }
        }
      }
    }

    // Attempt double-click + drag selection over the ring -> must select NOTHING
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.setAttribute('data-accent', 'ion');
      document.documentElement.setAttribute('data-glass', 'immersive');
    });
    await ring.scrollIntoViewIfNeeded();
    const box = await ring.boundingBox();
    await page.mouse.dblclick(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.move(box!.x + 12, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width - 12, box!.y + box!.height / 2);
    await page.mouse.up();
    const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    expect(selectedText).toBe('');
  });

  test('Custom Wallpaper: PNG/JPEG/WebP, fake file rejection, Immersive ambient light removal, framing & restore default', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedIndexedDB(
      page,
      makeBaseFixture({
        tasks: [
          { id: 't_keep', title: 'Tarefa Preservada', description: '', priority: 'medium', status: 'todo', dueDate: localDateKey(0), projectId: null, createdAt: localMs(-1), updatedAt: localMs(0), completedAt: null },
        ],
      }),
    );

    // Helper: create real decodable PNG, JPEG, and WebP images via in-page canvas (no distortion tests)
    const images = await page.evaluate(async () => {
      async function gen(w: number, h: number, mime: string, color: string) {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
        const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), mime, 0.92));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      }
      return {
        pngLandscape: await gen(320, 180, 'image/png', '#1a3a5f'),
        jpegPortrait: await gen(180, 320, 'image/jpeg', '#3f2247'),
        webpUltrawide: await gen(420, 120, 'image/webp', '#184438'),
      };
    });

    await page.goto('/#/settings');
    await expect(page.locator('[data-testid="wallpaper-settings-panel"]')).toBeVisible();
    await expect(page.locator('[data-testid="wallpaper-current-name"]')).toHaveText('Fundo padrão do ORBIT');
    await expect(page.locator('[data-testid="app-wallpaper"]')).toHaveCount(0);

    // Verify Immersive ambient pseudo-element is active by default
    const defaultAmb = await page.evaluate(() => getComputedStyle(document.body, '::before').display);
    expect(defaultAmb).not.toBe('none');

    const fileInput = page.locator('[data-testid="wallpaper-file-input"]');

    // 1. Apply horizontal PNG
    await fileInput.setInputFiles({
      name: 'paisagem.png',
      mimeType: 'image/png',
      buffer: Buffer.from(images.pngLandscape),
    });
    await expect(page.locator('[data-testid="app-wallpaper"]')).toBeVisible();
    await expect(page.locator('[data-testid="wallpaper-current-name"]')).toHaveText('paisagem.png');

    const wpStyles = await page.evaluate(() => {
      const img = document.querySelector('.app-wallpaper__img') as HTMLImageElement;
      const wrap = document.querySelector('.app-wallpaper') as HTMLElement;
      const is = getComputedStyle(img);
      const ws = getComputedStyle(wrap);
      const bodyBefore = getComputedStyle(document.body, '::before').display;
      return {
        fit: is.objectFit,
        filter: is.filter,
        backdrop: ws.backdropFilter,
        naturalW: img.naturalWidth,
        naturalH: img.naturalHeight,
        bodyBefore,
        attr: document.documentElement.dataset.wallpaper,
      };
    });
    expect(wpStyles.attr).toBe('active');
    expect(wpStyles.fit).toBe('cover');
    expect(wpStyles.filter).toBe('none');
    expect(wpStyles.backdrop).toBe('none');
    expect(wpStyles.naturalW).toBe(320);
    expect(wpStyles.naturalH).toBe(180);
    // Immersive ambient light MUST disappear automatically!
    expect(wpStyles.bodyBefore).toBe('none');

    // Framing update updates object-position
    await page.getByRole('button', { name: 'Topo', exact: true }).click();
    await expect(page.locator('.app-wallpaper__img')).toHaveCSS('object-position', '50% 0%');

    // Navigate to Overview and verify .ov-ambient is hidden while glass panels stay intact
    await page.goto('/#/overview');
    const ovCheck = await page.evaluate(() => ({
      ovAmb: getComputedStyle(document.querySelector('.ov-ambient')!).display,
      panelVisible: !!document.querySelector('.panel--prod'),
      wpVisible: !!document.querySelector('.app-wallpaper__img'),
    }));
    expect(ovCheck.ovAmb).toBe('none');
    expect(ovCheck.panelVisible).toBe(true);
    expect(ovCheck.wpVisible).toBe(true);

    // 2. Back to Settings: reject fake .png while keeping previous wallpaper intact
    await page.goto('/#/settings');
    await fileInput.setInputFiles({
      name: 'falso.png',
      mimeType: 'image/png',
      buffer: Buffer.from('isto nao e uma imagem valida'),
    });
    await expect(page.locator('[data-testid="wallpaper-error"]')).toBeVisible();
    await expect(page.locator('[data-testid="wallpaper-current-name"]')).toHaveText('paisagem.png');
    await expect(page.locator('[data-testid="app-wallpaper"]')).toBeVisible();

    // 3. Switch to vertical JPEG
    await fileInput.setInputFiles({
      name: 'vertical.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(images.jpegPortrait),
    });
    await expect(page.locator('[data-testid="wallpaper-current-name"]')).toHaveText('vertical.jpg');
    expect(await page.evaluate(() => (document.querySelector('.app-wallpaper__img') as HTMLImageElement).naturalWidth)).toBe(180);

    // 4. Switch to ultrawide WebP & check light/dark + 5 accents + 3 glass modes
    await fileInput.setInputFiles({
      name: 'ultrawide.webp',
      mimeType: 'image/webp',
      buffer: Buffer.from(images.webpUltrawide),
    });
    await expect(page.locator('[data-testid="wallpaper-current-name"]')).toHaveText('ultrawide.webp');
    for (const theme of ['dark', 'light'] as const) {
      for (const accent of ['electric', 'mint', 'ion', 'solar', 'plasma'] as const) {
        for (const glass of ['off', 'balanced', 'immersive'] as const) {
          await page.evaluate(
            ({ th, ac, gl }) => {
              document.documentElement.setAttribute('data-theme', th);
              document.documentElement.setAttribute('data-accent', ac);
              document.documentElement.setAttribute('data-glass', gl);
            },
            { th: theme, ac: accent, gl: glass },
          );
          const amb = await page.evaluate(() => getComputedStyle(document.body, '::before').display);
          expect(amb, `${theme}/${accent}/${glass}`).toBe('none');
        }
      }
    }

    // 5. Restore default background -> ambient lights return and user data preserved
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.setAttribute('data-accent', 'ion');
      document.documentElement.setAttribute('data-glass', 'immersive');
    });
    await page.locator('[data-testid="wallpaper-reset-btn"]').click();
    await expect(page.locator('[data-testid="app-wallpaper"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="wallpaper-current-name"]')).toHaveText('Fundo padrão do ORBIT');
    const restoredAmb = await page.evaluate(() => ({
      attr: document.documentElement.dataset.wallpaper,
      bodyBefore: getComputedStyle(document.body, '::before').display,
    }));
    expect(restoredAmb.attr).toBeUndefined();
    expect(restoredAmb.bodyBefore).not.toBe('none');

    // Verify user task was untouched
    await page.goto('/#/tasks');
    await expect(page.getByText('Tarefa Preservada')).toBeVisible();
  });

  test('Responsive & themes: zero horizontal overflow on tablet and mobile', async ({ page }) => {
    await seedIndexedDB(page, makeBaseFixture({ goals: [{ id: 'g1', title: 'Meta', description: '', targetDate: null, target: 4, current: 2, unit: 'un', createdAt: localMs(-3), updatedAt: localMs(0), completedAt: null, log: [{ at: localMs(0), value: 2, target: 4 }] }] }));
    for (const vp of [
      { width: 1024, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of ['overview', 'goals', 'focus', 'insights', 'intelligence', 'settings']) {
        await page.goto(`/#/${route}`);
        await waitAppReady(page);
        await page.waitForTimeout(120);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `Overflow at ${vp.width}x${vp.height} on #/${route}`).toBeLessThanOrEqual(1);
      }
    }
  });
});
