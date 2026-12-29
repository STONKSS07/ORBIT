// ─────────────────────────────────────────────────────────────
// ORBIT Shell — Sidebar, TopBar, MobileNav, MobileFab
// ─────────────────────────────────────────────────────────────

import React, { useEffect, useState, lazy, Suspense, type ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight, CircleAlert, Loader2, Lock, MoreHorizontal, Moon, Plus, Search, Sun, X } from 'lucide-react';
import { getVisibleNav, navFor } from './nav';
import { Wordmark } from './OrbitMark';
import { Kbd } from './ui';
import { modKey } from '../lib/platform';
import { useStore, useSaveState } from '../data/store';
import { useFocus } from '../focus/FocusProvider';
import { useUI } from './UIContext';
import type { Section } from '../lib/router';
import { cx } from '../lib/id';
import { formatClock } from '../lib/date';
import { isDone } from '../data/selectors';
import { useLang } from '../lib/i18n';

// ProactiveBell é carregado sob demanda (React.lazy) para que o código
// proativo não faça parte do bundle inicial do perfil Essential.
const ProactiveBell = lazy(() =>
  import('./ProactiveNotifications').then((mod) => ({
    default: mod.ProactiveBell,
  }))
);

// ErrorBoundary isolado: uma falha no carregamento do chunk proativo
// não derruba a aplicação principal.
class ProactiveBellErrorBoundary extends React.Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(_error: Error) {
    return { error: _error };
  }

  componentDidCatch(error: Error) {
    console.error('[Proactive] Erro ao carregar campainha:', error);
  }

  render() {
    if (this.state.error) return null;
    return (
      <Suspense fallback={null}>
        {this.props.children}
      </Suspense>
    );
  }
}

function useCounts() {
  const { data } = useStore();
  return {
    tasks: data.tasks.filter((t) => !isDone(t)).length,
    projects: data.projects.filter((p) => !p.archived && p.status !== 'completed').length,
    notes: data.notes.length,
    goals: data.goals.filter((g) => g.current < g.target).length,
  } as Partial<Record<Section, number>>;
}

function FocusChip({ compact }: { compact?: boolean }) {
  const { state, remainingMs } = useFocus();
  const { t } = useLang();
  if (state.status === 'idle') return null;
  const modeKey = state.status === 'paused' ? 'shell.focus.paused' : `labels.focusMode.${state.mode}`;
  return (
    <a href="#/focus" className={cx('focus-chip', state.status === 'paused' && 'is-paused', `focus-chip--${state.mode}`)} aria-label={`${t(modeKey)} timer ${formatClock(remainingMs)}${state.status === 'paused' ? ', paused' : ''}`}>
      <span className="focus-chip__dot" aria-hidden />
      <span className="mono">{formatClock(remainingMs)}</span>
      {!compact && <span className="focus-chip__label">{t(modeKey)}</span>}
    </a>
  );
}

function SaveIndicator() {
  const saveState = useSaveState();
  const { loadError } = useStore();
  const { t } = useLang();
  if (loadError || saveState === 'error')
    return (
      <span className="save save--error" title={t('errors.importFailed')}>
        <CircleAlert size={14} aria-hidden /> <span className="save__text">{t('app.saveFailed')}</span>
      </span>
    );
  return (
    <span className="save" title={t('shell.save.title')} aria-live="polite">
      {saveState === 'saving' ? <Loader2 size={14} className="spin" aria-hidden /> : <Lock size={14} aria-hidden />}
      <span className="save__text">{saveState === 'saving' ? t('app.saving') : t('app.savedLocally')}</span>
    </span>
  );
}

export function Sidebar({ section }: { section: Section }) {
  const { data, actions } = useStore();
  const { t } = useLang();
  const counts = useCounts();
  const collapsed = data.settings.sidebarCollapsed;
  return (
    <aside className={cx('sidebar', collapsed && 'is-collapsed')} aria-label={t('shell.sidebar') || 'Primary'}>
      <div className="sidebar__brand">
        <a href="#/overview" className="sidebar__logo" aria-label={t('app.title')}>
          <Wordmark collapsed={collapsed} subtitle={t('app.wordmarkSubtitle')} />
        </a>
      </div>
      <nav className="sidebar__nav">
        <ul>
          {getVisibleNav(data.settings.profile).map((n) => {
            const active = n.section === section;
            const count = counts[n.section];
            return (
              <li key={n.section}>
                <a href={`#/${n.section}`} className={cx('navlink', active && 'is-active')} aria-current={active ? 'page' : undefined} title={collapsed ? t(n.labelKey) : undefined}>
                  <n.icon size={18} strokeWidth={1.75} aria-hidden />
                  <span className="navlink__label">{t(n.labelKey)}</span>
                  {!!count && <span className="navlink__count mono">{count}</span>}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="sidebar__foot">
        <FocusChip compact={collapsed} />
        <div className="sidebar__local" title={t('shell.localOnlyTitle')}>
          <Lock size={14} aria-hidden />
          {!collapsed && <span>{t('shell.localOnly')} · {t('shell.notSynced')}</span>}
        </div>
        <button
          className="icon-btn sidebar__collapse"
          onClick={() => actions.updateSettings({ sidebarCollapsed: !collapsed })}
          aria-label={collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>
      </div>
    </aside>
  );
}

export function TopBar({ section }: { section: Section }) {
  const { data, actions } = useStore();
  const { t } = useLang();
  const ui = useUI();
  const nav = navFor(section);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  const dark = data.settings.theme === 'dark';

  return (
    <header className="topbar">
      <a href="#/overview" className="topbar__logo" aria-label={t('app.title')}>
        <Wordmark collapsed subtitle={t('app.wordmarkSubtitle')} />
      </a>
      <div className="topbar__crumb mono" aria-hidden>
        <span className="muted">ORBIT</span>
        <span className="topbar__sep">/</span>
        <span>{t(nav.labelKey).toUpperCase()}</span>
      </div>
      <div className="topbar__search-wrap">
        <button className="search-trigger" onClick={() => ui.setPaletteOpen(true)} aria-label={t('shell.search.aria')} aria-keyshortcuts="Control+K Meta+K">
          <Search size={15} aria-hidden />
          <span className="search-trigger__text">{t('shell.search.placeholder')}</span>
          <span className="search-trigger__kbd">
            <Kbd>{modKey}</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
      </div>
      <div className="topbar__right">
        <FocusChip />
        <SaveIndicator />
        {data.settings.profile !== 'essential' && (
          <ProactiveBellErrorBoundary>
            <ProactiveBell />
          </ProactiveBellErrorBoundary>
        )}
        <time className="topbar__clock mono" dateTime={now.toISOString()}>
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </time>
        <button className="icon-btn topbar__theme-btn" onClick={() => actions.updateSettings({ theme: dark ? 'light' : 'dark' })} aria-label={dark ? t('shell.theme.light') : t('shell.theme.dark')}>
          {dark ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
        </button>
        <button className="btn btn--primary topbar__new" onClick={() => ui.openTask()} aria-keyshortcuts="c">
          <Plus size={15} strokeWidth={2.4} aria-hidden />
          <span>{t('shell.newTask')}</span>
        </button>
      </div>
    </header>
  );
}

const MOBILE_PRIMARY: Section[] = ['overview', 'tasks', 'focus', 'notes'];

export function MobileNav({ section }: { section: Section }) {
  const [open, setOpen] = useState(false);
  const { t } = useLang();
  const { data } = useStore();
  const counts = useCounts();
  const more = getVisibleNav(data.settings.profile).filter((n) => !MOBILE_PRIMARY.includes(n.section));
  const moreActive = more.some((n) => n.section === section);
  useEffect(() => setOpen(false), [section]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      {open && <div className="sheet-backdrop" onClick={() => setOpen(false)} aria-hidden />}
      <div className={cx('sheet', open && 'is-open')} id="more-sheet" aria-hidden={!open} {...(!open ? { inert: '' } : {})}>
        <div className="sheet__head">
          <span className="eyebrow">{t('shell.moreSections')}</span>
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label={t('shell.closeMenu')}>
            <X size={18} />
          </button>
        </div>
        <ul className="sheet__list">
          {more.map((n) => (
            <li key={n.section}>
              <a href={`#/${n.section}`} className={cx('sheet__link', n.section === section && 'is-active')} onClick={() => setOpen(false)}>
                <n.icon size={20} strokeWidth={1.75} aria-hidden />
                <span>
                  <strong>{t(n.labelKey)}</strong>
                  <small>{t(n.descriptionKey)}</small>
                </span>
                {!!counts[n.section] && <span className="navlink__count mono">{counts[n.section]}</span>}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <nav className="mobile-nav" aria-label={t('shell.mobileNavAria')}>
        {MOBILE_PRIMARY.map((s) => {
          const n = navFor(s);
          return (
            <a key={s} href={`#/${s}`} className={cx('mobile-nav__item', section === s && 'is-active')} aria-current={section === s ? 'page' : undefined}>
              <n.icon size={20} strokeWidth={1.75} aria-hidden />
              <span>{t(n.labelKey)}</span>
            </a>
          );
        })}
        <button className={cx('mobile-nav__item', (moreActive || open) && 'is-active')} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="more-sheet">
          <MoreHorizontal size={20} aria-hidden />
          <span>{t('shell.more')}</span>
        </button>
      </nav>
    </>
  );
}

export function MobileFab() {
  const { t } = useLang();
  const ui = useUI();
  return (
    <button className="fab" onClick={() => ui.openTask()} aria-label={t('shell.createTask')}>
      <Plus size={22} strokeWidth={2.4} />
    </button>
  );
}
