import { afterEach, describe, expect, it, vi } from 'vitest';

const mockInvoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

import {
  getNotificationErrorKey,
  getNotificationPermissionStatus,
  isDesktopNotificationSupported,
  requestNotificationPermission,
  sendDesktopNotification,
} from '../src/lib/notifications';

afterEach(() => {
  mockInvoke.mockReset();
  vi.unstubAllGlobals();
});

describe('notifications adapter — Chrome / Web runtime', () => {
  it('reports unsupported when window.Notification is absent', async () => {
    vi.stubGlobal('window', {});
    expect(isDesktopNotificationSupported()).toBe(false);
    expect(await getNotificationPermissionStatus()).toEqual({ state: 'unsupported', runtime: 'web' });
    expect(await requestNotificationPermission()).toEqual({ state: 'unsupported', runtime: 'web' });
    expect(await sendDesktopNotification({ title: 'ORBIT', body: 'Hello' })).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('uses Web Notification API in browser without touching Tauri IPC', async () => {
    const requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
    const ctor = vi.fn();
    class FakeNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = requestPermission;
      constructor(title: string, opts: NotificationOptions) {
        ctor(title, opts);
      }
    }
    vi.stubGlobal('window', { Notification: FakeNotification });
    vi.stubGlobal('Notification', FakeNotification);

    expect(isDesktopNotificationSupported()).toBe(true);
    expect(await getNotificationPermissionStatus()).toEqual({ state: 'default', runtime: 'web' });

    const req = await requestNotificationPermission();
    expect(req).toEqual({ state: 'granted', runtime: 'web' });
    expect(requestPermission).toHaveBeenCalledTimes(1);

    FakeNotification.permission = 'granted';
    const sent = await sendDesktopNotification({ title: 'ORBIT', body: 'Focus done', tag: 'orbit-focus' });
    expect(sent).toBe(true);
    expect(ctor).toHaveBeenCalledWith('ORBIT', expect.objectContaining({ body: 'Focus done', tag: 'orbit-focus' }));
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('returns browser-specific error keys only on web runtime', () => {
    expect(getNotificationErrorKey({ state: 'denied', runtime: 'web' })).toBe('focus.notificationPermissionDenied');
    expect(getNotificationErrorKey({ state: 'unsupported', runtime: 'web' })).toBe('focus.desktopNotificationsUnsupported');
  });
});

describe('notifications adapter — Tauri Windows native runtime', () => {
  it('never touches browser Notification API and delegates exclusively to Rust WinRT commands', async () => {
    const webRequestPermission = vi.fn(async () => 'denied' as NotificationPermission);
    class BlockedWebNotification {
      static permission: NotificationPermission = 'denied';
      static requestPermission = webRequestPermission;
    }
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, Notification: BlockedWebNotification });
    vi.stubGlobal('Notification', BlockedWebNotification);

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'notification_get_status') return { state: 'granted', reason: 'enabled' };
      if (cmd === 'notification_request_permission') return { state: 'granted', reason: 'enabled' };
      if (cmd === 'notification_send') return { sent: true, status: { state: 'granted', reason: 'enabled' } };
      throw new Error(`Unexpected command: ${cmd}`);
    });

    expect(isDesktopNotificationSupported()).toBe(true);
    expect(await getNotificationPermissionStatus()).toEqual({
      state: 'granted',
      runtime: 'desktop',
      reason: 'enabled',
    });
    expect(await requestNotificationPermission()).toEqual({
      state: 'granted',
      runtime: 'desktop',
      reason: 'enabled',
    });
    expect(await sendDesktopNotification({ title: 'ORBIT', body: 'Native toast', tag: 'orbit-test' })).toBe(true);

    expect(mockInvoke).toHaveBeenCalledWith('notification_get_status');
    expect(mockInvoke).toHaveBeenCalledWith('notification_request_permission');
    expect(mockInvoke).toHaveBeenCalledWith('notification_send', {
      request: { title: 'ORBIT', body: 'Native toast', tag: 'orbit-test', silent: false },
    });
    expect(webRequestPermission).not.toHaveBeenCalled();
  });

  it('surfaces real OS denied reasons without faking granted', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });

    mockInvoke.mockResolvedValueOnce({ state: 'denied', reason: 'disabled_system' });
    const sysStatus = await getNotificationPermissionStatus();
    expect(sysStatus).toEqual({ state: 'denied', runtime: 'desktop', reason: 'disabled_system' });
    expect(getNotificationErrorKey(sysStatus)).toBe('settings.desktopNotificationsWindowsDisabledSystem');

    mockInvoke.mockResolvedValueOnce({ state: 'denied', reason: 'disabled_app' });
    const appStatus = await requestNotificationPermission();
    expect(appStatus).toEqual({ state: 'denied', runtime: 'desktop', reason: 'disabled_app' });
    expect(getNotificationErrorKey(appStatus)).toBe('settings.desktopNotificationsWindowsDisabledApp');

    mockInvoke.mockResolvedValueOnce({ state: 'denied', reason: 'disabled_policy' });
    const policyStatus = await getNotificationPermissionStatus();
    expect(getNotificationErrorKey(policyStatus)).toBe('settings.desktopNotificationsWindowsDisabledPolicy');

    mockInvoke.mockResolvedValueOnce({ sent: false, status: { state: 'denied', reason: 'disabled_system' } });
    expect(await sendDesktopNotification({ title: 'ORBIT', body: 'Blocked' })).toBe(false);
  });

  it('rejects empty title and body without invoking IPC', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    expect(await sendDesktopNotification({ title: '   ', body: '' })).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
