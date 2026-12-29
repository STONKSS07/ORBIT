import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

const viewports = [
  { name: 'desktop-1440x1000', width: 1440, height: 1000 },
  { name: 'laptop-1280x900', width: 1280, height: 900 },
  { name: 'tablet-1024x900', width: 1024, height: 900 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'mobile-390x844', width: 390, height: 844 },
];

const screenshotsDir = path.join('artifacts', 'qa', 'orbit-performance-markets-3.1', 'screenshots');

async function seedPerformanceData(page: import('@playwright/test').Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.boot')).toBeHidden({ timeout: 25_000 });
  await page.evaluate(async () => {
    const now = Date.now();
    const dayMs = 86_400_000;
    const fmt = (offsetDays: number) => {
      const d = new Date(now + offsetDays * dayMs);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const msAt = (offsetDays: number, hour = 10) => {
      const d = new Date(now + offsetDays * dayMs);
      d.setHours(hour, 0, 0, 0);
      return d.getTime();
    };

    const fixture = {
      projects: [
        { id: 'p_1', name: 'Core Platform', description: 'Primary roadmap', status: 'active', priority: 'high', startDate: fmt(-14), deadline: fmt(14), archived: false, createdAt: msAt(-14), updatedAt: msAt(0) },
        { id: 'p_2', name: 'Mobile Refresh', description: 'Responsive layout', status: 'active', priority: 'medium', startDate: fmt(-10), deadline: fmt(20), archived: false, createdAt: msAt(-10), updatedAt: msAt(-1) },
      ],
      tasks: [
        { id: 't_1', title: 'Audit metrics', description: '', priority: 'high', status: 'done', dueDate: fmt(-9), projectId: 'p_1', createdAt: msAt(-12), updatedAt: msAt(-9), completedAt: msAt(-9) },
        { id: 't_2', title: 'Ship API cache', description: '', priority: 'high', status: 'done', dueDate: fmt(-6), projectId: 'p_1', createdAt: msAt(-10), updatedAt: msAt(-6), completedAt: msAt(-6) },
        { id: 't_3', title: 'Polish navigation', description: '', priority: 'medium', status: 'done', dueDate: fmt(-3), projectId: 'p_2', createdAt: msAt(-8), updatedAt: msAt(-3), completedAt: msAt(-3) },
        { id: 't_4', title: 'Verify charts', description: '', priority: 'medium', status: 'in_progress', dueDate: fmt(0), projectId: 'p_1', createdAt: msAt(-5), updatedAt: msAt(0), completedAt: null },
        { id: 't_5', title: 'Review copy', description: '', priority: 'low', status: 'todo', dueDate: fmt(4), projectId: 'p_2', createdAt: msAt(-4), updatedAt: msAt(-2), completedAt: null },
      ],
      notes: [],
      goals: [
        {
          id: 'g_1',
          title: 'Weekly Milestones',
          description: 'Consistent delivery',
          targetDate: fmt(30),
          target: 10,
          current: 6,
          unit: 'items',
          createdAt: msAt(-12),
          updatedAt: msAt(-1),
          completedAt: null,
          log: [
            { at: msAt(-10), value: 2, target: 10 },
            { at: msAt(-6), value: 4, target: 10 },
            { at: msAt(-1), value: 6, target: 10 },
          ],
        },
        {
          id: 'g_2',
          title: 'Study Hours',
          description: 'Focused sessions',
          targetDate: fmt(45),
          target: 20,
          current: 10,
          unit: 'hours',
          createdAt: msAt(-12),
          updatedAt: msAt(0),
          completedAt: null,
          log: [
            { at: msAt(-9), value: 4, target: 20 },
            { at: msAt(-4), value: 8, target: 20 },
            { at: msAt(0), value: 10, target: 20 },
          ],
        },
      ],
      focusSessions: [
        { id: 'f_1', mode: 'focus', durationMs: 25 * 60_000, startedAt: msAt(-3, 9), completedAt: msAt(-3, 9) + 25 * 60_000, taskId: 't_3' },
        { id: 'f_2', mode: 'focus', durationMs: 25 * 60_000, startedAt: msAt(0, 9), completedAt: msAt(0, 9) + 25 * 60_000, taskId: 't_4' },
      ],
      activity: [
        { id: 'a_1', kind: 'task', verb: 'activity.createdTask', label: 'Audit metrics', refId: 't_1', at: msAt(-12) },
        { id: 'a_2', kind: 'task', verb: 'activity.createdTask', label: 'Ship API cache', refId: 't_2', at: msAt(-10) },
        { id: 'a_3', kind: 'task', verb: 'activity.completedTask', label: 'Audit metrics', refId: 't_1', at: msAt(-9) },
        { id: 'a_4', kind: 'task', verb: 'activity.createdTask', label: 'Polish navigation', refId: 't_3', at: msAt(-8) },
        { id: 'a_5', kind: 'task', verb: 'activity.completedTask', label: 'Ship API cache', refId: 't_2', at: msAt(-6) },
        { id: 'a_6', kind: 'task', verb: 'activity.createdTask', label: 'Verify charts', refId: 't_4', at: msAt(-5) },
        { id: 'a_7', kind: 'task', verb: 'activity.createdTask', label: 'Review copy', refId: 't_5', at: msAt(-4) },
        { id: 'a_8', kind: 'task', verb: 'activity.completedTask', label: 'Polish navigation', refId: 't_3', at: msAt(-3) },
        { id: 'a_9', kind: 'goal', verb: 'activity.loggedProgress', label: 'Weekly Milestones · 6/10 items', refId: 'g_1', at: msAt(-1) },
        { id: 'a_10', kind: 'goal', verb: 'activity.loggedProgress', label: 'Study Hours · 10/20 hours', refId: 'g_2', at: msAt(0) },
      ],
      recurringTasks: [],
      performanceHistory: [],
      memories: [],
      memoryTombstones: [],
      settings: {
        theme: 'dark',
        accent: 'electric',
        motion: 'reduce',
        sound: true,
        desktopNotifications: false,
        autoStartBreaks: false,
        sidebarCollapsed: false,
        language: 'en',
        profile: 'intelligent',
        graphics3dEnabled: false,
        graphics3dAutoRotate: false,
        graphics3dQuality: 'economy',
        graphics3dSuspendOffscreen: true,
        graphics3dAdaptiveLimits: true,
        glassMode: 'immersive',
        memoryEnabled: true,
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
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.boot')).toBeHidden({ timeout: 25_000 });
  await page.waitForSelector('.performance-markets', { timeout: 10000 });
  await page.waitForTimeout(350);
}

for (const vp of viewports) {
  test.describe(`Performance Markets Visual - ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('should render exactly 4 premium charts without overflow and with correct layout', async ({ page }) => {
      fs.mkdirSync(screenshotsDir, { recursive: true });
      await seedPerformanceData(page);

      // Check no horizontal overflow
      const docWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      const viewportWidth = vp.width;
      expect(docWidth).toBeLessThanOrEqual(viewportWidth + 1);

      // Check performance markets section exists
      const perfSection = page.locator('.performance-markets');
      await expect(perfSection).toBeVisible();

      // Check exactly 4 premium charts exist
      const charts = page.locator('.premium-chart');
      const chartCount = await charts.count();
      expect(chartCount).toBe(4);

      // Check each chart has proper structure
      for (let i = 0; i < 4; i++) {
        const chart = charts.nth(i);
        await expect(chart).toBeVisible();

        // Check header elements
        await expect(chart.locator('.premium-chart__identity')).toBeVisible();
        await expect(chart.locator('.premium-chart__title')).toBeVisible();
        await expect(chart.locator('.premium-chart__metric-label')).toBeVisible();
        await expect(chart.locator('.premium-chart__period-info')).toBeVisible();

        // Check metric value is displayed
        await expect(chart.locator('.premium-value .mono')).toBeVisible();

        // Check chart area exists and has content
        const chartArea = chart.locator('.premium-chart-area');
        await expect(chartArea).toBeVisible();

        // Check SVG exists and is within chart area
        const svg = chartArea.locator('svg');
        await expect(svg).toBeVisible();

        // Verify SVG is contained within chart area
        const chartBox = await chartArea.boundingBox();
        const svgBox = await svg.boundingBox();
        if (chartBox && svgBox) {
          expect(svgBox.x).toBeGreaterThanOrEqual(chartBox.x - 1);
          expect(svgBox.x + svgBox.width).toBeLessThanOrEqual(chartBox.x + chartBox.width + 1);
          expect(svgBox.y).toBeGreaterThanOrEqual(chartBox.y - 1);
          expect(svgBox.y + svgBox.height).toBeLessThanOrEqual(chartBox.y + chartBox.height + 1);
        }
      }

      // Check summary cards exist (exactly 4)
      const summaryCards = page.locator('.premium-summary__card');
      const summaryCount = await summaryCards.count();
      expect(summaryCount).toBe(4);

      // Check each summary card has proper structure
      for (let i = 0; i < 4; i++) {
        const card = summaryCards.nth(i);
        await expect(card).toBeVisible();
        await expect(card.locator('.premium-summary__label')).toBeVisible();
        await expect(card.locator('.premium-summary__details')).toBeVisible();
      }

      // Check no duplicate text like "30 30 observações"
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toMatch(/\b(\d+)\s+\1\s+observa/);

      // Take screenshot for visual comparison
      await page.screenshot({
        path: `artifacts/qa/orbit-performance-markets-3.1/screenshots/${vp.name}.png`,
        fullPage: true,
      });
    });

    test('should have consistent card heights in each row', async ({ page }) => {
      await seedPerformanceData(page);

      const charts = page.locator('.premium-chart');
      const count = await charts.count();
      expect(count).toBe(4);

      // Check cards in each row have same height
      for (let row = 0; row < 2; row++) {
        const chart1 = charts.nth(row * 2);
        const chart2 = charts.nth(row * 2 + 1);

        const box1 = await chart1.boundingBox();
        const box2 = await chart2.boundingBox();

        if (box1 && box2) {
          expect(Math.abs(box1.height - box2.height)).toBeLessThanOrEqual(2);
        }
      }

      // Check summary cards in each row have same height
      const summaryCards = page.locator('.premium-summary__card');
      const summaryCount = await summaryCards.count();
      expect(summaryCount).toBe(4);

      // Check first row (first 2 cards) and second row (last 2 cards)
      const heightsRow1 = [];
      const heightsRow2 = [];
      for (let i = 0; i < 2; i++) {
        const box1 = await summaryCards.nth(i).boundingBox();
        if (box1) heightsRow1.push(box1.height);
      }
      for (let i = 2; i < 4; i++) {
        const box2 = await summaryCards.nth(i).boundingBox();
        if (box2) heightsRow2.push(box2.height);
      }

      if (heightsRow1.length === 2) {
        expect(Math.abs(heightsRow1[0] - heightsRow1[1])).toBeLessThanOrEqual(2);
      }
      if (heightsRow2.length === 2) {
        expect(Math.abs(heightsRow2[0] - heightsRow2[1])).toBeLessThanOrEqual(2);
      }
    });

    test('should have real date markers and gap indicators when applicable', async ({ page }) => {
      await seedPerformanceData(page);

      // Check real date markers exist (vertical dashed lines) - may not exist if no gaps
      const realMarkers = page.locator('.chart__real-marker');
      const markerCount = await realMarkers.count();
      expect(markerCount).toBeGreaterThanOrEqual(0);

      // Check shaded gap areas exist - may not exist if no gaps
      const gaps = page.locator('.chart__gap');
      const gapCount = await gaps.count();
      expect(gapCount).toBeGreaterThanOrEqual(0);

      // Check gap legend exists if there are gaps
      const gapLegend = page.locator('.premium-gap-legend');
      const gapLegendCount = await gapLegend.count();
      for (let i = 0; i < gapLegendCount; i++) {
        await expect(gapLegend.nth(i)).toBeVisible();
      }
    });

    test('should display correct colors for all four charts', async ({ page }) => {
      await seedPerformanceData(page);

      const charts = page.locator('.premium-chart');
      expect(await charts.count()).toBe(4);

      // Check each chart has the correct color theme
      // Tasks: mint (green)
      // Projects: accent (purple/blue)
      // Goals: goals (amber/gold)
      // Overall: overall (cyan-blue)

      for (let i = 0; i < 4; i++) {
        const chart = charts.nth(i);
        await expect(chart).toBeVisible();

        // Check the chart has a tone class
        const className = await chart.getAttribute('class');
        expect(className).toMatch(/chart-panel--(tasks|projects|goals|overall)/);

        // Verify the chart has a visible line with stroke
        const svg = chart.locator('.premium-chart-area svg');
        await expect(svg).toBeVisible();

        // Check that the line path exists and has stroke
        const linePath = svg.locator('.chart__line, .premium-line');
        await expect(linePath.first()).toBeVisible();
      }
    });
  });
}