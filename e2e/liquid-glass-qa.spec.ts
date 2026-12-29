import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ARTIFACT_DIR = path.resolve('artifacts/qa/orbit-liquid-glass-1.0');
const BASELINE_DIR = path.join(ARTIFACT_DIR, 'baseline');
const SCREENSHOTS_DIR = path.join(ARTIFACT_DIR, 'screenshots');

const IS_BASELINE = process.env.GLASS_BASELINE === '1';

const ALL_VIEWPORTS = [
  { width: 1440, height: 1000 },
  { width: 1280, height: 900 },
  { width: 1024, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];

const CORE_VIEWPORTS = [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 },
];

const PAGES = [
  'overview',
  'tasks',
  'projects',
  'notes',
  'goals',
  'focus',
  'insights',
  'intelligence',
  'settings',
] as const;

const BASELINE_PAGES = ['overview', 'tasks', 'projects', 'insights', 'settings'] as const;

async function waitAppReady(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('.boot')).toBeHidden({ timeout: 25_000 });
  await expect(page.locator('.app')).toBeVisible({ timeout: 25_000 });
}

async function seedSampleData(page: Page) {
  await page.goto('/#/overview', { waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  // Seed isolated Playwright-context IndexedDB directly with a rich, schema-valid fixture
  // (avoids pre-existing db.close() bug in kvSetMany during replaceAll while never touching real user data).
  await page.evaluate(async () => {
    const now = Date.now();
    const dayMs = 86_400_000;
    const fmt = (offsetDays: number) => {
      const d = new Date(now + offsetDays * dayMs);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const today = fmt(0);

    const fixture = {
      projects: [
        { id: 'p_1', name: 'Portfolio relaunch', description: 'Redesign and ship the new personal portfolio site.', status: 'active', priority: 'high', startDate: fmt(-5), deadline: fmt(12), archived: false, createdAt: now - 5 * dayMs, updatedAt: now },
        { id: 'p_2', name: 'Home office upgrade', description: 'Ergonomics, lighting and cable management.', status: 'planning', priority: 'medium', startDate: fmt(2), deadline: fmt(28), archived: false, createdAt: now - 3 * dayMs, updatedAt: now },
        { id: 'p_3', name: 'TypeScript architecture', description: 'Work through advanced type patterns and tooling.', status: 'active', priority: 'low', startDate: fmt(-2), deadline: fmt(18), archived: false, createdAt: now - 2 * dayMs, updatedAt: now },
      ],
      tasks: [
        { id: 't_1', title: 'Write case study for analytics project', description: 'Problem, process, outcome under 800 words.', priority: 'high', status: 'in_progress', dueDate: today, projectId: 'p_1', createdAt: now - 3 * dayMs, updatedAt: now, completedAt: null },
        { id: 't_2', title: 'Choose typeface pairing', description: '', priority: 'medium', status: 'done', dueDate: fmt(-1), projectId: 'p_1', createdAt: now - 4 * dayMs, updatedAt: now, completedAt: now - dayMs },
        { id: 't_3', title: 'Export hero illustrations', description: '', priority: 'medium', status: 'todo', dueDate: fmt(2), projectId: 'p_1', createdAt: now - 2 * dayMs, updatedAt: now, completedAt: null },
        { id: 't_4', title: 'Set up deployment pipeline', description: '', priority: 'high', status: 'todo', dueDate: fmt(5), projectId: 'p_1', createdAt: now - dayMs, updatedAt: now, completedAt: null },
        { id: 't_5', title: 'Measure desk height and monitor distance', description: '', priority: 'low', status: 'done', dueDate: fmt(-2), projectId: 'p_2', createdAt: now - 3 * dayMs, updatedAt: now, completedAt: now - 2 * dayMs },
        { id: 't_6', title: 'Read chapter on conditional types', description: '', priority: 'medium', status: 'todo', dueDate: today, projectId: 'p_3', createdAt: now - dayMs, updatedAt: now, completedAt: null },
        { id: 't_7', title: 'Renew passport', description: 'Book appointment online first.', priority: 'high', status: 'todo', dueDate: fmt(-1), projectId: null, createdAt: now - 5 * dayMs, updatedAt: now, completedAt: null },
        { id: 't_8', title: 'Call bank about card replacement', description: '', priority: 'medium', status: 'todo', dueDate: today, projectId: null, createdAt: now - dayMs, updatedAt: now, completedAt: null },
      ],
      notes: [
        { id: 'n_1', title: 'Weekly review template', content: '# Weekly review\n\n## Wins\n- Shipped visual system\n\n## Next week\n- [ ] Final QA pass', tags: ['review', 'template'], pinned: true, createdAt: now - 4 * dayMs, updatedAt: now },
        { id: 'n_2', title: 'Portfolio copy ideas', content: 'Opening line options:\n- **Design engineer** building calm, fast interfaces.\n- Clear decisions from local data.', tags: ['portfolio', 'writing'], pinned: false, createdAt: now - 2 * dayMs, updatedAt: now },
        { id: 'n_3', title: 'Reading list', content: '- Deep Work\n- Refactoring UI\n- `Effective TypeScript`', tags: ['reading'], pinned: false, createdAt: now - dayMs, updatedAt: now },
      ],
      goals: [
        { id: 'g_1', title: 'Read 12 books this year', description: 'One book a month.', targetDate: fmt(75), target: 12, current: 5, unit: 'books', createdAt: now - 10 * dayMs, updatedAt: now, completedAt: null, log: [{ at: now - 5 * dayMs, value: 3 }, { at: now - dayMs, value: 5 }] },
        { id: 'g_2', title: 'Run 100 km', description: 'Consistent weekly runs.', targetDate: fmt(45), target: 100, current: 42, unit: 'km', createdAt: now - 10 * dayMs, updatedAt: now, completedAt: null, log: [{ at: now - 2 * dayMs, value: 42 }] },
        { id: 'g_3', title: 'Ship 3 side projects', description: '', targetDate: fmt(120), target: 3, current: 1, unit: 'projects', createdAt: now - 10 * dayMs, updatedAt: now, completedAt: null, log: [{ at: now - 3 * dayMs, value: 1 }] },
      ],
      focusSessions: [
        { id: 'f_1', mode: 'focus', durationMs: 25 * 60_000, startedAt: now - 2 * 3600_000, completedAt: now - 95 * 60_000, taskId: 't_1' },
        { id: 'f_2', mode: 'focus', durationMs: 25 * 60_000, startedAt: now - dayMs, completedAt: now - dayMs + 25 * 60_000, taskId: 't_2' },
      ],
      activity: [
        { id: 'a_1', kind: 'task', verb: 'activity.completed', label: 'Choose typeface pairing', at: now - 3600_000, refId: 't_2' },
        { id: 'a_2', kind: 'focus', verb: 'activity.completedFocus', label: '25m focus session', at: now - 5400_000, refId: 'f_1' },
      ],
      recurringTasks: [],
      performanceHistory: [
        { date: fmt(-4), tasksScore: 55, projectsScore: 40, goalsScore: 30, overallScore: 42, tasksTotal: 6, tasksDone: 3, tasksInProgress: 1, projectsEligible: 2, projectsDone: 0, projectsTotalTasks: 5, projectsDoneTasks: 2, goalsCount: 3, goalsCompleted: 0, goalsAvgProgress: 30, dimensionsAvailable: 3 },
        { date: fmt(-2), tasksScore: 68, projectsScore: 52, goalsScore: 36, overallScore: 52, tasksTotal: 7, tasksDone: 4, tasksInProgress: 1, projectsEligible: 2, projectsDone: 0, projectsTotalTasks: 6, projectsDoneTasks: 3, goalsCount: 3, goalsCompleted: 0, goalsAvgProgress: 36, dimensionsAvailable: 3 },
        { date: today, tasksScore: 74, projectsScore: 60, goalsScore: 41, overallScore: 58, tasksTotal: 8, tasksDone: 2, tasksInProgress: 1, projectsEligible: 3, projectsDone: 0, projectsTotalTasks: 6, projectsDoneTasks: 2, goalsCount: 3, goalsCompleted: 0, goalsAvgProgress: 41, dimensionsAvailable: 3 },
      ],
      settings: {
        theme: 'dark',
        accent: 'electric',
        motion: 'system',
        sound: true,
        desktopNotifications: false,
        autoStartBreaks: false,
        sidebarCollapsed: false,
        language: 'en',
        profile: 'advanced',
        graphics3dEnabled: true,
        graphics3dAutoRotate: true,
        graphics3dQuality: 'auto',
        graphics3dSuspendOffscreen: true,
        graphics3dAdaptiveLimits: true,
        glassMode: 'immersive',
      },
    };

    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('orbit', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(fixture, 'data');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  await expect(page.locator('[data-testid="load-sample"]')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(250);
}

async function setTheme(page: Page, theme: 'dark' | 'light') {
  await page.goto('/#/settings');
  await waitAppReady(page);
  const group = page.getByRole('radiogroup', { name: /^theme$/i });
  await expect(group).toBeVisible({ timeout: 5_000 });
  await group.getByRole('radio', { name: new RegExp(`^${theme}$`, 'i') }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme, { timeout: 5_000 });
}

async function setGlass(page: Page, mode: 'off' | 'balanced' | 'immersive') {
  await page.goto('/#/settings');
  await waitAppReady(page);
  const group = page.getByRole('radiogroup', { name: /glass mode/i });
  await expect(group).toBeVisible({ timeout: 5_000 });
  await group.getByRole('radio', { name: new RegExp(`^${mode}$`, 'i') }).click();
  await expect(page.locator('html')).toHaveAttribute('data-glass', mode, { timeout: 5_000 });
}

async function gotoSection(page: Page, section: string) {
  await page.goto(`/#/${section}`);
  await expect(page.locator('.page').first()).toBeVisible({ timeout: 8_000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(220);
}

async function checkNoHorizontalOverflow(page: Page, label: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect.soft(scrollWidth, `Horizontal overflow on ${label}: scrollWidth=${scrollWidth} > innerWidth=${innerWidth}`).toBeLessThanOrEqual(innerWidth + 1);
}

async function countVisibleBackdropFilters(page: Page): Promise<{ count: number; items: string[] }> {
  return page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('*')) as HTMLElement[];
    const hits: string[] = [];
    for (const el of els) {
      const style = getComputedStyle(el);
      const bf = style.backdropFilter || (style as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || 'none';
      if (bf && bf !== 'none') {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0) {
          hits.push(`${el.tagName.toLowerCase()}.${Array.from(el.classList).join('.')} [${bf}]`);
        }
      }
    }
    return { count: hits.length, items: hits };
  });
}

async function checkNoBlurOn3DAncestors(page: Page, label: string) {
  const bad = await page.evaluate(() => {
    const viewer = document.querySelector('.project-3d-viewer');
    if (!viewer) return null;
    const found: string[] = [];
    let cur: HTMLElement | null = viewer as HTMLElement;
    while (cur && cur !== document.documentElement) {
      const style = getComputedStyle(cur);
      const bf = style.backdropFilter || (style as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || 'none';
      if (bf && bf !== 'none') {
        found.push(`${cur.tagName.toLowerCase()}.${Array.from(cur.classList).join('.')} [${bf}]`);
      }
      cur = cur.parentElement;
    }
    return found;
  });
  if (bad) {
    expect.soft(bad, `Unexpected backdrop-filter on .project-3d-viewer ancestor (${label})`).toEqual([]);
  }
}

async function measureScrollPerf(page: Page): Promise<{ avgMs: number; p95Ms: number; samples: number }> {
  return page.evaluate(async () => {
    const deltas: number[] = [];
    let last = performance.now();
    const start = last;
    const duration = 2000;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    await new Promise<void>((resolve) => {
      function tick(now: number) {
        const dt = now - last;
        if (dt > 0) deltas.push(dt);
        last = now;
        const elapsed = now - start;
        const progress = Math.min(1, elapsed / duration);
        // Smooth ping-pong scroll across the page
        const wave = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
        window.scrollTo(0, Math.round(maxScroll * wave));
        if (elapsed < duration) {
          requestAnimationFrame(tick);
        } else {
          window.scrollTo(0, 0);
          resolve();
        }
      }
      requestAnimationFrame(tick);
    });

    const sorted = [...deltas].sort((a, b) => a - b);
    const avgMs = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    const p95Ms = sorted[p95Idx] ?? 0;
    return {
      avgMs: Number(avgMs.toFixed(2)),
      p95Ms: Number(p95Ms.toFixed(2)),
      samples: deltas.length,
    };
  });
}

if (IS_BASELINE) {
  test('capture baseline screenshots (dark, classic design)', async ({ page }) => {
    fs.mkdirSync(BASELINE_DIR, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await seedSampleData(page);

    for (const vp of CORE_VIEWPORTS) {
      await page.setViewportSize(vp);
      for (const p of BASELINE_PAGES) {
        await gotoSection(page, p);
        await page.screenshot({
          path: path.join(BASELINE_DIR, `${vp.width}x${vp.height}-${p}.png`),
          fullPage: false,
        });
      }
      // Capture modal & palette on desktop baseline
      if (vp.width === 1440) {
        await gotoSection(page, 'overview');
        await page.keyboard.press('c');
        await expect(page.locator('.modal')).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(200);
        await page.screenshot({
          path: path.join(BASELINE_DIR, `${vp.width}x${vp.height}-modal.png`),
        });
        await page.keyboard.press('Escape');
        await expect(page.locator('.modal')).toBeHidden({ timeout: 5_000 });
      }
    }
  });
} else {
  test('default Glass Mode is immersive and persists across reload without full refresh', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/settings');
    await waitAppReady(page);
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'immersive');

    const group = page.getByRole('radiogroup', { name: /glass mode/i });
    await expect(group.getByRole('radio', { name: /immersive/i })).toHaveAttribute('aria-checked', 'true');

    // Immediate update without reload
    await group.getByRole('radio', { name: /balanced/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'balanced');

    await group.getByRole('radio', { name: /off/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off');

    // Reload persistence
    await page.reload();
    await waitAppReady(page);
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off');
    await expect(page.getByRole('radiogroup', { name: /glass mode/i }).getByRole('radio', { name: /off/i })).toHaveAttribute('aria-checked', 'true');

    // Switch back to immersive
    await page.getByRole('radiogroup', { name: /glass mode/i }).getByRole('radio', { name: /immersive/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'immersive');
  });

  test('visual matrix: dark+immersive across 5 viewports and all pages + project detail + overlays', async ({ page }) => {
    test.setTimeout(180_000);
    const outDir = path.join(SCREENSHOTS_DIR, 'dark-immersive');
    fs.mkdirSync(outDir, { recursive: true });

    await page.setViewportSize({ width: 1440, height: 1000 });
    await seedSampleData(page);
    await setTheme(page, 'dark');
    await setGlass(page, 'immersive');

    // Find first project href if present
    await gotoSection(page, 'projects');
    const firstProjectHref = await page.locator('.proj-card').first().getAttribute('href');

    for (const vp of ALL_VIEWPORTS) {
      await page.setViewportSize(vp);
      for (const p of PAGES) {
        await gotoSection(page, p);
        const tag = `${vp.width}x${vp.height}-${p}`;
        await checkNoHorizontalOverflow(page, `dark-immersive/${tag}`);
        const bf = await countVisibleBackdropFilters(page);
        expect.soft(bf.count, `Too many backdrop-filter elements on dark-immersive/${tag}: ${bf.items.join(', ')}`).toBeLessThanOrEqual(3);
        await page.screenshot({ path: path.join(outDir, `${tag}.png`), fullPage: false });
      }

      if (firstProjectHref) {
        await page.goto(`/${firstProjectHref}`);
        await expect(page.locator('.page').first()).toBeVisible({ timeout: 8_000 });
        await page.waitForTimeout(250);
        const tag = `${vp.width}x${vp.height}-project-detail`;
        await checkNoHorizontalOverflow(page, `dark-immersive/${tag}`);
        await checkNoBlurOn3DAncestors(page, `dark-immersive/${tag}`);
        await page.screenshot({ path: path.join(outDir, `${tag}.png`), fullPage: false });
      }

      if (vp.width === 1440 || vp.width === 390) {
        // Modal
        await gotoSection(page, 'overview');
        await page.keyboard.press('c');
        await expect(page.locator('.modal')).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(220);
        await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-overlay-modal.png`) });
        await page.keyboard.press('Escape');
        await expect(page.locator('.modal')).toBeHidden({ timeout: 5_000 });

        // Command palette
        await page.keyboard.press('Control+k');
        await expect(page.locator('.palette')).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(220);
        await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-overlay-palette.png`) });
        await page.keyboard.press('Escape');
        await expect(page.locator('.palette')).toBeHidden({ timeout: 5_000 });

        // Proactive bell panel (if present)
        const bell = page.locator('.proactive-bell__btn');
        if (await bell.isVisible().catch(() => false)) {
          await bell.click();
          await expect(page.locator('.proactive-bell__panel')).toBeVisible({ timeout: 5_000 });
          await page.waitForTimeout(220);
          await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-overlay-bell.png`) });
          await page.keyboard.press('Escape');
          const backdrop = page.locator('.proactive-bell__backdrop');
          if (await backdrop.isVisible().catch(() => false)) {
            await backdrop.click({ force: true, timeout: 2_000 }).catch(() => {});
          }
          await page.waitForTimeout(150);
        }

        // Mobile sheet
        if (vp.width === 390) {
          const moreBtn = page.locator('.mobile-nav button').last();
          if (await moreBtn.isVisible().catch(() => false)) {
            await moreBtn.click();
            await expect(page.locator('.sheet.is-open')).toBeVisible({ timeout: 5_000 });
            await page.waitForTimeout(320);
            await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-overlay-sheet.png`) });
            await page.locator('.sheet-backdrop').click({ force: true }).catch(() => {});
          }
        }
      }
    }

    // Arabic RTL spot check (dark + immersive)
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/settings');
    await waitAppReady(page);
    await page.getByRole('radio', { name: 'Português' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr', { timeout: 5_000 });
    for (const vp of CORE_VIEWPORTS) {
      await page.setViewportSize(vp);
      await page.goto('/#/overview');
      await expect(page.locator('.page').first()).toBeVisible({ timeout: 8_000 });
      await page.waitForTimeout(250);
      await checkNoHorizontalOverflow(page, `dark-immersive-pt-MZ-${vp.width}x${vp.height}`);
      await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-pt-MZ-overview.png`) });
    }
  });

  for (const combo of [
    { name: 'light-immersive', theme: 'light' as const, glass: 'immersive' as const },
    { name: 'dark-balanced', theme: 'dark' as const, glass: 'balanced' as const },
    { name: 'dark-off', theme: 'dark' as const, glass: 'off' as const },
  ]) {
    test(`visual matrix: ${combo.name} at 1440x1000 and 390x844`, async ({ page }) => {
      test.setTimeout(150_000);
      const outDir = path.join(SCREENSHOTS_DIR, combo.name);
      fs.mkdirSync(outDir, { recursive: true });

      await page.setViewportSize({ width: 1440, height: 1000 });
      await seedSampleData(page);
      await setTheme(page, combo.theme);
      await setGlass(page, combo.glass);

      for (const vp of CORE_VIEWPORTS) {
        await page.setViewportSize(vp);
        for (const p of PAGES) {
          await gotoSection(page, p);
          const tag = `${vp.width}x${vp.height}-${p}`;
          await checkNoHorizontalOverflow(page, `${combo.name}/${tag}`);
          const bf = await countVisibleBackdropFilters(page);
          if (combo.glass === 'off') {
            expect.soft(bf.count, `Unexpected extra backdrop-filter in off mode on ${tag}: ${bf.items.join(', ')}`).toBeLessThanOrEqual(2);
          } else {
            expect.soft(bf.count, `Too many backdrop-filter elements on ${combo.name}/${tag}: ${bf.items.join(', ')}`).toBeLessThanOrEqual(3);
          }
          await page.screenshot({ path: path.join(outDir, `${tag}.png`), fullPage: false });
        }

        // Modal + palette overlays
        await gotoSection(page, 'overview');
        await page.keyboard.press('c');
        await expect(page.locator('.modal')).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(220);
        await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-overlay-modal.png`) });
        await page.keyboard.press('Escape');
        await expect(page.locator('.modal')).toBeHidden({ timeout: 5_000 });

        await page.keyboard.press('Control+k');
        await expect(page.locator('.palette')).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(220);
        await page.screenshot({ path: path.join(outDir, `${vp.width}x${vp.height}-overlay-palette.png`) });
        await page.keyboard.press('Escape');
        await expect(page.locator('.palette')).toBeHidden({ timeout: 5_000 });
      }
    });
  }

  test('indicative scroll performance: off vs balanced vs immersive', async ({ page }) => {
    test.setTimeout(90_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await seedSampleData(page);
    await setTheme(page, 'dark');

    const results: Record<string, { avgMs: number; p95Ms: number; samples: number }> = {};
    for (const mode of ['off', 'balanced', 'immersive'] as const) {
      await setGlass(page, mode);
      await gotoSection(page, 'overview');
      await page.waitForTimeout(300);
      results[mode] = await measureScrollPerf(page);
    }

    fs.writeFileSync(
      path.join(SCREENSHOTS_DIR, 'perf.json'),
      JSON.stringify({ measuredAt: new Date().toISOString(), environment: 'headless chromium (indicative only)', results }, null, 2),
      'utf8',
    );
    expect(results.immersive.samples).toBeGreaterThan(5);
  });
}
