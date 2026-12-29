import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare, CornerDownLeft, Download, FolderKanban, Moon, NotebookPen, Pause, Play, Plus, Search, Target } from 'lucide-react';
import { useUI } from './UIContext';
import { useStore } from '../data/store';
import { useFocus } from '../focus/FocusProvider';
import { getVisibleNav } from './nav';
import { navigate } from '../lib/router';
import { cx } from '../lib/id';
import { downloadExport } from '../lib/exporter';
import { useToast } from './Toast';
import { Kbd } from './ui';
import { score } from '../lib/fuzzy';
import { useLang } from '../lib/i18n';

interface Command {
  id: string;
  group: 'Actions' | 'Navigate' | 'Tasks' | 'Projects' | 'Notes' | 'Goals';
  label: string;
  hint?: string;
  icon: ReactNode;
  keywords?: string;
  run: () => void;
}

export function CommandPalette() {
  const ui = useUI();
  const { data, actions } = useStore();
  const focus = useFocus();
  const toast = useToast();
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const open = ui.paletteOpen;
  const close = () => ui.setPaletteOpen(false);

  // Layout effect: focus the input synchronously on open so keystrokes typed
  // immediately after Ctrl/Cmd+K land in the search field instead of being lost.
  useLayoutEffect(() => {
    if (!open) return;
    setQ('');
    setActive(0);
    const prev = document.activeElement as HTMLElement | null;
    inputRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.();
  }, [open]);

  const taskCommands = useMemo<Command[]>(() => data.tasks.map<Command>((task) => ({
    id: `task-${task.id}`,
    group: 'Tasks',
    label: task.title,
    hint: t('labels.taskStatus.' + task.status),
    icon: <CheckSquare size={16} />,
    keywords: task.description,
    run: () => ui.openTask(task),
  })), [data.tasks, t]);

  const projectCommands = useMemo<Command[]>(() => data.projects.map<Command>((p) => ({
    id: `project-${p.id}`,
    group: 'Projects',
    label: p.name,
    hint: p.archived ? t('labels.projectStatus.completed') : t(`labels.projectStatus.${p.status}`),
    icon: <FolderKanban size={16} />,
    keywords: p.description,
    run: () => navigate('projects', p.id),
  })), [data.projects, t]);

  const noteCommands = useMemo<Command[]>(() => data.notes.map<Command>((n) => ({
    id: `note-${n.id}`,
    group: 'Notes',
    label: n.title || t('common.newTask'),
    hint: n.tags.map((tag) => `#${tag}`).join(' '),
    icon: <NotebookPen size={16} />,
    keywords: n.content.slice(0, 2000) + ' ' + n.tags.join(' '),
    run: () => navigate('notes', n.id),
  })), [data.notes, t]);

  const goalCommands = useMemo<Command[]>(() => data.goals.map<Command>((g) => ({
    id: `goal-${g.id}`,
    group: 'Goals',
    label: g.title,
    hint: `${g.current}/${g.target} ${g.unit}`.trim(),
    icon: <Target size={16} />,
    keywords: g.description,
    run: () => navigate('goals'),
  })), [data.goals]);

  const commands = useMemo<Command[]>(() => {
    if (!open) return [];
    const list: Command[] = [
      { id: 'new-task', group: 'Actions', label: t('common.newTask'), icon: <Plus size={16} />, keywords: 'add new todo', run: () => ui.openTask() },
      { id: 'new-project', group: 'Actions', label: t('pages.projects.title'), icon: <FolderKanban size={16} />, keywords: 'add new', run: () => ui.openProject(undefined, true) },
      {
        id: 'new-note',
        group: 'Actions',
        label: t('pages.notes.title'),
        icon: <NotebookPen size={16} />,
        keywords: 'add new write',
        run: () => {
          const n = actions.addNote();
          navigate('notes', n.id);
        },
      },
      { id: 'new-goal', group: 'Actions', label: t('pages.goals.title'), icon: <Target size={16} />, keywords: 'add new', run: () => ui.openGoal() },
      focus.state.status === 'running'
        ? { id: 'pause-focus', group: 'Actions', label: t('shell.focus.paused'), icon: <Pause size={16} />, keywords: 'focus pomodoro stop', run: () => focus.pause() }
        : {
            id: 'start-focus',
            group: 'Actions',
            label: focus.state.status === 'paused' ? t('shell.focus.paused') : t('palette.startSession', { mode: t('labels.focusMode.' + focus.state.mode).toLowerCase() }),
            icon: <Play size={16} />,
            keywords: 'focus pomodoro timer',
            run: () => {
              focus.start();
              navigate('focus');
            },
          },
      {
        id: 'toggle-theme',
        group: 'Actions',
        label: data.settings.theme === 'dark' ? t('shell.theme.light') : t('shell.theme.dark'),
        icon: <Moon size={16} />,
        keywords: 'theme appearance',
        run: () => actions.updateSettings({ theme: data.settings.theme === 'dark' ? 'light' : 'dark' }),
      },
      {
        id: 'export',
        group: 'Actions',
        label: t('palette.export'),
        icon: <Download size={16} />,
        keywords: 'backup download',
        run: () => {
          downloadExport(data);
          toast.success(t('palette.exportSuccess'));
        },
      },
      ...getVisibleNav(data.settings.profile).map<Command>((n) => ({
        id: `nav-${n.section}`,
        group: 'Navigate',
        label: t('palette.goTo') + ' ' + t(n.labelKey),
        hint: `G ${n.key.toUpperCase()}`,
        icon: <n.icon size={16} />,
        keywords: t(n.descriptionKey),
        run: () => navigate(n.section),
      })),
      ...taskCommands,
      ...projectCommands,
      ...noteCommands,
      ...goalCommands,
    ];
    return list;
  }, [open, data, actions, ui, focus, toast, t, taskCommands, projectCommands, noteCommands, goalCommands]);

  const results = useMemo(() => {
    const query = q.trim();
    if (!query) return commands.filter((c) => c.group === 'Actions' || c.group === 'Navigate');
    const GROUP_ORDER = ['Actions', 'Navigate', 'Tasks', 'Projects', 'Notes', 'Goals'];
    return commands
      .map((c) => ({ c, s: Math.max(score(query, c.label), score(query, c.keywords ?? '') * 0.5) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => GROUP_ORDER.indexOf(a.c.group) - GROUP_ORDER.indexOf(b.c.group) || b.s - a.s)
      .reduce<Command[]>((acc, x) => {
        // cap each group at 6 results
        if (acc.filter((c) => c.group === x.c.group).length < 6) acc.push(x.c);
        return acc;
      }, []);
  }, [q, commands]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const run = (c?: Command) => {
    if (!c) return;
    close();
    // let the palette unmount (and restore focus) before opening dialogs
    window.setTimeout(c.run, 0);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(results[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      e.preventDefault(); // keep focus in the palette
    }
  };

  let lastGroup = '';
  return createPortal(
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('palette.ariaLabel')}>
        <div className="palette__search">
          <Search size={18} aria-hidden />
          <input
            ref={inputRef}
            className="palette__input"
            placeholder={t('palette.search.placeholder')}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul className="palette__list" id="palette-list" role="listbox" ref={listRef} aria-label={t('palette.results')}>
          {results.length === 0 && <li className="palette__empty">{t('palette.empty', { q })}</li>}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <li key={c.id} role="presentation">
                {header && (
                  <div className="palette__group" role="presentation">
                    {t(`palette.group.${header.toLowerCase()}`)}
                  </div>
                )}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  className={cx('palette__item', i === active && 'is-active')}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => run(c)}
                >
                  <span className="palette__icon" aria-hidden>
                    {c.icon}
                  </span>
                  <span className="palette__label">{c.label}</span>
                  {c.hint && <span className="palette__hint mono">{c.hint}</span>}
                  {i === active && <CornerDownLeft size={14} className="palette__enter" aria-hidden />}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="palette__foot">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> {t('palette.footer.navigate')}
          </span>
          <span>
            <Kbd>↵</Kbd> {t('palette.footer.select')}
          </span>
          <span>
            <Kbd>C</Kbd> {t('common.newTask')} · <Kbd>G</Kbd> {t('common.then')} {t('palette.footer.jump')}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
