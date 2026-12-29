import { expect, test, type Page } from '@playwright/test';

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

const ACCENTS = ['electric', 'mint', 'ion', 'solar', 'plasma'] as const;

const VIEWPORTS = [
  { width: 1440, height: 1000 },
  { width: 1280, height: 900 },
  { width: 1024, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const;

async function ensureGlassMode(page: Page) {
  await page.goto('/#/settings');
  await page.waitForSelector('[data-testid="glass-mode-preview"]', { timeout: 15000 });
  const btn = page.locator('[data-testid="glass-mode-preview"] button');
  await btn.click();
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'glass');
}

async function seedMinimalBrowserData(page: Page) {
  await page.goto('/#/settings');
  await page.waitForSelector('.settings-panel', { timeout: 15000 });
  const profileRadios = page.locator('[role="radiogroup"]').filter({ hasText: /Intelligent|Inteligente/ });
  if (await profileRadios.count()) {
    const intelBtn = profileRadios.locator('button', { hasText: /Intelligent|Inteligente/ }).first();
    if (await intelBtn.isVisible()) await intelBtn.click();
  }
}

test.describe('ORBIT Premium Glass Mode (Browser Edition)', () => {
  test('Settings exposes 4 modes in browser, persists Vidro/Glass across reload, and switches back cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/settings');
    await page.waitForSelector('[data-testid="glass-mode-preview"]', { timeout: 20000 });

    const group = page.getByRole('radiogroup', { name: /Modo Vidro|Glass Mode/i });
    await expect(group.getByRole('radio')).toHaveCount(4);

    // Switch to Vidro / Glass
    const glassRadio = group.getByRole('radio', { name: /^(Vidro|Glass)$/i });
    await glassRadio.click();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'glass');
    await expect(glassRadio).toHaveAttribute('aria-checked', 'true');

    // Reload and verify persistence via theme-init.js + store
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'glass');
    const persisted = await page.evaluate(() => localStorage.getItem('orbit:glass'));
    expect(persisted).toBe('glass');

    // Verify clean fallback to Immersive
    const immRadio = page.getByRole('radiogroup', { name: /Modo Vidro|Glass Mode/i }).getByRole('radio', { name: /^(Imersivo|Immersive)$/i });
    await immRadio.click();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'immersive');
  });

  test('All 9 pages and mobile render under glass mode with ZERO blur (backdrop, CSS filter, SVG feGaussianBlur)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await seedMinimalBrowserData(page);
    await ensureGlassMode(page);

    const runBlurAudit = async () =>
      page.evaluate(() => {
        const blurredBackdrop: string[] = [];
        const blurredFilter: string[] = [];
        const blurredSvg: string[] = [];
        const hasSvgGaussian = new Set<string>();
        for (const f of Array.from(document.querySelectorAll('svg filter'))) {
          if (f.querySelector('feGaussianBlur') && f.id) {
            hasSvgGaussian.add(f.id);
          }
        }
        for (const el of Array.from(document.querySelectorAll('*'))) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const cs = getComputedStyle(el);
          const id = `${el.tagName.toLowerCase()}.${Array.from(el.classList).slice(0, 3).join('.')}`;
          const bf = (cs.backdropFilter || (cs as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter || '').trim();
          if (bf && bf !== 'none') {
            blurredBackdrop.push(`${id} (${bf})`);
          }
          const fl = (cs.filter || '').trim();
          if (fl && fl !== 'none') {
            if (fl.includes('blur(') || fl.includes('drop-shadow(')) {
              blurredFilter.push(`${id} (${fl})`);
            }
            const m = fl.match(/url\(["']?#([^"')]+)["']?\)/);
            if (m && hasSvgGaussian.has(m[1])) {
              blurredSvg.push(`${id} (${fl})`);
            }
          }
        }
        return { blurredBackdrop, blurredFilter, blurredSvg };
      });

    for (const route of PAGES) {
      await page.goto(`/#/${route}`);
      await page.waitForSelector('main', { state: 'visible', timeout: 10000 });
      await page.waitForTimeout(80);
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'glass');

      const audit = await runBlurAudit();
      expect(audit.blurredBackdrop, `backdrop-filter on #/${route}`).toEqual([]);
      expect(audit.blurredFilter, `filter blur/drop-shadow on #/${route}`).toEqual([]);
      expect(audit.blurredSvg, `SVG feGaussianBlur on #/${route}`).toEqual([]);
    }

    // Confirm crystal visual identity (specular gradient + bevel shadow) remains intact on Overview
    await page.goto('/#/overview');
    await page.waitForSelector('.topbar__crumb', { state: 'visible' });
    const crystal = await page.locator('.topbar__crumb').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bgImage: cs.backgroundImage, shadow: cs.boxShadow };
    });
    expect(crystal.bgImage).not.toBe('none');
    expect(crystal.shadow).not.toBe('none');

    // Mobile viewport check (overrides global.css .mobile-nav blur!)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(120);
    const mobileAudit = await runBlurAudit();
    expect(mobileAudit.blurredBackdrop, 'Mobile backdrop-filter').toEqual([]);
    expect(mobileAudit.blurredFilter, 'Mobile filter blur/drop-shadow').toEqual([]);
    expect(mobileAudit.blurredSvg, 'Mobile SVG feGaussianBlur').toEqual([]);
  });

  test('Overlays (Command Palette, Modal, Notifications) have zero blur in glass mode while immersive keeps its blur', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await seedMinimalBrowserData(page);
    await ensureGlassMode(page);
    await page.goto('/#/overview');

    // Command Palette (zero blur, crisp crystal material)
    await page.locator('.search-trigger').click();
    await expect(page.locator('.palette')).toBeVisible();
    const pal = await page.locator('.palette').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bf: cs.backdropFilter, bgImage: cs.backgroundImage, shadow: cs.boxShadow };
    });
    expect(pal.bf).toBe('none');
    expect(pal.bgImage).not.toBe('none');
    expect(pal.shadow).not.toBe('none');
    await page.keyboard.press('Escape');
    await expect(page.locator('.palette')).toBeHidden();

    // New Task Modal (zero blur, crisp crystal material)
    await page.locator('.topbar__new').click();
    await expect(page.locator('.modal')).toBeVisible();
    const modal = await page.locator('.modal').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bf: cs.backdropFilter, bgImage: cs.backgroundImage, shadow: cs.boxShadow };
    });
    expect(modal.bf).toBe('none');
    expect(modal.bgImage).not.toBe('none');
    expect(modal.shadow).not.toBe('none');
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal')).toBeHidden();

    // Notifications panel (if bell visible in Intelligent profile)
    const bell = page.locator('.proactive-bell__btn');
    if (await bell.count()) {
      await bell.click();
      await expect(page.locator('.proactive-bell__panel')).toBeVisible();
      const bellPanelBlur = await page.locator('.proactive-bell__panel').evaluate((el) => getComputedStyle(el).backdropFilter);
      expect(bellPanelBlur).toBe('none');
      await bell.click();
    }

    // Verify Immersive mode still retains its own blur (untouched!)
    await page.evaluate(() => {
      document.documentElement.dataset.glass = 'immersive';
    });
    await page.locator('.search-trigger').click();
    await expect(page.locator('.palette')).toBeVisible();
    const immPaletteBlur = await page.locator('.palette').evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(immPaletteBlur).toContain('blur(');
    await page.keyboard.press('Escape');
  });

  test('Dark & Light themes across all 5 accents apply cleanly with zero horizontal overflow across 5 viewports', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await ensureGlassMode(page);
    await page.goto('/#/overview');

    for (const theme of ['dark', 'light'] as const) {
      for (const accent of ACCENTS) {
        await page.evaluate(
          ({ t, a }) => {
            document.documentElement.dataset.theme = t;
            document.documentElement.dataset.accent = a;
          },
          { t: theme, a: accent },
        );
        const topbarCrumbBg = await page.locator('.topbar__crumb').evaluate((el) => getComputedStyle(el).backgroundImage);
        expect(topbarCrumbBg, `${theme}/${accent} glass surface`).not.toBe('none');
      }
    }

    // Restore dark theme and check 5 viewports for zero horizontal overflow
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.dataset.accent = 'solar';
    });
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Horizontal overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
    }
  });

  test('Custom wallpaper hides ambient lights under glass mode', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await ensureGlassMode(page);
    await page.goto('/#/overview');

    await page.evaluate(() => {
      document.documentElement.dataset.wallpaper = 'active';
    });
    const ambientState = await page.evaluate(() => {
      const bodyBefore = getComputedStyle(document.body, '::before').display;
      const ovAmb = document.querySelector('.ov-ambient');
      const ovAmbDisplay = ovAmb ? getComputedStyle(ovAmb).display : 'none';
      const appBodyBeforeOpacity = getComputedStyle(document.querySelector('.app__body')!, '::before').opacity;
      return { bodyBefore, ovAmbDisplay, appBodyBeforeOpacity };
    });

    expect(ambientState.bodyBefore).toBe('none');
    expect(ambientState.ovAmbDisplay).toBe('none');
    expect(ambientState.appBodyBeforeOpacity).toBe('0');
  });

  test('Tauri desktop simulation exposes all 4 modes including Glass with zero-blur titlebar and reload persistence', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/settings');
    await page.waitForSelector('[data-testid="glass-mode-preview"]', { timeout: 15000 });

    const group = page.getByRole('radiogroup', { name: /Modo Vidro|Glass Mode/i });
    await expect(group.getByRole('radio')).toHaveCount(4);
    await expect(page.locator('[data-testid="glass-mode-preview"]')).toBeVisible();

    // Activate Glass mode through Settings (persists to IndexedDB!)
    await group.getByRole('radio', { name: /^(Vidro|Glass)$/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'glass');

    // Integrated Windows Desktop titlebar stays seamless and zero-blur
    const titlebar = page.locator('[data-testid="desktop-titlebar"]');
    await expect(titlebar).toBeVisible();
    await expect(page.locator('[data-testid="win-minimize"]')).toBeVisible();
    await expect(page.locator('[data-testid="win-maximize"]')).toBeVisible();
    await expect(page.locator('[data-testid="win-close"]')).toBeVisible();
    const tbStyle = await titlebar.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bf: cs.backdropFilter, bg: cs.backgroundColor };
    });
    expect(tbStyle.bf).toBe('none');
    expect(tbStyle.bg).toBe('rgba(0, 0, 0, 0)');

    // Persist across reload in Tauri runtime
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'glass');
  });

  test('Settings positions Desktop Integration directly below About ORBIT without duplication across PT-MZ, EN, and viewports', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/settings');
    await page.waitForSelector('[data-testid="settings-about-desktop-stack"]', { timeout: 15000 });

    await expect(page.locator('[data-testid="autostart-switch"]')).toHaveCount(1);
    const stack = page.locator('[data-testid="settings-about-desktop-stack"]');
    const panels = stack.locator('.settings-panel');
    await expect(panels).toHaveCount(2);

    const aboutRect = await panels.nth(0).boundingBox();
    const desktopRect = await panels.nth(1).boundingBox();
    expect(aboutRect).not.toBeNull();
    expect(desktopRect).not.toBeNull();
    expect(desktopRect!.y).toBeGreaterThanOrEqual(aboutRect!.y + aboutRect!.height - 1);
    expect(Math.abs(desktopRect!.x - aboutRect!.x)).toBeLessThanOrEqual(2);

    // Confirm both PT-MZ and EN titles render inside the stacked pair
    const text1 = await panels.nth(0).innerText();
    const text2 = await panels.nth(1).innerText();
    expect(text1).toMatch(/Sobre o ORBIT|About ORBIT/i);
    expect(text2).toMatch(/Aplicação Windows|Windows App/i);

    for (const vp of [{ width: 1024, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Settings overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
    }
  });

  test('Bottom dead space eliminated on populated Overview (Performance Markets) and Tasks with docked sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ensureGlassMode(page);
    await page.goto('/#/overview');
    await page.waitForTimeout(300);

    const loadSample = page.getByRole('button', { name: /Carregar espaço de exemplo|Load sample/i });
    if (await loadSample.count()) {
      await loadSample.first().click();
      await page.waitForTimeout(250);
      const confirm = page.locator('.modal button').last();
      if (await confirm.count()) await confirm.click();
      await page.waitForTimeout(450);
    }
    const chk = page.locator('.tcheck').first();
    if (await chk.count()) {
      await chk.click();
      await page.waitForTimeout(350);
    }

    for (const route of ['overview', 'tasks'] as const) {
      await page.goto(`/#/${route}`);
      await page.waitForSelector('.page', { state: 'visible', timeout: 10000 });
      await page.waitForTimeout(250);
      await page.evaluate(() => window.scrollTo(0, 999999));
      await page.waitForTimeout(150);

      const metrics = await page.evaluate(() => {
        const sy = window.scrollY;
        const sh = document.documentElement.scrollHeight;
        const pageEl = document.querySelector('.page')!;
        const last = pageEl.lastElementChild!;
        const lastBottom = Math.round(last.getBoundingClientRect().bottom + sy);
        const sb = document.querySelector('.sidebar');
        const sbTop = sb ? Math.round(sb.getBoundingClientRect().top) : 0;
        return { gapBelowLast: sh - lastBottom, sbTop };
      });

      expect(metrics.gapBelowLast, `Trailing dead space on #/${route}`).toBeLessThanOrEqual(36);
      expect(metrics.sbTop, `Sidebar pushed upward on #/${route}`).toBeGreaterThanOrEqual(0);
    }
  });

  test('Tauri Windows native notifications: uses OS IPC without browser/website copy and handles Windows denied state', async ({ page }) => {
    await page.addInitScript(() => {
      const calls: Array<{ cmd: string; args: unknown }> = [];
      (window as unknown as Record<string, unknown>).__ORBIT_NOTIF_CALLS__ = calls;
      (window as unknown as Record<string, unknown>).__ORBIT_NOTIF_STATE__ = { state: 'granted', reason: 'enabled' };
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args: unknown) => {
          calls.push({ cmd, args });
          const st = (window as unknown as Record<string, { state: string; reason: string }>).__ORBIT_NOTIF_STATE__;
          if (cmd === 'notification_get_status' || cmd === 'notification_request_permission') return st;
          if (cmd === 'notification_send') return { sent: st.state === 'granted', status: st };
          if (cmd === 'autostart_is_enabled') return false;
          if (cmd === 'wallpaper_get_meta') return null;
          return null;
        },
        transformCallback: () => 0,
      };
    });

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/settings');
    await page.waitForSelector('.settings-panel', { timeout: 15000 });

    const notifPanel = page.locator('.settings-panel').filter({ has: page.locator('.panel__title', { hasText: /Notificações|Notifications/i }) });
    const panelText = await notifPanel.innerText();
    expect(panelText).not.toMatch(/Bloqueado pelo navegador|para este site|Blocked by the browser|for this site/i);

    const desktopSwitch = notifPanel.getByRole('switch', { name: /Notificações de área de trabalho|Desktop notifications/i });
    await desktopSwitch.click();
    await expect(desktopSwitch).toHaveAttribute('aria-checked', 'true');

    // Test notification button appears and dispatches native IPC notification_send
    const testBtn = page.locator('[data-testid="test-notification-btn"]');
    await expect(testBtn).toBeVisible();
    await testBtn.click();

    const calls = await page.evaluate(() => (window as unknown as Record<string, Array<{ cmd: string }>>).__ORBIT_NOTIF_CALLS__);
    expect(calls.some((c) => c.cmd === 'notification_request_permission')).toBe(true);
    expect(calls.some((c) => c.cmd === 'notification_send')).toBe(true);

    // Turning off disables notifications
    await desktopSwitch.click();
    await expect(desktopSwitch).toHaveAttribute('aria-checked', 'false');

    // When Windows blocks notifications, show Windows Settings guidance (NEVER browser/website copy)
    await page.evaluate(() => {
      (window as unknown as Record<string, { state: string; reason: string }>).__ORBIT_NOTIF_STATE__ = {
        state: 'denied',
        reason: 'disabled_app',
      };
    });
    await desktopSwitch.click();
    await expect(desktopSwitch).toHaveAttribute('aria-checked', 'false');
    const deniedText = await notifPanel.innerText();
    expect(deniedText).toMatch(/Definições do Windows|Windows Settings/i);
    expect(deniedText).not.toMatch(/Bloqueado pelo navegador|para este site|Blocked by the browser|for this site/i);
  });
});
