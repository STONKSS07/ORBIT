import { expect, test, type Page } from '@playwright/test';

const MS_DAY = 86_400_000;

function dateKeyOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildSeedData(profile: 'essential' | 'intelligent' | 'advanced', language: 'pt-MZ' | 'en') {
  const now = Date.now();
  return {
    version: 1,
    tasks: [
      {
        id: 't-overdue',
        title: 'Deploy Gateway',
        description: 'Verificar endpoints',
        priority: 'high',
        status: 'in_progress',
        dueDate: dateKeyOffset(-3),
        projectId: 'p-1',
        createdAt: now - 10 * MS_DAY,
        updatedAt: now,
        completedAt: null,
      },
      {
        id: 't-soon',
        title: 'Preparar Slides',
        description: '',
        priority: 'medium',
        status: 'todo',
        dueDate: dateKeyOffset(1),
        projectId: 'p-1',
        createdAt: now - 4 * MS_DAY,
        updatedAt: now,
        completedAt: null,
      },
      {
        id: 't-old',
        title: 'Rever Docs',
        description: '',
        priority: 'low',
        status: 'todo',
        dueDate: null,
        projectId: 'p-old',
        createdAt: now - 40 * MS_DAY,
        updatedAt: now - 35 * MS_DAY,
        completedAt: null,
      },
    ],
    projects: [
      {
        id: 'p-1',
        name: 'Plataforma Orbital',
        description: '',
        status: 'active',
        priority: 'high',
        startDate: dateKeyOffset(-30),
        deadline: dateKeyOffset(2),
        archived: false,
        createdAt: now - 30 * MS_DAY,
        updatedAt: now,
      },
      {
        id: 'p-old',
        name: 'Arquivo Antigo',
        description: '',
        status: 'active',
        priority: 'low',
        startDate: dateKeyOffset(-60),
        deadline: null,
        archived: false,
        createdAt: now - 60 * MS_DAY,
        updatedAt: now - 35 * MS_DAY,
      },
    ],
    notes: [],
    goals: [
      {
        id: 'g-done',
        title: 'Concluir Fase Alpha',
        description: '',
        targetDate: null,
        target: 100,
        current: 100,
        unit: '%',
        createdAt: now - 30 * MS_DAY,
        updatedAt: now - 2 * MS_DAY,
        completedAt: now - 2 * MS_DAY,
        log: [{ at: now - 2 * MS_DAY, value: 100 }],
      },
      {
        id: 'g-overdue',
        title: 'Lançar Beta Pública',
        description: '',
        targetDate: dateKeyOffset(-4),
        target: 100,
        current: 40,
        unit: 'tarefas',
        createdAt: now - 30 * MS_DAY,
        updatedAt: now - 1 * MS_DAY,
        completedAt: null,
        log: [{ at: now - 1 * MS_DAY, value: 40 }],
      },
      {
        id: 'g-stale',
        title: 'Escrever Manual',
        description: '',
        targetDate: null,
        target: 50,
        current: 10,
        unit: 'págs',
        createdAt: now - 45 * MS_DAY,
        updatedAt: now - 45 * MS_DAY,
        completedAt: null,
        log: [{ at: now - 45 * MS_DAY, value: 10 }],
      },
    ],
    focusSessions: [
      { id: 'f1', mode: 'focus', durationMs: 25 * 60_000, startedAt: now, completedAt: now + 25 * 60_000, taskId: 't-overdue' },
      { id: 'f2', mode: 'focus', durationMs: 25 * 60_000, startedAt: now, completedAt: now + 25 * 60_000, taskId: 't-overdue' },
      { id: 'f3', mode: 'focus', durationMs: 25 * 60_000, startedAt: now, completedAt: now + 25 * 60_000, taskId: 't-overdue' },
      { id: 'f4', mode: 'focus', durationMs: 25 * 60_000, startedAt: now - MS_DAY, completedAt: now - MS_DAY + 25 * 60_000, taskId: 't-overdue' },
      { id: 'f5', mode: 'focus', durationMs: 25 * 60_000, startedAt: now - 2 * MS_DAY, completedAt: now - 2 * MS_DAY + 25 * 60_000, taskId: 't-overdue' },
    ],
    recurringTasks: [
      {
        id: 'rt-1',
        title: 'Backup Diário Real',
        description: '',
        priority: 'medium',
        projectId: 'p-1',
        freq: 'daily',
        weekDays: [],
        monthDay: null,
        startDate: dateKeyOffset(-10),
        endDate: null,
        status: 'active',
        createdAt: now - 10 * MS_DAY,
        updatedAt: now,
        occurrences: {
          [dateKeyOffset(0)]: 'failed',
          [dateKeyOffset(-1)]: 'failed',
        },
        completedAt: {},
      },
    ],
    memories: [],
    activity: [],
    settings: {
      theme: 'dark',
      accent: 'ion',
      motion: 'system',
      glassMode: 'balanced',
      sound: true,
      desktopNotifications: false,
      autoStartBreaks: false,
      sidebarCollapsed: false,
      profile,
      language,
      graphicsQuality: 'auto',
      memoryEnabled: true,
    },
  };
}

async function seedIndexedDBAndLegacyNotif(
  page: Page,
  profile: 'essential' | 'intelligent' | 'advanced',
  language: 'pt-MZ' | 'en',
) {
  const seed = buildSeedData(profile, language);
  await page.goto('/#/overview');
  await page.waitForTimeout(300);

  await page.evaluate(async (payload) => {
    window.localStorage.setItem('orbit:language-default-pt-mz-v1', '1');
    const legacy = {
      version: 1,
      notifications: [
        {
          id: 'legacy-1',
          category: 'deadline',
          origin: 'deadline_approaching',
          level: 'high',
          title: 'Deadline approaching: Relatório Legado',
          description: 'Task "Relatório Legado" is due tomorrow (project: Finanças).',
          justification: 'Due date: 2026-12-29, 1 day(s) remaining.',
          createdAt: Date.now() - 3600_000,
          updatedAt: Date.now() - 3600_000,
          state: 'active',
          snoozedUntil: null,
          related: { tasks: ['t-soon'], projects: ['p-1'], goals: [], recurringTasks: [] },
          fingerprint: 'deadline:deadline_approaching:legacy-1',
          action: { label: 'Open task', type: 'navigate', target: '#/tasks?task=t-soon' },
        },
      ],
    };
    window.localStorage.setItem('orbit:proactive:notifications', JSON.stringify(legacy));

    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('orbit', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) {
          req.result.createObjectStore('kv');
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(payload, 'data');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, seed);

  await page.reload();
  await expect(page.locator('.sidebar')).toBeVisible();
}

test.describe('ORBIT Intelligence localization & profile separation', () => {
  test('Profile Matrix: Essential hides Intelligence and redirects #/intelligence', async ({ page }) => {
    await seedIndexedDBAndLegacyNotif(page, 'essential', 'pt-MZ');

    await expect(page.locator('.sidebar a[href="#/intelligence"]')).toHaveCount(0);

    // Command palette
    await page.keyboard.press('Control+k');
    await expect(page.locator('.palette')).toBeVisible();
    await expect(page.locator('.palette')).not.toContainText('Inteligência');
    await page.keyboard.press('Escape');

    // Keyboard shortcut g+l
    await page.keyboard.press('g');
    await page.keyboard.press('l');
    await page.waitForTimeout(150);
    expect(page.url()).not.toContain('#/intelligence');

    // Direct hash access redirects to Overview
    await page.goto('/#/intelligence');
    await expect(page).toHaveURL(/#\/overview/);

    // Mobile nav More sheet
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.mobile-nav button').click();
    await expect(page.locator('#more-sheet a[href="#/intelligence"]')).toHaveCount(0);
  });

  test('Profile Matrix: Advanced hides Intelligence in all entry points and redirects #/intelligence', async ({ page }) => {
    await seedIndexedDBAndLegacyNotif(page, 'advanced', 'pt-MZ');

    await expect(page.locator('.sidebar a[href="#/intelligence"]')).toHaveCount(0);

    await page.keyboard.press('Control+k');
    await expect(page.locator('.palette')).toBeVisible();
    await expect(page.locator('.palette')).not.toContainText('Inteligência');
    await page.keyboard.press('Escape');

    await page.keyboard.press('g');
    await page.keyboard.press('l');
    await page.waitForTimeout(150);
    expect(page.url()).not.toContain('#/intelligence');

    await page.goto('/#/intelligence');
    await expect(page).toHaveURL(/#\/overview/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.mobile-nav button').click();
    await expect(page.locator('#more-sheet a[href="#/intelligence"]')).toHaveCount(0);
  });

  test('Profile Matrix + Language Matrix: Intelligent shows fully localized pt-MZ and switches cleanly to en', async ({ page }) => {
    await seedIndexedDBAndLegacyNotif(page, 'intelligent', 'pt-MZ');

    // Sidebar + Command Palette + Mobile visibility
    await expect(page.locator('.sidebar a[href="#/intelligence"]')).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(page.locator('.palette')).toContainText('Inteligência');
    await page.keyboard.press('Escape');

    // Open Intelligence page
    await page.locator('.sidebar a[href="#/intelligence"]').click();
    await expect(page).toHaveURL(/#\/intelligence/);
    await expect(page.locator('.page')).toContainText('Deploy Gateway');
    await expect(page.locator('.page')).toContainText('Plataforma Orbital');
    await expect(page.locator('.page')).toContainText('Lançar Beta Pública');

    const ptText = await page.locator('#main').innerText();
    expect(ptText).not.toMatch(/Overdue deadline|Due today or tomorrow|Priority:|Active project|Overdue task|Upcoming deadline|Goal completed|No target date set|Focus sessions concentrated|Consistent daily focus rhythm|Repeated focus on|project task focus|goal stagnation|smart_priorities|\{\{m\}\}/i);
    expect(ptText).toMatch(/Prioridades inteligentes/i);
    expect(ptText).toMatch(/Análise de objetivos/i);
    expect(ptText).toMatch(/Análise de foco/i);
    expect(ptText).toMatch(/Análise contextual/i);

    // Proactive bell localized in pt-MZ (including legacy notification)
    await page.locator('.proactive-bell__btn').click();
    await expect(page.locator('.proactive-bell__panel')).toBeVisible();
    const bellPt = await page.locator('.proactive-bell__panel').innerText();
    expect(bellPt).toContain('Alertas proativos');
    expect(bellPt).not.toMatch(/Deadline approaching:|Open task|Open project|Open goal|Open recurring task/);
    await page.keyboard.press('Escape');

    // Switch to English in Settings and confirm immediate switch
    await page.goto('/#/settings');
    const profilePanel = page.locator('.settings-panel').filter({ hasText: 'Perfil de funcionamento' });
    await expect(profilePanel).toContainText('fase posterior');
    await page.getByRole('radio', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('.settings-panel').filter({ hasText: 'Operating profile' })).toContainText('later phase');

    await page.goto('/#/intelligence');
    const enText = await page.locator('#main').innerText();
    expect(enText).toContain('Overdue deadline');
    expect(enText).toMatch(/Goal analysis/i);
    expect(enText).toMatch(/Focus analysis/i);
    expect(enText).toMatch(/Contextual analysis/i);
  });
});
