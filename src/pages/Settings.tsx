import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, Check, Database, Download, EyeOff, FileWarning, Gauge, HardDrive, History, Image as ImageIcon, Keyboard, Monitor, Moon, Package, RefreshCw, RotateCw, Sparkles, Sun, Upload, Volume2, Trash2, Loader2 } from 'lucide-react';
import { useStore } from '../data/store';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/Confirm';
import { Modal } from '../components/Modal';
import { Kbd, PageHeader, Panel, Segmented } from '../components/ui';
import { modKey } from '../lib/platform';
import { ACCENTS, DEFAULT_SETTINGS, emptyData, type AccentKey, type AppData, type ExportFile, type Settings as S } from '../data/types';
import { mergeData, parseExportFile, ValidationError } from '../data/schema';
import { downloadExport, readTextFile } from '../lib/exporter';
import { storageBackend } from '../data/db';
import { formatDateTime } from '../lib/date';
import { cx } from '../lib/id';
import { playChime, unlockAudio } from '../focus/sound';
import {
  getNotificationErrorKey,
  getNotificationPermissionStatus,
  requestNotificationPermission,
  sendDesktopNotification,
  type NotificationPermissionStatus,
} from '../lib/notifications';
import { buildSampleData } from '../data/sample';
import { useLang } from '../lib/i18n';
import type { LangCode } from '../lib/i18n/types';
import { buildBackup, downloadBackup } from '../lib/backup/build';
import { previewBackup, restoreOrbitBackup, type BackupPreview } from '../lib/backup/restore';
import MemorySettingsPanel from '../components/MemorySettingsPanel';
import { getAutostartEnabled, getAvailableGlassModes, isTauriDesktop, resolveEffectiveGlassMode, setAutostartEnabled } from '../lib/desktop';
import { useWallpaper } from '../components/WallpaperProvider';
import { formatWallpaperSize, type WallpaperErrorCode } from '../lib/wallpaper';

function getAccentMeta(t: (key: string) => string): Record<AccentKey, { label: string; color: string }> {
  return {
    electric: { label: t('accent.electric'), color: '#3b82ff' },
    mint: { label: t('accent.mint'), color: '#2fd3a0' },
    ion: { label: t('accent.ion'), color: '#8b7dff' },
    solar: { label: t('accent.solar'), color: '#f0a43a' },
    plasma: { label: t('accent.plasma'), color: '#ff6b6b' },
  };
}

function Switch({ checked, onChange, label, description, icon, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; icon?: React.ReactNode; disabled?: boolean }) {
  return (
    <button className="setting-row setting-row--switch" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} disabled={disabled}>
      {icon && <span className="setting-row__icon">{icon}</span>}
      <span className="setting-row__text">
        <span className="setting-row__label">{label}</span>
        {description && <span className="setting-row__desc">{description}</span>}
      </span>
      <span className="switch" aria-hidden />
    </button>
  );
}

export default function Settings() {
  const { data, actions, replaceAll, restoreBackup, getBackupInfo } = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{ file: ExportFile; name: string } | null>(null);
  const [importErrors, setImportErrors] = useState<string[] | null>(null);
  const [backup, setBackup] = useState<Awaited<ReturnType<typeof getBackupInfo>>>(null);
  const [estimate, setEstimate] = useState<string | null>(null);
  const [permStatus, setPermStatus] = useState<NotificationPermissionStatus>(() => ({
    state: 'default',
    runtime: isTauriDesktop() ? 'desktop' : 'web',
  }));
  const [testNotifBusy, setTestNotifBusy] = useState(false);
  const s = data.settings;
  const { t } = useLang();
  const set = (patch: Partial<S>) => actions.updateSettings(patch);

  // ───── Model brightness state ─────
  const [brightnessProjectId, setBrightnessProjectId] = useState<string | null>(null);
  const [brightnessValue, setBrightnessValue] = useState<number | null>(null);

  const projectsWithModels = data.projects.filter((p) => p.modelAssetId);
  const selectedProject = brightnessProjectId
    ? projectsWithModels.find((p) => p.id === brightnessProjectId)
    : projectsWithModels[0] ?? null;

  const currentBrightness =
    brightnessValue !== null ? brightnessValue : selectedProject?.modelBrightness ?? 100;

  // ───── Backup / Restore (.orbitbackup) state ─────
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [backupImporting, setBackupImporting] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);

  // ───── Windows Desktop autostart state (always read from OS) ─────
  const desktopRuntime = isTauriDesktop();
  const [autostartEnabled, setAutostartEnabledState] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);

  // ───── Custom Wallpaper state ─────
  const wallpaper = useWallpaper();
  const wallpaperFileRef = useRef<HTMLInputElement>(null);

  const wallpaperErrorText = (code: WallpaperErrorCode): string => {
    if (code === 'INVALID_TOO_LARGE') return t('settings.wallpaper.errorTooLarge');
    if (code === 'INVALID_CORRUPT') return t('settings.wallpaper.errorCorrupt');
    if (code === 'INVALID_EMPTY' || code === 'INVALID_FORMAT') return t('settings.wallpaper.errorInvalidFormat');
    return t('settings.wallpaper.errorSaveFailed');
  };

  const onChooseWallpaper = async () => {
    if (wallpaper.isDesktop) {
      const res = await wallpaper.chooseDesktopWallpaper();
      if (res === 'applied') toast.success(t('settings.wallpaper.toastApplied'));
      else if (res === 'error') toast.error(t('settings.wallpaper.errorSaveFailed'));
      return;
    }
    wallpaperFileRef.current?.click();
  };

  const onWallpaperFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const res = await wallpaper.chooseBrowserFile(f);
    if (res === 'applied') toast.success(t('settings.wallpaper.toastApplied'));
    else toast.error(t('settings.wallpaper.errorInvalidFormat'));
  };

  const onResetWallpaper = async () => {
    const ok = await wallpaper.resetWallpaper();
    if (ok) toast.success(t('settings.wallpaper.toastReset'));
    else toast.error(t('settings.wallpaper.errorSaveFailed'));
  };

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void getNotificationPermissionStatus().then((status) => {
        if (active) setPermStatus(status);
      });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    if (!desktopRuntime) return;
    let active = true;
    getAutostartEnabled()
      .then((enabled) => {
        if (active) setAutostartEnabledState(enabled);
      })
      .catch(() => {
        if (active) setAutostartEnabledState(false);
      });
    return () => {
      active = false;
    };
  }, [desktopRuntime]);

  const toggleAutostart = async (next: boolean) => {
    if (!desktopRuntime || autostartBusy) return;
    setAutostartBusy(true);
    try {
      const confirmed = await setAutostartEnabled(next);
      setAutostartEnabledState(confirmed);
      toast.success(confirmed ? t('settings.autostartEnabled') : t('settings.autostartDisabled'));
    } catch {
      try {
        setAutostartEnabledState(await getAutostartEnabled());
      } catch {
        // leave current state unchanged
      }
      toast.error(t('settings.autostartError'));
    } finally {
      setAutostartBusy(false);
    }
  };

  const PROFILES: { value: S['profile']; label: string; desc: string }[] = [
    {
      value: 'essential',
      label: t('settings.profile.essential'),
      desc: t('settings.profile.desc.essential'),
    },
    {
      value: 'intelligent',
      label: t('settings.profile.intelligent'),
      desc: t('settings.profile.desc.intelligent'),
    },
    {
      value: 'advanced',
      label: t('settings.profile.advanced'),
      desc: t('settings.profile.desc.advanced'),
    },
  ];

  const refreshBackup = useCallback(() => {
    getBackupInfo().then(setBackup).catch(() => setBackup(null));
  }, [getBackupInfo]);

  useEffect(() => {
    refreshBackup();
    navigator.storage?.estimate?.().then((e) => {
      if (e.usage != null) setEstimate(`${(e.usage / 1024).toFixed(e.usage < 1024 * 100 ? 1 : 0)} KB used`);
    });
  }, [refreshBackup, data]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setImportErrors(null);
    try {
      const text = await readTextFile(f);
      const file = parseExportFile(text);
      setPendingImport({ file, name: f.name });
    } catch (err) {
      const issues = err instanceof ValidationError ? err.issues : [(err as Error).message];
      setImportErrors(issues);
      toast.error(t('settings.importFailed'));
    }
  };

  const doImport = async (mode: 'merge' | 'replace') => {
    if (!pendingImport) return;
    const incoming = pendingImport.file.data;
    if (mode === 'replace') {
      const r = await confirm({
        title: t('settings.importModal.title'),
        body: t('settings.resetDescription'),
        confirmLabel: t('settings.importModal.replace'),
        tone: 'danger',
      });
      if (!r.ok) return;
    }
    try {
      const next = mode === 'merge' ? mergeData(data, incoming) : { ...incoming, settings: { ...incoming.settings } };
      await replaceAll(next);
      setPendingImport(null);
      toast.success(mode === 'merge' ? t('settings.mergeSuccess') : t('settings.importSuccess'));
      refreshBackup();
    } catch (err) {
      toast.error(`${t('settings.importFailedDetail')} ${(err as Error).message}. ${t('settings.considerExportFirst')}`);
    }
  };

  const doReset = async () => {
    const r = await confirm({
      title: t('settings.reset'),
      body: (
        <>
          {t('settings.resetDescription')}
          <br />
          <br />
          {t('settings.considerExportFirst')}
        </>
      ),
      requireText: 'RESET',
      confirmLabel: t('projects.deleteProject'),
      tone: 'danger',
    });
    if (!r.ok) return;
    try {
      await replaceAll(emptyData());
      localStorage.removeItem('orbit:task-view');
      toast.success(t('settings.resetSuccess'));
      refreshBackup();
    } catch (err) {
      toast.error(`${t('settings.resetFailed')}: ${(err as Error).message}`);
    }
  };

  const doRestore = async () => {
    if (!backup) return;
    const r = await confirm({
      title: t('settings.restore'),
      body: `This replaces current data with the backup from ${formatDateTime(backup.savedAt)}. Your current data becomes the new backup, so this can be undone.`,
      confirmLabel: t('projects.restore'),
    });
    if (!r.ok) return;
    try {
      const ok = await restoreBackup();
      toast[ok ? 'success' : 'error'](ok ? t('settings.restoreSuccess') : t('settings.restoreFailed'));
      refreshBackup();
    } catch (err) {
      toast.error(`${t('settings.resetFailed')}: ${(err as Error).message}`);
    }
  };

  // ───── Backup export / import (.orbitbackup) ─────

  const doExportBackup = async () => {
    try {
      const blob = await buildBackup(data);
      downloadBackup(blob);
      toast.success(t('settings.backupSuccess'));
    } catch (err) {
      toast.error(`${t('settings.backupFailed')}: ${(err as Error).message}`);
    }
  };

  const onBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBackupError(null);
    setBackupPreview(null);
    setBackupFile(null);
    try {
      const preview = await previewBackup(f);
      setBackupFile(f);
      setBackupPreview(preview);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : t('settings.backupInvalid'));
      toast.error(t('settings.backupInvalid'));
    }
  };

  const doRestoreBackup = async () => {
    if (!backupPreview || !backupFile) return;
    const r = await confirm({
      title: t('settings.backupConfirm'),
      body: (
        <>
          <p>{t('settings.backupConfirmDesc')}</p>
          <dl className="counts" style={{ marginTop: 12 }}>
            <div><dt>{t('settings.backupCreatedAt')}</dt><dd className="mono">{backupPreview.createdAt}</dd></div>
            <div><dt>{t('settings.backupTasks')}</dt><dd className="mono">{backupPreview.tasks}</dd></div>
            <div><dt>{t('settings.backupProjects')}</dt><dd className="mono">{backupPreview.projects}</dd></div>
            <div><dt>{t('settings.backupNotes')}</dt><dd className="mono">{backupPreview.notes}</dd></div>
            <div><dt>{t('settings.backupGoals')}</dt><dd className="mono">{backupPreview.goals}</dd></div>
            <div><dt>{t('settings.backupSessions')}</dt><dd className="mono">{backupPreview.sessions}</dd></div>
            <div><dt>{t('settings.backupMemories')}</dt><dd className="mono">{backupPreview.memories}</dd></div>
            <div><dt>{t('settings.backupModels')}</dt><dd className="mono">{backupPreview.models}</dd></div>
            <div><dt>{t('settings.backupTotalSize')}</dt><dd className="mono">{backupPreview.totalSize} bytes</dd></div>
          </dl>
        </>
      ),
      confirmLabel: t('settings.backupRestore'),
      tone: 'danger',
    });
    if (!r.ok) return;
    setBackupImporting(true);
    setBackupError(null);
    try {
      const ok = await restoreOrbitBackup(backupFile, (next: AppData) => replaceAll(next));
      setBackupImporting(false);
      setBackupPreview(null);
      setBackupFile(null);
      if (ok) {
        toast.success(t('settings.backupSuccess'));
        refreshBackup();
      } else {
        toast.error(t('settings.backupFailed'));
      }
    } catch (err) {
      setBackupImporting(false);
      setBackupError(err instanceof Error ? err.message : t('settings.backupFailed'));
      toast.error(`${t('settings.backupFailed')}: ${(err as Error).message}`);
    }
  };

  const loadSample = async () => {
    const r = await confirm({ title: t('overview.loadSample'), body: t('settings.sampleDescriptionExtended'), confirmLabel: t('goals.setFirstGoal') });
    if (!r.ok) return;
    await replaceAll(buildSampleData(data));
    toast.success(t('settings.sampleAdded'));
    refreshBackup();
  };

  const toggleNotifications = async (on: boolean) => {
    if (!on) return set({ desktopNotifications: false });
    const next = await requestNotificationPermission();
    setPermStatus(next);
    if (next.state === 'granted') {
      set({ desktopNotifications: true });
      toast.success(t('focus.desktopNotificationsEnabled'));
    } else {
      set({ desktopNotifications: false });
      toast.error(t(getNotificationErrorKey(next)));
    }
  };

  const onTestNotification = async () => {
    setTestNotifBusy(true);
    try {
      const sent = await sendDesktopNotification({
        title: t('settings.testNotificationTitle'),
        body: t('settings.testNotificationBody'),
        tag: 'orbit-test',
      });
      if (sent) toast.success(t('settings.testNotificationSent'));
      else toast.error(t('settings.testNotificationFailed'));
    } finally {
      setTestNotifBusy(false);
    }
  };

  const notificationsDescription =
    permStatus.runtime === 'desktop'
      ? permStatus.state === 'granted'
        ? t('settings.desktopNotificationsDescDesktop')
        : permStatus.state === 'denied' || permStatus.state === 'unsupported'
          ? t(getNotificationErrorKey(permStatus))
          : t('settings.desktopNotificationsDescDesktop')
      : permStatus.state === 'unsupported'
        ? t('settings.desktopNotificationsUnsupported')
        : permStatus.state === 'denied'
          ? t('settings.desktopNotificationsDenied')
          : t('settings.desktopNotificationsDesc');

  const counts = {
    Tasks: data.tasks.length,
    Projects: data.projects.length,
    Notes: data.notes.length,
    Goals: data.goals.length,
    FocusSessions: data.focusSessions.length,
    Memories: data.memories.length,
  };

  return (
    <div className="page page--settings">
      <PageHeader code={`08 · ${t('pages.settings.title')}`} title={t('pages.settings.title')} subtitle={t('settings.subtitle')} />
      <div className="settings-grid">
        <Panel label={t('settings.appearance')} title={t('settings.display')} className="settings-panel">
          <div className="setting-row">
            <span className="setting-row__text">
              <span className="setting-row__label">{t('settings.themeLabel')}</span>
              <span className="setting-row__desc">{t('settings.themeDesc')}</span>
            </span>
            <Segmented<S['theme']>
              label={t('settings.themeLabel')}
              value={s.theme}
              onChange={(v) => set({ theme: v })}
              options={[
                { value: 'dark', label: <><Moon size={14} aria-hidden /> {t('settings.themeDark')}</> },
                { value: 'light', label: <><Sun size={14} aria-hidden /> {t('settings.themeLight')}</> },
              ]}
            />
          </div>
          <div className="setting-row setting-row--stack">
            <span className="setting-row__text">
              <span className="setting-row__label" id="accent-label">
                {t('settings.accentColorLabel')}
              </span>
              <span className="setting-row__desc">{t('settings.accentColorDesc')}</span>
            </span>
            <div className="swatches" role="radiogroup" aria-labelledby="accent-label">
              {ACCENTS.map((a) => {
                const meta = getAccentMeta(t)[a];
                return (
                  <button key={a} role="radio" aria-checked={s.accent === a} className={cx('swatch', s.accent === a && 'is-active')} onClick={() => set({ accent: a })} title={meta.label} style={{ ['--sw' as string]: meta.color }}>
                    <span className="swatch__dot" aria-hidden>
                      {s.accent === a && <Check size={13} strokeWidth={3} />}
                    </span>
                    <span className="swatch__label">{meta.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="setting-row">
            <span className="setting-row__text">
              <span className="setting-row__label">{t('settings.motionLabel')}</span>
              <span className="setting-row__desc">{t('settings.motionDesc')}</span>
            </span>
            <Segmented<S['motion']>
              label={t('settings.motionPreferenceLabel')}
              value={s.motion}
              onChange={(v) => set({ motion: v })}
              options={[
                { value: 'system', label: t('settings.motionSystem') },
                { value: 'reduce', label: t('settings.motionReduce') },
                { value: 'full', label: t('settings.motionFull') },
              ]}
            />
          </div>
          <div className="setting-row">
            <span className="setting-row__text">
              <span className="setting-row__label">{t('settings.glassModeLabel')}</span>
              <span className="setting-row__desc">{t('settings.glassModeDesc')}</span>
            </span>
            <Segmented<S['glassMode']>
              label={t('settings.glassModeLabel')}
              value={resolveEffectiveGlassMode(s.glassMode)}
              onChange={(v) => set({ glassMode: v })}
              options={getAvailableGlassModes().map((mode) => ({
                value: mode,
                label:
                  mode === 'off'
                    ? t('settings.glassOff')
                    : mode === 'balanced'
                      ? t('settings.glassBalanced')
                      : mode === 'immersive'
                        ? t('settings.glassImmersive')
                        : t('settings.glassPremium'),
              }))}
            />
          </div>
          <div
            className={cx('glass-mode-showcase', s.glassMode === 'glass' && 'is-active')}
            data-testid="glass-mode-preview"
          >
            <div className="glass-mode-showcase__swatch" aria-hidden>
              <span className="glass-mode-showcase__glow" />
              <span className="glass-mode-showcase__bar" />
              <span className="glass-mode-showcase__card">
                <span className="glass-mode-showcase__dot" />
                <span className="glass-mode-showcase__line" />
                <span className="glass-mode-showcase__pill" />
              </span>
            </div>
            <div className="glass-mode-showcase__body">
              <div className="glass-mode-showcase__head">
                <span className="glass-mode-showcase__title">{t('settings.glassPremium')}</span>
                <span className="glass-mode-showcase__badge">{t('settings.glassPremiumBadge')}</span>
              </div>
              <p className="glass-mode-showcase__desc">{t('settings.glassPremiumDesc')}</p>
            </div>
            <button
              type="button"
              className={cx('btn', 'btn--sm', s.glassMode === 'glass' ? 'btn--primary' : 'btn--ghost')}
              onClick={() => set({ glassMode: 'glass' })}
              aria-pressed={s.glassMode === 'glass'}
            >
              {s.glassMode === 'glass' ? t('settings.glassPremiumActive') : t('settings.glassPremiumActivate')}
            </button>
          </div>
          <button className="link-btn" onClick={() => set({ theme: DEFAULT_SETTINGS.theme, accent: DEFAULT_SETTINGS.accent, motion: DEFAULT_SETTINGS.motion, glassMode: DEFAULT_SETTINGS.glassMode })}>
            {t('settings.restoreDefaultAppearance')}
          </button>
        </Panel>

        <div className="settings-col-stack">
          <Panel label={t('settings.language')} title={t('settings.language')} className="settings-panel">
            <div className="setting-row">
              <span className="setting-row__text">
                <span className="setting-row__label">{t('settings.language')}</span>
                <span className="setting-row__desc">{t('settings.languageDesc')}</span>
              </span>
              <Segmented<LangCode>
                label={t('settings.language')}
                value={s.language}
                onChange={(language) => set({ language })}
                options={[
                  { value: 'en', label: 'English', title: 'English' },
                  { value: 'pt-MZ', label: 'Português', title: 'Português' },
                ]}
              />
            </div>
          </Panel>

          <Panel label={t('settings.notifications')} title={t('settings.notifications')} className="settings-panel">
            <Switch checked={s.sound} onChange={(v) => { set({ sound: v }); if (v) { unlockAudio(); playChime(); } }} label={t('settings.timerCompletionSoundLabel')} description={t('settings.timerCompletionSoundDesc')} icon={<Volume2 size={16} />} />
            <button className="btn btn--ghost btn--sm setting-inline" onClick={() => { unlockAudio(); if (!playChime()) toast.error(t('settings.audioNotAvailable')); }}>
              {t('settings.testSound')}
            </button>
            <Switch
              checked={s.desktopNotifications && permStatus.state === 'granted'}
              onChange={toggleNotifications}
              label={t('settings.desktopNotificationsLabel')}
              description={notificationsDescription}
              icon={<Bell size={16} />}
              disabled={permStatus.state === 'unsupported'}
            />
            {s.desktopNotifications && permStatus.state === 'granted' && (
              <button
                type="button"
                className="btn btn--ghost btn--sm setting-inline"
                onClick={onTestNotification}
                disabled={testNotifBusy}
                data-testid="test-notification-btn"
              >
                {t('settings.testNotification')}
              </button>
            )}
            <Switch checked={s.autoStartBreaks} onChange={(v) => set({ autoStartBreaks: v })} label={t('settings.autoStartBreaksLabel')} description={t('settings.autoStartBreaksDesc')} />
          </Panel>
        </div>

        <Panel label={t('settings.wallpaper.eyebrow')} title={t('settings.wallpaper.title')} className="settings-panel settings-panel--wide">
          <div className="wallpaper-settings" data-testid="wallpaper-settings-panel">
            <div className="wallpaper-preview">
              {wallpaper.url ? (
                <img
                  className="wallpaper-preview__img"
                  src={wallpaper.url}
                  alt={t('settings.wallpaper.previewAlt')}
                  style={{ objectPosition: `${wallpaper.meta?.positionX ?? 50}% ${wallpaper.meta?.positionY ?? 50}%` }}
                  data-testid="wallpaper-preview-img"
                />
              ) : (
                <div className="wallpaper-preview__default" data-testid="wallpaper-preview-default">
                  <ImageIcon size={24} aria-hidden />
                  <span>{t('settings.wallpaper.defaultName')}</span>
                </div>
              )}
            </div>

            <div className="wallpaper-info">
              <p className="wallpaper-desc">{t('settings.wallpaper.desc')}</p>
              <div className="wallpaper-meta">
                <span>{t('settings.wallpaper.currentFile')}</span>
                <strong data-testid="wallpaper-current-name">
                  {wallpaper.meta ? wallpaper.meta.filename : t('settings.wallpaper.defaultName')}
                </strong>
                {wallpaper.meta && (
                  <span className="muted mono">
                    {wallpaper.meta.width} × {wallpaper.meta.height} · {formatWallpaperSize(wallpaper.meta.size)}
                  </span>
                )}
              </div>

              <div className="wallpaper-actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={onChooseWallpaper}
                  disabled={wallpaper.busy}
                  data-testid="wallpaper-choose-btn"
                >
                  <ImageIcon size={15} aria-hidden />
                  {t('settings.wallpaper.choose')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={onResetWallpaper}
                  disabled={wallpaper.busy || !wallpaper.url}
                  data-testid="wallpaper-reset-btn"
                >
                  <RefreshCw size={15} aria-hidden />
                  {t('settings.wallpaper.reset')}
                </button>
                <input
                  ref={wallpaperFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
                  className="sr-only"
                  onChange={onWallpaperFileChange}
                  data-testid="wallpaper-file-input"
                  tabIndex={-1}
                  aria-hidden
                />
              </div>

              {wallpaper.error && (
                <div className="import-errors" role="alert" data-testid="wallpaper-error">
                  <FileWarning size={15} aria-hidden />
                  <span>{wallpaperErrorText(wallpaper.error)}</span>
                  <button type="button" className="link-btn" onClick={wallpaper.clearError}>
                    {t('settings.dismiss')}
                  </button>
                </div>
              )}

              {wallpaper.url && wallpaper.meta && (
                <div className="wallpaper-framing" data-testid="wallpaper-framing">
                  <span className="setting-row__label">{t('settings.wallpaper.framingLabel')}</span>
                  <div className="wallpaper-presets">
                    {[
                      { label: t('settings.wallpaper.posCenter'), x: 50, y: 50 },
                      { label: t('settings.wallpaper.posTop'), x: 50, y: 0 },
                      { label: t('settings.wallpaper.posBottom'), x: 50, y: 100 },
                      { label: t('settings.wallpaper.posLeft'), x: 0, y: 50 },
                      { label: t('settings.wallpaper.posRight'), x: 100, y: 50 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={cx(
                          'btn btn--ghost btn--sm',
                          wallpaper.meta?.positionX === preset.x && wallpaper.meta?.positionY === preset.y && 'is-active',
                        )}
                        onClick={() => void wallpaper.updatePosition(preset.x, preset.y)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="wallpaper-sliders">
                    <label className="wallpaper-slider">
                      <span className="wallpaper-slider__head">
                        <span>{t('settings.wallpaper.posX')}</span>
                        <span className="mono">{wallpaper.meta.positionX}%</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={wallpaper.meta.positionX}
                        onChange={(e) => void wallpaper.updatePosition(Number(e.target.value), wallpaper.meta!.positionY)}
                        data-testid="wallpaper-pos-x"
                      />
                    </label>
                    <label className="wallpaper-slider">
                      <span className="wallpaper-slider__head">
                        <span>{t('settings.wallpaper.posY')}</span>
                        <span className="mono">{wallpaper.meta.positionY}%</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={wallpaper.meta.positionY}
                        onChange={(e) => void wallpaper.updatePosition(wallpaper.meta!.positionX, Number(e.target.value))}
                        data-testid="wallpaper-pos-y"
                      />
                    </label>
                  </div>
                </div>
              )}

              <p className="wallpaper-note">
                {wallpaper.isDesktop ? t('settings.wallpaper.immersiveHint') : t('settings.wallpaper.browserNotice')}
              </p>
            </div>
          </div>
        </Panel>

        <Panel label={t('settings.profile.title')} title={t('settings.profile.title')} className="settings-panel settings-panel--wide">
          <p className="profile-desc">{t('settings.profile.desc')}</p>
          <div className="profile-grid" role="radiogroup" aria-label={t('settings.profile.title')}>
            {PROFILES.map((p) => {
              const selected = s.profile === p.value;
              return (
                <button
                  key={p.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={selected ? `${p.label} — ${t('settings.profile.current')}` : p.label}
                  className={cx('profile-card', selected && 'is-active')}
                  onClick={() => set({ profile: p.value })}
                >
                  <div className="profile-card__name">{p.label}</div>
                  <div className="profile-card__desc">{p.desc}</div>
                  {selected && (
                    <span className="profile-card__check" aria-hidden>
                      <Check size={14} strokeWidth={3} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </Panel>

        <MemorySettingsPanel />

        <Panel label={t('settings.storagePanel')} title={t('settings.storagePanel')} className="settings-panel settings-panel--wide">
          <div className="storage-note">
            <HardDrive size={18} aria-hidden />
            <p>
              {t('settings.storageIntro', { backend: storageBackend() === 'indexeddb' ? t('settings.indexeddb') : t('settings.localStorage') })} {t('settings.noAccountServer')}
            </p>
          </div>
          <dl className="counts">
            {Object.entries(counts).map(([k, v]) => (
              <div key={k}>
                <dt>{t(`settings.counts${k}`)}</dt>
                <dd className="mono">{v}</dd>
              </div>
            ))}
            {estimate && (
              <div>
                <dt>{t('settings.storageUsed')}</dt>
                <dd className="mono">{estimate}</dd>
              </div>
            )}
          </dl>
          <div className="data-actions">
            <div className="data-action">
              <Download size={18} aria-hidden />
              <div>
                <h3>{t('settings.exportTitle')}</h3>
                <p>{t('settings.exportDesc')}</p>
              </div>
              <button className="btn btn--ghost" onClick={() => { downloadExport(data); toast.success(t('settings.exportJSON')); }} data-testid="export-btn">
                {t('settings.exportJSON')}
              </button>
            </div>
            <div className="data-action">
              <Upload size={18} aria-hidden />
              <div>
                <h3>{t('settings.importTitle')}</h3>
                <p>{t('settings.importDesc')}</p>
              </div>
              <button className="btn btn--ghost" onClick={() => fileRef.current?.click()}>
                {t('settings.chooseFile')}
              </button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={onFile} data-testid="import-input" tabIndex={-1} aria-hidden />
            </div>
            <div className="data-action">
              <Download size={18} aria-hidden />
              <div>
                <h3>{t('settings.backupExport')}</h3>
                <p>{t('settings.backupExportDesc')}</p>
              </div>
              <button className="btn btn--ghost" onClick={doExportBackup} data-testid="export-backup-btn">
                {t('settings.backupExport')}
              </button>
            </div>
            <div className="data-action">
              <Upload size={18} aria-hidden />
              <div>
                <h3>{t('settings.backupImport')}</h3>
                <p>{t('settings.backupImportDesc')}</p>
              </div>
              <button className="btn btn--ghost" onClick={() => backupFileRef.current?.click()} disabled={backupImporting || !!backupPreview} data-testid="import-backup-btn">
                {backupPreview ? t('settings.backupPreview') : t('settings.backupChooseFile')}
              </button>
              <input ref={backupFileRef} type="file" accept=".orbitbackup" className="sr-only" onChange={onBackupFile} tabIndex={-1} aria-hidden />
              {backupImporting && (
                <span className="muted" style={{ fontSize: '12px', marginTop: '6px', display: 'block' }}>
                  <Loader2 size={14} aria-hidden /> {t('settings.backupConfirm')}
                </span>
              )}
              {backupError && (
                <div className="import-errors" role="alert" style={{ marginTop: '8px' }}>
                  <FileWarning size={14} aria-hidden />
                  <span style={{ fontSize: '12px' }}>{backupError}</span>
                </div>
              )}
              {backupPreview && !backupImporting && (
                <div style={{ marginTop: '10px', padding: '10px', background: 'var(--panel-bg)', border: '1px solid var(--border)', borderRadius: '6px' }}>
                  <dl className="counts" style={{ margin: 0, fontSize: '13px' }}>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupCreatedAt')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.createdAt}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupTasks')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.tasks}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupProjects')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.projects}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupNotes')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.notes}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupGoals')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.goals}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupSessions')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.sessions}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupMemories')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.memories}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupModels')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.models}</dd></div>
                    <div><dt style={{ fontSize: '12px' }}>{t('settings.backupTotalSize')}</dt><dd className="mono" style={{ fontSize: '12px' }}>{backupPreview.totalSize} bytes</dd></div>
                  </dl>
                  <button className="btn btn--danger" onClick={doRestoreBackup} style={{ marginTop: '10px', width: '100%' }} data-testid="restore-backup-btn">
                    {t('settings.backupRestore')}
                  </button>
                </div>
              )}
            </div>
            <div className="data-action">
              <History size={18} aria-hidden />
              <div>
                <h3>{t('settings.restoreBackupTitle')}</h3>
                <p>
                  {backup
                    ? t('settings.backupInfo', {
                        date: formatDateTime(backup.savedAt),
                        tasks: backup.counts.tasks,
                        projects: backup.counts.projects,
                        notes: backup.counts.notes,
                        goals: backup.counts.goals,
                        sessions: backup.counts.sessions,
                      })
                    : t('settings.backupCreated')}
                </p>
              </div>
              <button className="btn btn--ghost" onClick={doRestore} disabled={!backup}>
                {t('settings.restoreButton')}
              </button>
            </div>
            <div className="data-action">
              <Sparkles size={18} aria-hidden />
              <div>
                <h3>{t('settings.sampleWorkspaceTitle')}</h3>
                <p>{t('settings.sampleWorkspaceDesc')}</p>
              </div>
              <button className="btn btn--ghost" onClick={loadSample}>
                {t('settings.addSamples')}
              </button>
            </div>
          </div>
          {importErrors && (
            <div className="import-errors" role="alert">
              <FileWarning size={18} aria-hidden />
              <div>
                <strong>{t('settings.importErrorTitle')}</strong>
                <ul>
                  {importErrors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </div>
              <button className="link-btn" onClick={() => setImportErrors(null)}>
                {t('settings.dismiss')}
              </button>
            </div>
          )}
          <div className="danger-zone">
            <div>
              <h3>
                <AlertTriangle size={16} aria-hidden /> {t('settings.resetApplicationData')}
              </h3>
              <p>{t('settings.resetApplicationDataDesc')}</p>
            </div>
            <button className="btn btn--danger" onClick={doReset} data-testid="reset-btn">
              <Trash2 size={15} /> {t('settings.resetData')}
            </button>
          </div>
        </Panel>

        <Panel label={t('settings.controls')} title={t('settings.controls')} className="settings-panel">
          <ul className="shortcuts">
            <li>
              <span>{t('settings.shortcutCommandPalette')}</span>
              <span>
                <Kbd>{modKey}</Kbd>
                <Kbd>K</Kbd>
              </span>
            </li>
            <li>
              <span>{t('settings.shortcutCreateTask')}</span>
              <Kbd>C</Kbd>
            </li>
            <li>
              <span>{t('settings.shortcutOpenSearch')}</span>
              <Kbd>/</Kbd>
            </li>
            <li>
              <span>{t('settings.shortcutGoToSection')}</span>
              <span>
                <Kbd>G</Kbd> {t('common.then')} <Kbd>O</Kbd> <Kbd>T</Kbd> <Kbd>P</Kbd> <Kbd>N</Kbd> <Kbd>G</Kbd> <Kbd>F</Kbd> <Kbd>I</Kbd> <Kbd>S</Kbd>
              </span>
            </li>
            <li>
              <span>{t('settings.startPauseTimer')}</span>
              <Kbd>{t('settings.keySpace')}</Kbd>
            </li>
            <li>
              <span>{t('settings.shortcutCloseDialog')}</span>
              <Kbd>Esc</Kbd>
            </li>
          </ul>
          <p className="footnote">
            <Keyboard size={13} aria-hidden /> {t('settings.controlsReachableDesc')}
          </p>
        </Panel>

        <div className="settings-col-stack" data-testid="settings-about-desktop-stack">
          <Panel label={t('settings.aboutTitle')} title={t('settings.aboutTitle')} className="settings-panel">
            <p className="muted">{t('settings.aboutText')}</p>
            <p className="footnote">
              <Database size={13} aria-hidden /> {t('settings.storageEngineLabel')} {storageBackend()}
            </p>
          </Panel>

          <Panel label={t('settings.windowsLabel')} title={t('settings.windowsTitle')} className="settings-panel">
            <div data-testid="autostart-switch">
              <Switch
                checked={desktopRuntime && autostartEnabled}
                onChange={toggleAutostart}
                label={t('settings.autostartLabel')}
                description={desktopRuntime ? t('settings.autostartDesc') : t('settings.autostartDesktopOnly')}
                icon={<Monitor size={16} aria-hidden />}
                disabled={!desktopRuntime || autostartBusy}
              />
            </div>
          </Panel>
        </div>

        <Panel label={t('settings.graphics3d.title')} title={t('settings.graphics3d.title')} className="settings-panel settings-panel--wide">
          <p className="profile-desc">{t('settings.graphics3d.desc')}</p>
          <Switch
            checked={s.graphics3dEnabled ?? true}
            onChange={(v) => set({ graphics3dEnabled: v })}
            label={t('settings.graphics3d.enabled.label')}
            description={t('settings.graphics3d.enabled.desc')}
            icon={<Package size={16} aria-hidden />}
            disabled={false}
          />
          <Switch
            checked={s.graphics3dAutoRotate ?? true}
            onChange={(v) => set({ graphics3dAutoRotate: v })}
            label={t('settings.graphics3d.autoRotate.label')}
            description={t('settings.graphics3d.autoRotate.desc')}
            icon={<RotateCw size={16} aria-hidden />}
            disabled={!(s.graphics3dEnabled ?? true)}
          />
          <div className="setting-row setting-row--stack">
            <span className="setting-row__text">
              <span className="setting-row__label">{t('settings.graphics3d.quality.label')}</span>
              <span className="setting-row__desc">{t('settings.graphics3d.quality.desc')}</span>
            </span>
            <Segmented<'auto' | 'economy' | 'balanced'>
              label={t('settings.graphics3d.quality.label')}
              value={s.graphics3dQuality ?? 'auto'}
              onChange={(v) => set({ graphics3dQuality: v })}
              options={[
                { value: 'auto', label: t('settings.graphics3d.quality.auto') },
                { value: 'economy', label: t('settings.graphics3d.quality.economy') },
                { value: 'balanced', label: t('settings.graphics3d.quality.balanced') },
              ]}
            />
          </div>
          <Switch
            checked={s.graphics3dSuspendOffscreen ?? true}
            onChange={(v) => set({ graphics3dSuspendOffscreen: v })}
            label={t('settings.graphics3d.suspendOffscreen.label')}
            description={t('settings.graphics3d.suspendOffscreen.desc')}
            icon={<EyeOff size={16} aria-hidden />}
            disabled={!(s.graphics3dEnabled ?? true)}
          />
          <Switch
            checked={s.graphics3dAdaptiveLimits ?? true}
            onChange={(v) => set({ graphics3dAdaptiveLimits: v })}
            label={t('settings.graphics3d.adaptiveLimits.label')}
            description={t('settings.graphics3d.adaptiveLimits.desc')}
            icon={<Gauge size={16} aria-hidden />}
            disabled={!(s.graphics3dEnabled ?? true)}
          />
          <button className="link-btn" onClick={() => set({
            graphics3dEnabled: DEFAULT_SETTINGS.graphics3dEnabled,
            graphics3dAutoRotate: DEFAULT_SETTINGS.graphics3dAutoRotate,
            graphics3dQuality: DEFAULT_SETTINGS.graphics3dQuality,
            graphics3dSuspendOffscreen: DEFAULT_SETTINGS.graphics3dSuspendOffscreen,
            graphics3dAdaptiveLimits: DEFAULT_SETTINGS.graphics3dAdaptiveLimits,
          })}>
            <RefreshCw size={14} aria-hidden /> {t('settings.graphics3d.restoreDefaults')}
          </button>

          {/* Model brightness per project */}
          <div className="setting-row setting-row--stack">
            <span className="setting-row__text">
              <span className="setting-row__label">{t('settings.graphics3d.modelBrightness.label')}</span>
              <span className="setting-row__desc">{t('settings.graphics3d.modelBrightness.desc')}</span>
            </span>
            {projectsWithModels.length === 0 ? (
              <span className="muted">{t('settings.graphics3d.modelBrightness.noProjects')}</span>
            ) : (
              <div className="brightness-control">
                <select
                  className="input"
                  value={brightnessProjectId ?? ''}
                  onChange={(e) => {
                    setBrightnessProjectId(e.target.value);
                    setBrightnessValue(null);
                  }}
                  aria-label={t('settings.graphics3d.modelBrightness.projectSelector')}
                >
                  <option value="">{t('settings.graphics3d.modelBrightness.projectSelector')}</option>
                  {projectsWithModels.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                {selectedProject && (
                  <div className="brightness-slider">
                    <div className="brightness-slider__row">
                      <span className="brightness-slider__label">{selectedProject.name}</span>
                      <span className="brightness-slider__value mono">{currentBrightness}%</span>
                    </div>
                    <input
                      type="range"
                      min="50"
                      max="200"
                      step="5"
                      value={currentBrightness}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        setBrightnessValue(v);
                        actions.setModelBrightness(selectedProject.id, v);
                      }}
                      onBlur={() => setBrightnessValue(null)}
                      className="brightness-slider__input"
                    />
                    <button
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        actions.setModelBrightness(selectedProject.id, 100);
                        setBrightnessValue(null);
                      }}
                    >
                      {t('settings.graphics3d.modelBrightness.reset')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </Panel>
      </div>

      <Modal
        open={!!pendingImport}
        onClose={() => setPendingImport(null)}
        title={t('settings.importModal.title')}
        eyebrow={t('settings.importModal.eyebrow')}
        footer={
          <>
            <button className="btn btn--ghost mr-auto" onClick={() => setPendingImport(null)}>
              {t('settings.importModal.cancel')}
            </button>
            <button className="btn btn--ghost" onClick={() => doImport('replace')} data-testid="import-replace">
              {t('settings.importModal.replace')}
            </button>
            <button className="btn btn--primary" onClick={() => doImport('merge')} data-testid="import-merge">
              {t('settings.importModal.merge')}
            </button>
          </>
        }
      >
        {pendingImport && (
          <div className="import-summary">
            <p>
              <strong>{pendingImport.name}</strong> {t('settings.importModal.isValidExport', { name: pendingImport.name })}
              {pendingImport.file.exportedAt && !Number.isNaN(Date.parse(pendingImport.file.exportedAt)) ? ` ${t('settings.importModal.from')} ${formatDateTime(Date.parse(pendingImport.file.exportedAt))}` : ''}.
            </p>
            <dl className="counts">
              {Object.entries({
                Tasks: pendingImport.file.data.tasks.length,
                Projects: pendingImport.file.data.projects.length,
                Notes: pendingImport.file.data.notes.length,
                Goals: pendingImport.file.data.goals.length,
                FocusSessions: pendingImport.file.data.focusSessions.length,
                Memories: pendingImport.file.data.memories.length,
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{t(`settings.counts${k}`)}</dt>
                  <dd className="mono">{v}</dd>
                </div>
              ))}
            </dl>
            <ul className="import-options">
              <li>
                <strong>{t('settings.importModal.merge')}</strong> {t('settings.importSummary.merge')}
              </li>
              <li>
                <strong>{t('settings.importModal.replace')}</strong> {t('settings.importSummary.replace')}
              </li>
            </ul>
          </div>
        )}
      </Modal>
    </div>
  );
}
