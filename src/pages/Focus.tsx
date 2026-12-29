import { useEffect, useMemo } from 'react';
import { Bell, BellOff, ChevronDown, Pause, Play, RotateCcw, SkipForward, Timer, Volume2, VolumeX } from 'lucide-react';
import { useFocus } from '../focus/FocusProvider';
import { useStore } from '../data/store';
import { useConfirm } from '../components/Confirm';
import { useToast } from '../components/Toast';
import { EmptyState, Kbd, PageHeader, Panel, Stat } from '../components/ui';
import { FOCUS_MODES, type FocusMode } from '../data/types';
import { formatClock, formatDuration, formatTime, toKey, todayKey } from '../lib/date';
import { cx } from '../lib/id';
import { focusSummary, isDone } from '../data/selectors';
import { CYCLE_LENGTH } from '../focus/engine';
import { playChime, unlockAudio } from '../focus/sound';
import { getNotificationErrorKey, requestNotificationPermission } from '../lib/notifications';
import { plural, useLang } from '../lib/i18n';

const MODE_MIN: Record<FocusMode, number> = { focus: 25, short: 5, long: 15 };

export default function Focus() {
  const focus = useFocus();
  const { data, actions } = useStore();
  const { t } = useLang();
  const confirm = useConfirm();
  const toast = useToast();
  const { state, remainingMs, totalMs } = focus;
  const today = todayKey();
  const summary = useMemo(() => focusSummary(data.focusSessions, today), [data.focusSessions, today]);
  const todays = useMemo(
    () => data.focusSessions.filter((s) => toKey(s.completedAt) === today).sort((a, b) => b.completedAt - a.completedAt),
    [data.focusSessions, today],
  );
  const openTasks = useMemo(() => data.tasks.filter((t) => !isDone(t)), [data.tasks]);
  const linked = state.taskId ? data.tasks.find((t) => t.id === state.taskId) : undefined;

  const progress = 1 - remainingMs / totalMs;
  const size = 300;
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const running = state.status === 'running';

  const toggle = () => (running ? focus.pause() : focus.start());

  const changeMode = async (m: FocusMode) => {
    if (m === state.mode) return;
    if (state.status !== 'idle') {
      const ok = await confirm({ title: t('pages.focus.title'), body: t('focus.unfinishedSessionNotRecorded'), confirmLabel: `Switch to ${t(`labels.focusMode.${m}`)}`, tone: 'danger' });
      if (!ok.ok) return;
    }
    focus.setMode(m);
  };

  // Space toggles the timer while on this page (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (el.closest('input, textarea, select, button, a, [role=dialog], [contenteditable=true]')) return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const toggleNotifications = async () => {
    if (data.settings.desktopNotifications) return actions.updateSettings({ desktopNotifications: false });
    const status = await requestNotificationPermission();
    if (status.state === 'granted') {
      actions.updateSettings({ desktopNotifications: true });
      toast.success(t('focus.desktopNotificationsEnabled'));
    } else {
      toast.error(t(getNotificationErrorKey(status)));
    }
  };

  const cyclePos = state.mode === 'focus' ? state.cycle : state.mode === 'long' ? CYCLE_LENGTH : state.cycle;

  return (
    <div className="page page--focus">
      <PageHeader code={`06 · ${t('pages.focus.title')}`} title={t('pages.focus.title')} subtitle={t('focus.subtitle')} />
      <div className="grid grid--focus">
        <section className={cx('panel focus-dial', `focus-dial--${state.mode}`, running && 'is-running')} aria-label={t('focus.timerAria')}>
          <div className="modes" role="tablist" aria-label={t('focus.sessionType')}>
            {FOCUS_MODES.map((m) => (
              <button key={m} role="tab" aria-selected={state.mode === m} className={cx('modes__tab', state.mode === m && 'is-active')} onClick={() => changeMode(m)}>
                {t(`labels.focusMode.${m}`)}
                <span className="mono">{MODE_MIN[m]}m</span>
              </button>
            ))}
          </div>

          <div className="dial" style={{ ['--dial' as string]: `${size}px` }}>
            <svg viewBox={`0 0 ${size} ${size}`} className="dial__svg" aria-hidden>
              {Array.from({ length: 60 }).map((_, i) => {
                const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
                const r1 = r - 18;
                const r2 = r - (i % 5 === 0 ? 28 : 23);
                return (
                  <line
                    key={i}
                    x1={size / 2 + Math.cos(a) * r1}
                    y1={size / 2 + Math.sin(a) * r1}
                    x2={size / 2 + Math.cos(a) * r2}
                    y2={size / 2 + Math.sin(a) * r2}
                    className={cx('dial__tick', i / 60 < progress && 'is-past')}
                  />
                );
              })}
              <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
              <circle
                className="dial__arc"
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={c * (1 - progress)}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            </svg>
            <div className="dial__center">
              <span className={cx('dial__mode', `dial__mode--${state.mode}`)}>
                <span className="dial__mode-dot" aria-hidden />
                {t(`labels.focusMode.${state.mode}`)}
              </span>
              <span className="dial__time mono" role="timer" aria-live="off" aria-label={t('focus.remainingTime', { time: formatClock(remainingMs) })}>
                {formatClock(remainingMs)}
              </span>
              <span className="dial__status">{state.status === 'running' ? t('focus.inProgress') : state.status === 'paused' ? t('shell.focus.paused') : t('shell.focus.running')}</span>
            </div>
          </div>

          <div className="focus-controls">
            <button className="icon-btn icon-btn--lg" onClick={focus.reset} disabled={state.status === 'idle'} aria-label={t('focus.reset')} title={t('focus.reset')}>
              <RotateCcw size={20} />
            </button>
            <button className={cx('btn btn--xl', running ? 'btn--ghost' : 'btn--primary')} onClick={toggle} data-testid="timer-toggle" aria-keyshortcuts="Space">
              {running ? <Pause size={20} /> : <Play size={20} />}
              {running ? t('focus.pause') : state.status === 'paused' ? t('focus.resume') : t('focus.start')}
            </button>
            <button className="icon-btn icon-btn--lg" onClick={focus.skip} aria-label={t('focus.skip')} title={t('focus.skip')}>
              <SkipForward size={20} />
            </button>
          </div>

          <div className="cycle" aria-label={t('focus.cyclePosition', { pos: Math.min(cyclePos + (state.mode === 'focus' ? 1 : 0), CYCLE_LENGTH), total: CYCLE_LENGTH })}>
            {Array.from({ length: CYCLE_LENGTH }).map((_, i) => (
              <span key={i} className={cx('cycle__dot', i < cyclePos && 'is-done', state.mode === 'focus' && i === cyclePos && 'is-current')} />
            ))}
<span className="cycle__label">
  {state.mode === 'focus' ? t('focus.sessionXofY', { cycle: state.cycle + 1, total: CYCLE_LENGTH }) : state.mode === 'long' ? t('focus.cycleComplete') : t('focus.cyclePosition', { pos: state.cycle, total: CYCLE_LENGTH })}
</span>
          </div>

          <label className="focus-task">
            <span className="field__label">{t('focus.linkTask')}</span>
            <span className="select-chip select-chip--block">
              <select value={state.taskId ?? ''} onChange={(e) => focus.setTask(e.target.value || null)} aria-label={t('focus.linkTask')}>
                <option value="">{t('focus.noTask')}</option>
                {linked && isDone(linked) && <option value={linked.id}>{linked.title} {t('focus.taskDoneSuffix')}</option>}
                {openTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden />
            </span>
          </label>
          <p className="focus-hint">
            <Kbd>{t('settings.keySpace')}</Kbd> {t('focus.spaceHint')}
          </p>
        </section>

        <div className="focus-side">
          <div className="telemetry telemetry--2">
            <Stat label={t('focus.today')} value={<span className="mono">{formatDuration(summary.todayMs)}</span>} hint={plural(summary.todaySessions, { one: t('focus.sessionCountOne', { count: summary.todaySessions }), other: t('focus.sessionCountOther', { count: summary.todaySessions }) })} tone="accent" />
            <Stat label={t('focus.streak')} value={<span className="mono">{summary.streak}d</span>} hint={summary.totalSessions === 0 ? t('focus.sessionsAllTimeZero', { count: summary.totalSessions }) : plural(summary.totalSessions, { zero: t('focus.sessionsAllTimeZero', { count: summary.totalSessions }), one: t('focus.sessionsAllTimeOne', { count: summary.totalSessions }), two: t('focus.sessionsAllTimeTwo', { count: summary.totalSessions }), few: t('focus.sessionsAllTimeFew', { count: summary.totalSessions }), many: t('focus.sessionsAllTimeMany', { count: summary.totalSessions }), other: t('focus.sessionsAllTimeOther', { count: summary.totalSessions }) })} tone="mint" />
          </div>

          <Panel className="focus-options-panel" label={t('focus.optionsLabel')} title={t('focus.optionsTitle')}>
            <div className="toggle-list">
              <button
                className="toggle-row"
                role="switch"
                aria-checked={data.settings.sound}
                onClick={() => {
                  const next = !data.settings.sound;
                  actions.updateSettings({ sound: next });
                  if (next) {
                    unlockAudio();
                    playChime();
                  }
                }}
              >
                {data.settings.sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
                <span>{t('focus.completionSound')}</span>
                <span className="switch" aria-hidden />
              </button>
              <button className="toggle-row" role="switch" aria-checked={data.settings.desktopNotifications} onClick={toggleNotifications}>
                {data.settings.desktopNotifications ? <Bell size={16} /> : <BellOff size={16} />}
                <span>{t('focus.desktopNotifications')}</span>
                <span className="switch" aria-hidden />
              </button>
              <button className="toggle-row" role="switch" aria-checked={data.settings.autoStartBreaks} onClick={() => actions.updateSettings({ autoStartBreaks: !data.settings.autoStartBreaks })}>
                <Timer size={16} />
                <span>{t('focus.autoStartBreaks')}</span>
                <span className="switch" aria-hidden />
              </button>
            </div>
          </Panel>

          <Panel className="focus-log-panel" label={t('focus.sessionLog')} title={t('focus.completedSessionsTitle')}>
            {todays.length === 0 ? (
              <EmptyState compact title={t('focus.noSessions')} body={t('focus.sessionLogBody')} />
            ) : (
              <ol className="session-log">
                {todays.map((s) => {
                  const task = s.taskId ? data.tasks.find((t) => t.id === s.taskId) : undefined;
                  return (
                    <li key={s.id} className={`session-log__item session-log__item--${s.mode}`}>
                      <span className="session-log__dot" aria-hidden />
                      <span className="session-log__label">
                        {t(`labels.focusMode.${s.mode}`)}
                        {task && <small> · {task.title}</small>}
                      </span>
                      <span className="mono session-log__time">
                        {formatTime(s.startedAt)}–{formatTime(s.completedAt)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
