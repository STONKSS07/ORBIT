import { Component, useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { StoreProvider, useStore } from './data/store';
import { ToastProvider } from './components/Toast';
import { ConfirmProvider } from './components/Confirm';
import { FocusProvider } from './focus/FocusProvider';
import { UIProvider, useUI } from './components/UIContext';
import { MobileFab, MobileNav, Sidebar, TopBar } from './components/Shell';
import { DesktopTitlebar } from './components/DesktopTitlebar';
import { isTauriDesktop, resolveEffectiveGlassMode, syncNativeWindowTheme } from './lib/desktop';
import { CommandPalette } from './components/CommandPalette';
import { OrbitMark } from './components/OrbitMark';
import { getVisibleNav } from './components/nav';
import { hasProfileCapability } from './intelligence/capabilities';
import { navigate, useRoute, type Section } from './lib/router';
import { useReducedMotion } from './lib/motion';
import { cx } from './lib/id';
import { LangProvider, applyDirection, useLang } from './lib/i18n';
import Overview from './pages/Overview';
import Tasks from './pages/Tasks';
import Projects from './pages/Projects';
import Notes from './pages/Notes';
import Goals from './pages/Goals';
import Focus from './pages/Focus';
import Insights from './pages/Insights';
import Intelligence from './pages/Intelligence';
import { ProactiveProvider } from './components/ProactiveProvider';
import { WallpaperProvider } from './components/WallpaperProvider';
import Settings from './pages/Settings';

class PageBoundary extends Component<{ children: ReactNode; section: Section; t: (key: string) => string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { section: Section }) {
    if (prev.section !== this.props.section && this.state.error) this.setState({ error: null });
  }
  componentDidCatch(e: Error) {
    console.error(e);
  }
  render() {
    if (this.state.error)
      return (
        <div className="page">
          <div className="panel crash" role="alert">
            <AlertTriangle size={22} />
            <h2>{this.props.t('app.crash.title')}</h2>
            <p className="muted">{this.props.t('app.crash.body')}</p>
            <code className="crash__msg">{this.state.error.message}</code>
            <button className="btn btn--primary" onClick={() => location.reload()}>
              {this.props.t('app.crash.reload')}
            </button>
          </div>
        </div>
      );
    return this.props.children;
  }
}

function isTyping(el: EventTarget | null) {
  const t = el as HTMLElement | null;
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

/** Global keyboard shortcuts: Ctrl/Cmd+K, "/", "c", and "g" + letter navigation. */
function useShortcuts() {
  const ui = useUI();
  const { data } = useStore();
  const gPending = useRef<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ui.setPaletteOpen((o) => !o);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (isTyping(e.target) || document.querySelector('.modal, .palette')) return;
      const k = e.key.toLowerCase();
      if (gPending.current) {
        window.clearTimeout(gPending.current);
        gPending.current = null;
        const item = getVisibleNav(data.settings.profile).find((n) => n.key === k);
        if (item) {
          e.preventDefault();
          navigate(item.section);
        }
        return;
      }
      if (k === 'g') {
        gPending.current = window.setTimeout(() => (gPending.current = null), 1200);
      } else if (k === 'c') {
        e.preventDefault();
        ui.openTask();
      } else if (k === '/') {
        e.preventDefault();
        ui.setPaletteOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (gPending.current) window.clearTimeout(gPending.current);
      gPending.current = null;
    };
  }, [ui, data.settings.profile]);
}

function useDocumentAttributes() {
  const { data } = useStore();
  const reduce = useReducedMotion();
  const { theme, accent, glassMode } = data.settings;
  useEffect(() => {
    const root = document.documentElement;
    const effectiveGlass = resolveEffectiveGlassMode(glassMode);
    root.dataset.theme = theme;
    root.dataset.accent = accent;
    root.dataset.glass = effectiveGlass;
    root.dataset.motion = reduce ? 'reduce' : 'full';
    root.style.colorScheme = theme;
    try {
      localStorage.setItem('orbit:theme', theme);
      localStorage.setItem('orbit:glass', effectiveGlass);
    } catch {
      /* ignore */
    }
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0a0c0f' : '#f3f4f6');
    void syncNativeWindowTheme(theme);
  }, [theme, accent, glassMode, reduce]);
}

function Page({ section, param }: { section: Section; param: string | null }) {
  switch (section) {
    case 'tasks':
      return <Tasks />;
    case 'projects':
      return <Projects param={param} />;
    case 'notes':
      return <Notes param={param} />;
    case 'goals':
      return <Goals />;
    case 'focus':
      return <Focus />;
    case 'insights':
      return <Insights />;
    case 'intelligence':
      return <Intelligence />;
    case 'settings':
      return <Settings />;
    default:
      return <Overview />;
  }
}

function Shell() {
  const { ready, loadError, data, actions } = useStore();
  const route = useRoute();
  const mainRef = useRef<HTMLElement>(null);
  const { lang, setLang, t } = useLang();
  useDocumentAttributes();
  useShortcuts();

  // One-time migration: honor the user's request to make Portuguese the
  // starting language for existing ORBIT profiles. After this marker is set,
  // choosing English in Settings remains fully persistent.
  useEffect(() => {
    if (!ready) return;
    const migrationKey = 'orbit:language-default-pt-mz-v1';
    try {
      if (window.localStorage.getItem(migrationKey) === '1') return;
      if (data.settings.language !== 'pt-MZ') {
        actions.updateSettings({ language: 'pt-MZ' });
      }
      window.localStorage.setItem(migrationKey, '1');
    } catch {
      // If browser storage is unavailable, keep the current app state and
      // allow the user to select the language through Settings.
    }
  }, [ready, data.settings.language, actions]);

  // Sync language from settings to i18n context
  useEffect(() => {
    if (ready) {
      applyDirection(data.settings.language);
      if (data.settings.language !== lang) {
        setLang(data.settings.language);
      }
    }
  }, [ready, data, lang, setLang]);

  const canOpenIntelligence = hasProfileCapability(data.settings.profile, 'intelligenceTab');
  const activeSection: Section = route.section === 'intelligence' && !canOpenIntelligence ? 'overview' : route.section;

  useEffect(() => {
    if (ready && route.section === 'intelligence' && !canOpenIntelligence) {
      navigate('overview');
    }
  }, [ready, route.section, canOpenIntelligence]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    mainRef.current?.focus({ preventScroll: true });
  }, [activeSection, route.param]);

  const desktop = isTauriDesktop();

  if (!ready) {
    return (
      <div className={cx('boot', desktop && 'boot--desktop')} role="status" aria-live="polite">
        <DesktopTitlebar />
        <OrbitMark size={64} />
        <p className="mono">{t('app.initializing')}</p>
      </div>
    );
  }

  return (
    <div className={cx('app', data.settings.sidebarCollapsed && 'is-collapsed', desktop && 'app--desktop')}>
      <DesktopTitlebar />
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>
        {t('app.skipToContent')}
      </a>
      <Sidebar section={activeSection} />
      <div className="app__body">
        <TopBar section={activeSection} />
        {loadError && (
          <div className="banner banner--danger" role="alert">
            <AlertTriangle size={16} /> {loadError}
          </div>
        )}
        <main id="main" ref={mainRef} tabIndex={-1} className="main">
          <PageBoundary section={activeSection} t={t}>
            <div className="page-transition" key={`${activeSection}`}>
              <Page section={activeSection} param={route.param} />
            </div>
          </PageBoundary>
        </main>
      </div>
      <MobileNav section={activeSection} />
      <MobileFab />
      <CommandPalette />
    </div>
  );
}

export default function App() {
  return (
    <LangProvider>
      <ToastProvider>
        <StoreProvider>
          <ConfirmProvider>
            <FocusProvider>
              <UIProvider>
                <WallpaperProvider>
                  <ProactiveProvider>
                    <Shell />
                  </ProactiveProvider>
                </WallpaperProvider>
              </UIProvider>
            </FocusProvider>
          </ConfirmProvider>
        </StoreProvider>
      </ToastProvider>
    </LangProvider>
  );
}
