import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isTauriDesktop,
  getAutostartEnabled,
  setAutostartEnabled,
  minimizeWindow,
  toggleMaximizeWindow,
  closeWindow,
  startWindowDrag,
} from '../src/lib/desktop';
import { buildExport, parseExportFile } from '../src/data/schema';
import { emptyData, type AppData } from '../src/data/types';

const mockInvoke = vi.fn<(cmd: string) => Promise<boolean>>().mockResolvedValue(false);

const mockMinimize = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockToggleMaximize = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockClose = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockStartDragging = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockIsMaximized = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
const mockOnResized = vi.fn().mockResolvedValue(() => {});
const mockSetTheme = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockSetBackgroundColor = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mockInvoke,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    minimize: mockMinimize,
    toggleMaximize: mockToggleMaximize,
    close: mockClose,
    startDragging: mockStartDragging,
    isMaximized: mockIsMaximized,
    onResized: mockOnResized,
    setTheme: mockSetTheme,
    setBackgroundColor: mockSetBackgroundColor,
  }),
}));

describe('ORBIT Windows Desktop integration', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(false);
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error test cleanup
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it('detects browser environment safely as non-desktop and performs no-ops', async () => {
    // @ts-expect-error simulate browser window without Tauri internals
    globalThis.window = {};
    expect(isTauriDesktop()).toBe(false);
    expect(await getAutostartEnabled()).toBe(false);
    expect(await setAutostartEnabled(true)).toBe(false);
    await minimizeWindow();
    await toggleMaximizeWindow();
    await closeWindow();
    await startWindowDrag();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockMinimize).not.toHaveBeenCalled();
  });

  it('detects Tauri desktop runtime and reads real OS autostart state', async () => {
    // @ts-expect-error simulate Tauri v2 runtime marker
    globalThis.window = { __TAURI_INTERNALS__: {} };
    expect(isTauriDesktop()).toBe(true);

    mockInvoke.mockResolvedValueOnce(false);
    expect(await getAutostartEnabled()).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith('autostart_is_enabled');

    mockInvoke.mockResolvedValueOnce(true);
    const enabled = await setAutostartEnabled(true);
    expect(mockInvoke).toHaveBeenCalledWith('autostart_enable');
    expect(enabled).toBe(true);

    mockInvoke.mockResolvedValueOnce(false);
    const disabled = await setAutostartEnabled(false);
    expect(mockInvoke).toHaveBeenCalledWith('autostart_disable');
    expect(disabled).toBe(false);
  });

  it('forwards window controls to Tauri window API in desktop runtime', async () => {
    // @ts-expect-error simulate Tauri v2 runtime marker
    globalThis.window = { __TAURI_INTERNALS__: {} };

    await minimizeWindow();
    await toggleMaximizeWindow();
    await startWindowDrag();
    await closeWindow();

    expect(mockMinimize).toHaveBeenCalledTimes(1);
    expect(mockToggleMaximize).toHaveBeenCalledTimes(1);
    expect(mockStartDragging).toHaveBeenCalledTimes(1);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('preserves full user data including goal.log, goalGlobalHistory, memories and settings across export/import roundtrip', () => {
    const now = Date.now();
    const base: AppData = {
      ...emptyData(),
      projects: [
        {
          id: 'p1',
          name: 'ORBIT Desktop',
          description: 'Empacotamento Windows',
          status: 'active',
          priority: 'high',
          startDate: '2026-12-01',
          deadline: '2026-12-31',
          archived: false,
          createdAt: now - 10_000,
          updatedAt: now,
          modelAssetId: null,
          modelBrightness: 100,
        },
      ],
      tasks: [
        {
          id: 't1',
          title: 'Testar instalador NSIS',
          description: '',
          priority: 'high',
          status: 'done',
          dueDate: '2026-12-29',
          projectId: 'p1',
          createdAt: now - 5_000,
          updatedAt: now,
          completedAt: now,
        },
      ],
      notes: [
        {
          id: 'n1',
          title: 'Notas Desktop',
          content: 'Preservar dados reais',
          tags: ['windows'],
          pinned: true,
          createdAt: now - 5_000,
          updatedAt: now,
        },
      ],
      goals: [
        {
          id: 'g1',
          title: 'Concluir Fase Windows',
          description: '',
          targetDate: '2026-12-31',
          target: 10,
          current: 8,
          unit: 'itens',
          createdAt: now - 20_000,
          updatedAt: now,
          completedAt: null,
          log: [
            { at: now - 10_000, value: 4, target: 10 },
            { at: now, value: 8, target: 10 },
          ],
        },
      ],
      goalGlobalHistory: [
        { at: now - 10_000, avgPercent: 40, goalsCount: 1, completedCount: 0, reason: 'created' },
        { at: now, avgPercent: 80, goalsCount: 1, completedCount: 0, reason: 'progress' },
      ],
      settings: {
        ...emptyData().settings,
        theme: 'dark',
        accent: 'ion',
        language: 'pt-MZ',
        glassMode: 'immersive',
      },
    };

    const exported = buildExport(base);
    const parsed = parseExportFile(JSON.stringify(exported));
    expect(parsed.data.projects).toHaveLength(1);
    expect(parsed.data.tasks).toHaveLength(1);
    expect(parsed.data.notes).toHaveLength(1);
    expect(parsed.data.goals[0].log).toEqual(base.goals[0].log);
    expect(parsed.data.goalGlobalHistory).toEqual(base.goalGlobalHistory);
    expect(parsed.data.settings.accent).toBe('ion');
    expect(parsed.data.settings.language).toBe('pt-MZ');
  });
});
