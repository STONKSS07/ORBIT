import { useEffect, useMemo, useState, type DragEvent, type MouseEvent } from 'react';
import { ChevronDown, Columns3, FolderKanban, List, Play, Plus, Search, SearchX, X, CheckSquare, Calendar, RotateCcw, Trash2 } from 'lucide-react';
import { useStore } from '../data/store';
import { useUI } from '../components/UIContext';
import { DueChip, EmptyState, PageHeader, PriorityBadge, Segmented, Badge } from '../components/ui';
import { TaskRow, useDeleteTask, useDeleteRecurringTask } from '../components/TaskRow';
import { RecurringTaskDetail } from '../components/RecurringTaskDetail';
import { todayKey, addDays } from '../lib/date';
import { cx } from '../lib/id';
import { PRIORITIES, TASK_STATUSES, type Project, type Task, type TaskStatus, type RecurringTask } from '../data/types';
import { isDone } from '../data/selectors';
import { filterTasks, sortTasks, type DateFilter, type Filters, type SortKey, type StatusFilter } from '../lib/taskQuery';
import { getTodaysOccurrence, getNextOccurrence } from '../data/selectors';
import { useLang } from '../lib/i18n';
import { useRoute, navigate } from '../lib/router';

const DEFAULT_FILTERS: Filters = { q: '', status: 'all', priority: 'all', project: 'all', date: 'any', sort: 'smart', view: 'list' };
const LS = 'orbit:task-view';

function loadFilters(): Filters {
  try {
    const raw = JSON.parse(localStorage.getItem(LS) ?? '{}');
    return { ...DEFAULT_FILTERS, ...raw, q: '' };
  } catch {
    return DEFAULT_FILTERS;
  }
}

function RecurringTaskRow({ task, onOpen }: { task: RecurringTask; onOpen: () => void }) {
  const { t } = useLang();
  const today = todayKey();
  const todaysOccurrence = getTodaysOccurrence(task, today);
  const nextOccurrence = getNextOccurrence(task, addDays(today, 1));
  const delRecurring = useDeleteRecurringTask();
  const freqLabels: Record<string, string> = {
    daily: t('recurring.freq.daily'),
    weekdays: t('recurring.freq.weekdays'),
    weekly: t('recurring.freq.weekly'),
    monthly: t('recurring.freq.monthly'),
    custom: t('recurring.freq.custom'),
  };
  const statusLabels: Record<string, string> = {
    active: t('recurring.status.active'),
    paused: t('recurring.status.paused'),
    archived: t('recurring.status.archived'),
  };

  const handleDelete = (e: MouseEvent) => {
    e.stopPropagation();
    delRecurring(task);
  };

  return (
    <li className={cx('trow', 'trow--recurring', task.status !== 'active' && 'is-inactive')} data-recurring-id={task.id}>
      <div className="trow__main" onClick={onOpen}>
        <span className="trow__title">{task.title}</span>
        <div className="trow__recurring-meta">
          <Badge variant="recurring" icon={<Calendar size={10} />}>{t('recurring.badge.recurring')}</Badge>
          <span className="mono">{freqLabels[task.freq] ?? task.freq}</span>
          {task.status !== 'active' && <span className={cx('pill', `pill--${task.status}`)}>{statusLabels[task.status]}</span>}
        </div>
      </div>
      <div className="trow__meta">
        {todaysOccurrence && (
          <span className={cx('occurrence-badge', `occurrence-badge--${todaysOccurrence.status}`)}>
            {t(`recurring.occurrence.${todaysOccurrence.status}`)}
          </span>
        )}
        {nextOccurrence && !todaysOccurrence && (
          <DueChip date={nextOccurrence} />
        )}
        <PriorityBadge priority={task.priority} compact />
      </div>
      <div className="trow__actions">
        <button className="icon-btn icon-btn--sm" onClick={onOpen} aria-label={t('row.edit', { title: task.title })}>
          <RotateCcw size={14} />
        </button>
        <button className="icon-btn icon-btn--sm icon-btn--danger" onClick={handleDelete} aria-label={t('row.delete', { title: task.title })}>
          <Trash2 size={14} />
        </button>
      </div>
    </li>
  );
}

export default function Tasks() {
  const { data, actions } = useStore();
  const ui = useUI();
  const { t } = useLang();
  const [f, setF] = useState<Filters>(loadFilters);
  const [showDone, setShowDone] = useState(true);
  const [selectedRecurring, setSelectedRecurring] = useState<string | null>(null);
  const [recurringTab, setRecurringTab] = useState<'active' | 'paused' | 'archived'>('active');
  const today = todayKey();
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((p) => ({ ...p, [k]: v }));

  const route = useRoute();
  // Handle navigation from a notification: open the recurring task detail
  // for the given recurring task id once the Tasks page is ready.
  useEffect(() => {
    if (route.section !== 'tasks' || !route.param) return;
    const rt = data.recurringTasks.find((r) => r.id === route.param);
    if (!rt) return;
    setSelectedRecurring(route.param);
    // Clear the route param so a reload does not reopen the detail.
    navigate('tasks');
  }, [route.section, route.param, data.recurringTasks]);

  useEffect(() => {
    const { q: _q, ...persist } = f;
    void _q;
    localStorage.setItem(LS, JSON.stringify(persist));
  }, [f]);

  useEffect(() => {
    if (selectedRecurring === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedRecurring(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedRecurring]);

  const projectMap = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const filtered = useMemo(() => sortTasks(filterTasks(data.tasks, f, today), f.sort), [data.tasks, f, today]);
  const boardFiltered = useMemo(() => sortTasks(filterTasks(data.tasks, { ...f, status: 'all' }, today), f.sort), [data.tasks, f, today]);

  const recurringByStatus = useMemo(() =>
    data.recurringTasks.filter((rt) => rt.status === recurringTab),
    [data.recurringTasks, recurringTab]
  );

  const recurringCounts = useMemo(() => ({
    active: data.recurringTasks.filter((rt) => rt.status === 'active').length,
    paused: data.recurringTasks.filter((rt) => rt.status === 'paused').length,
    archived: data.recurringTasks.filter((rt) => rt.status === 'archived').length,
  }), [data.recurringTasks]);

  const active = f.q || f.status !== 'all' || f.priority !== 'all' || f.project !== 'all' || f.date !== 'any';
  const clear = () => setF((p) => ({ ...DEFAULT_FILTERS, view: p.view, sort: p.sort }));
  const open = filtered.filter((t) => !isDone(t));
  const done = filtered.filter(isDone).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
  const counts = {
    open: data.tasks.filter((t) => !isDone(t)).length,
    done: data.tasks.filter(isDone).length,
  };

  const newTaskDefaults = () => ({
    projectId: f.project !== 'all' && f.project !== 'none' ? f.project : null,
    priority: f.priority !== 'all' ? f.priority : undefined,
    dueDate: f.date === 'today' ? today : null,
  });

  const openRecurringDetail = (rt: RecurringTask) => {
    setSelectedRecurring(rt.id);
  };

  return (
    <div className="page page--tasks">
      <PageHeader
        code={`02 · ${t('pages.tasks.title')}`}
        title={t('pages.tasks.title')}
        subtitle={
          <>
            <span className="mono">{counts.open}</span> {t('tasks.open')} · <span className="mono">{counts.done}</span> {t('tasks.done')}
            {data.recurringTasks.some((rt) => rt.status === 'active') && <>| <span className="mono">{recurringCounts.active}</span> {t('recurring.title')}</>}
          </>
        }
        actions={
          <>
            <button className="btn btn--primary" onClick={() => ui.openRecurring()}>
              <Calendar size={16} strokeWidth={2.4} /> {t('recurring.new')}
            </button>
            <button className="btn btn--primary" onClick={() => ui.openTask(undefined, newTaskDefaults())}>
              <Plus size={16} strokeWidth={2.4} /> {t('common.newTask')}
            </button>
          </>
        }
      />

      <div className="toolbar" role="search">
        <div className="search-field">
          <Search size={16} aria-hidden />
          <input className="search-field__input" type="search" placeholder={t('tasks.searchTasks')} value={f.q} onChange={(e) => set('q', e.target.value)} aria-label={t('tasks.searchTasks')} />
          {f.q && (
            <button className="icon-btn icon-btn--sm" onClick={() => set('q', '')} aria-label={t('tasks.clearSearch')}>
              <X size={14} />
            </button>
          )}
        </div>
        {f.view === 'list' && (
          <Segmented<StatusFilter>
            label={t('tasks.statusFilter')}
            size="sm"
            value={f.status}
            onChange={(v) => set('status', v)}
            options={[
              { value: 'all', label: t('tasks.all') },
              { value: 'open', label: t('tasks.open') },
              { value: 'in_progress', label: t('tasks.inProgress') },
              { value: 'done', label: t('tasks.done') },
            ]}
          />
        )}
        <div className="toolbar__selects">
          <label className="select-chip">
            <span className="sr-only">{t('tasks.priority')}</span>
            <select value={f.priority} onChange={(e) => set('priority', e.target.value as Filters['priority'])} aria-label={t('tasks.priority')}>
              <option value="all">{t('tasks.anyPriority')}</option>
              {PRIORITIES.slice().reverse().map((p) => (
                <option key={p} value={p}>
                  {t(`labels.priority.${p}`)} {t('tasks.priorityPriority', { label: t(`labels.priority.${p}`).toLowerCase() })}
                </option>
              ))}
            </select>
            <ChevronDown size={14} aria-hidden />
          </label>
          <label className="select-chip">
            <select value={f.project} onChange={(e) => set('project', e.target.value)} aria-label={t('tasks.filterByProject')}>
              <option value="all">{t('tasks.allProjects')}</option>
              <option value="none">{t('tasks.noProject')}</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.archived ? ` (${t('projects.archived')})` : ''}
                </option>
              ))}
            </select>
            <ChevronDown size={14} aria-hidden />
          </label>
          <label className="select-chip">
            <select value={f.date} onChange={(e) => set('date', e.target.value as DateFilter)} aria-label={t('tasks.filterByDueDate')}>
              <option value="all">{t('tasks.anyDate')}</option>
              <option value="overdue">{t('tasks.overdue')}</option>
              <option value="today">{t('tasks.dueToday')}</option>
              <option value="week">{t('tasks.next7Days')}</option>
              <option value="none">{t('tasks.noDueDate')}</option>
            </select>
            <ChevronDown size={14} aria-hidden />
          </label>
          <label className="select-chip">
            <select value={f.sort} onChange={(e) => set('sort', e.target.value as SortKey)} aria-label={t('tasks.sortTasks')}>
              <option value="smart">{t('tasks.sortSmart')}</option>
              <option value="due">{t('tasks.sortDueDate')}</option>
              <option value="priority">{t('tasks.sortPriority')}</option>
              <option value="created">{t('tasks.sortNewest')}</option>
              <option value="title">{t('tasks.sortTitleAZ')}</option>
            </select>
            <ChevronDown size={14} aria-hidden />
          </label>
          {active && (
            <button className="btn btn--ghost btn--sm" onClick={clear}>
              <X size={14} /> {t('tasks.clear')}
            </button>
          )}
        </div>
        <div className="toolbar__end">
          <Segmented<'list' | 'board'>
            label={t('tasks.view')}
            size="sm"
            value={f.view}
            onChange={(v) => set('view', v)}
            options={[
              { value: 'list', label: <><List size={14} aria-hidden /> <span className="hide-sm">{t('tasks.list')}</span></>, title: t('tasks.listView') },
              { value: 'board', label: <><Columns3 size={14} aria-hidden /> <span className="hide-sm">{t('tasks.board')}</span></>, title: t('tasks.boardView') },
            ]}
          />
        </div>
      </div>

      {data.tasks.length === 0 && data.recurringTasks.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<CheckSquare size={22} />}
            title={t('tasks.noTasksYet')}
            body={t('tasks.captureNeedsDoing')}
            action={
              <button className="btn btn--primary" onClick={() => ui.openTask()}>
                <Plus size={16} /> {t('tasks.createYourFirstTask')}
              </button>
            }
          />
        </div>
      ) : f.view === 'list' ? (
        filtered.length === 0 && data.recurringTasks.length === 0 ? (
          <div className="panel">
            <EmptyState icon={<SearchX size={22} />} title={t('tasks.noTasksMatchFilters')} action={<button className="btn btn--ghost" onClick={clear}>{t('tasks.clearFilters')}</button>} />
          </div>
        ) : (
          <div className="panel panel--flush">
            {data.recurringTasks.length > 0 && (
              <section className="recurring-section">
                <div className="recurring-tabs">
                  <button
                    className={cx('tab-btn', recurringTab === 'active' && 'is-active')}
                    onClick={() => setRecurringTab('active')}
                    aria-pressed={recurringTab === 'active'}
                  >
                    {t('recurring.tabs.active')} ({recurringCounts.active})
                  </button>
                  <button
                    className={cx('tab-btn', recurringTab === 'paused' && 'is-active')}
                    onClick={() => setRecurringTab('paused')}
                    aria-pressed={recurringTab === 'paused'}
                  >
                    {t('recurring.tabs.paused')} ({recurringCounts.paused})
                  </button>
                  <button
                    className={cx('tab-btn', recurringTab === 'archived' && 'is-active')}
                    onClick={() => setRecurringTab('archived')}
                    aria-pressed={recurringTab === 'archived'}
                  >
                    {t('recurring.tabs.archived')} ({recurringCounts.archived})
                  </button>
                </div>
                <ul className="tlist tlist--recurring">
                  {recurringByStatus.map((rt) => (
                    <RecurringTaskRow key={rt.id} task={rt} onOpen={() => openRecurringDetail(rt)} />
                  ))}
                  {recurringByStatus.length === 0 && (
                    <li className="empty-state">
                      {recurringTab === 'active' ? t('recurring.empty.active')
                        : recurringTab === 'paused' ? t('recurring.empty.paused')
                        : t('recurring.empty.archived')}
                    </li>
                  )}
                </ul>
              </section>
            )}
            <div className="list-head">
              <span className="mono">{filtered.length}</span> {filtered.length === 1 ? t('overview.taskCount').replace('{count}', '') : t('overview.taskCount_plural').replace('{count}', '')}
            </div>
            {open.length > 0 && (
              <ul className="tlist tlist--main" aria-label={t('tasks.open')}>
                {open.map((t) => (
                  <TaskRow key={t.id} task={t} project={t.projectId ? projectMap.get(t.projectId) : undefined} />
                ))}
              </ul>
            )}
            {done.length > 0 && (
              <>
                <button className="group-toggle" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone}>
                  <ChevronDown size={14} className={cx('chev', !showDone && 'is-closed')} aria-hidden /> {t('tasks.done')} · <span className="mono">{done.length}</span>
                </button>
                {showDone && (
                  <ul className="tlist tlist--main" aria-label={t('tasks.done')}>
                    {done.map((t) => (
                      <TaskRow key={t.id} task={t} project={t.projectId ? projectMap.get(t.projectId) : undefined} />
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )
      ) : (
        <Board tasks={boardFiltered} projectMap={projectMap} onMove={(id, s) => actions.setTaskStatus(id, s)} defaults={newTaskDefaults()} />
      )}

      {selectedRecurring && (
        <RecurringTaskDetail taskId={selectedRecurring} onClose={() => setSelectedRecurring(null)} />
      )}
    </div>
  );
}

function Board({
  tasks,
  projectMap,
  onMove,
  defaults,
}: {
  tasks: Task[];
  projectMap: Map<string, Project>;
  onMove: (id: string, s: TaskStatus) => void;
  defaults: ReturnType<() => { projectId: string | null; priority?: Task['priority']; dueDate: string | null }>;
}) {
  const { actions } = useStore();
  const ui = useUI();
  const { t } = useLang();
  const del = useDeleteTask();
  const [over, setOver] = useState<TaskStatus | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  const onDrop = (e: DragEvent, status: TaskStatus) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain');
    if (id) onMove(id, status);
    setOver(null);
    setDragging(null);
  };

  return (
    <div className="board" aria-label={t('tasks.boardView')}>
      {TASK_STATUSES.map((status) => {
        const col = tasks.filter((t) => t.status === status);
        return (
          <section
            key={status}
            className={cx('board__col', `board__col--${status}`, over === status && 'is-over')}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== status) setOver(status);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
            }}
            onDrop={(e) => onDrop(e, status)}
            aria-labelledby={`col-${status}`}
          >
            <header className="board__head">
              <h2 id={`col-${status}`} className="board__title">
                <span className={`board__dot board__dot--${status}`} aria-hidden />
                {t(`labels.taskStatus.${status}`)}
              </h2>
              <span className="mono board__count">{col.length}</span>
              <button className="icon-btn icon-btn--sm" onClick={() => ui.openTask(undefined, { ...defaults, status })} aria-label={`${t('tasks.addTaskTo', { label: t(`labels.taskStatus.${status}`) })}`}>
                <Plus size={14} />
              </button>
            </header>
            <ul className="board__list">
              {col.length === 0 && <li className="board__empty">{t('tasks.dropTasksHere')}</li>}
              {col.map((task) => {
                const project = task.projectId ? projectMap.get(task.projectId) : undefined;
                return (
                  <li
                    key={task.id}
                    className={cx('kcard', dragging === task.id && 'is-dragging', `kcard--${task.priority}`)}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', task.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragging(task.id);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                    data-task-id={task.id}
                  >
                    <button className="kcard__title" onClick={() => ui.openTask(task)}>
                      {task.title}
                    </button>
                    {task.description && <p className="kcard__desc">{task.description}</p>}
                    <div className="kcard__meta">
                      <PriorityBadge priority={task.priority} />
                      <DueChip date={task.dueDate} done={task.status === 'done'} />
                      {project && (
                        <span className="kcard__project" title={project.name}>
                          <FolderKanban size={11} aria-hidden /> {project.name}
                        </span>
                      )}
                    </div>
                    <div className="kcard__foot">
                      <label className="kcard__move">
                        <span className="sr-only">{t('tasks.moveTo', { title: task.title })}</span>
                        <select value={task.status} onChange={(e) => onMove(task.id, e.target.value as TaskStatus)}>
                          {TASK_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {t(`labels.taskStatus.${s}`)}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={12} aria-hidden />
                      </label>
                      <button className="link-btn link-btn--danger" onClick={() => del(task)}>
                        {t('tasks.delete')}
                      </button>
                      {!task.recurrenceId && task.status !== 'done' && (
                        <button
                          type="button"
                          className="icon-btn icon-btn--sm kcard__toggle"
                          onClick={(e) => {
                            e.stopPropagation();
                            actions.setTaskStatus(task.id, task.status === 'todo' ? 'in_progress' : 'todo');
                          }}
                          aria-label={t(`labels.taskStatus.${task.status === 'todo' ? 'in_progress' : 'todo'}`)}
                          title={t(`labels.taskStatus.${task.status === 'todo' ? 'in_progress' : 'todo'}`)}
                        >
                          {task.status === 'todo' ? <Play size={14} aria-hidden /> : <RotateCcw size={14} aria-hidden />}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
