import { useMemo, useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, ArrowLeft, CalendarRange, CheckCircle2, ChevronDown, FolderKanban, Pencil, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../data/store';
import { useUI } from '../components/UIContext';
import { useConfirm } from '../components/Confirm';
import { useToast } from '../components/Toast';
import { EmptyState, PageHeader, Panel, PriorityBadge, ProgressBar, ProgressRing, Segmented, StatusPill } from '../components/ui';
import { TaskRow } from '../components/TaskRow';
import { Project3DViewer } from '../components/Project3DViewer';
import { projectProgress, isDone, sortByPriorityThenDue, type ProjectProgress } from '../data/selectors';
import { diffDays, formatKey, relativeDue, toKey, todayKey } from '../lib/date';
import { clamp, cx } from '../lib/id';
import { navigate } from '../lib/router';
import { PROJECT_STATUSES, type Project, type ProjectStatus } from '../data/types';
import { useLang } from '../lib/i18n';

type View = 'current' | ProjectStatus | 'archived';

export default function Projects({ param }: { param: string | null }) {
  if (param) return <ProjectDetail id={param} />;
  return <ProjectList />;
}

function ProjectList() {
  const { data } = useStore();
  const ui = useUI();
  const { t } = useLang();
  const [view, setView] = useState<View>('current');
  const today = todayKey();

  const rows = useMemo(() => {
    return data.projects
      .filter((p) => (view === 'archived' ? p.archived : !p.archived && (view === 'current' || p.status === view)))
      .map((p) => ({ p, prog: projectProgress(p.id, data.tasks, today) }))
      .sort(
        (a, b) =>
          Number(a.p.status === 'completed') - Number(b.p.status === 'completed') ||
          (a.p.deadline ?? '9999').localeCompare(b.p.deadline ?? '9999') ||
          a.p.name.localeCompare(b.p.name),
      );
  }, [data.projects, data.tasks, view, today]);

  const archivedCount = data.projects.filter((p) => p.archived).length;

  return (
    <div className="page">
      <PageHeader
        code={`03 · ${t('pages.projects.title')}`}
        title={t('projects.title')}
        subtitle={
          <>
            <span className="mono">{data.projects.filter((p) => !p.archived).length}</span> {t('projects.current')} · <span className="mono">{archivedCount}</span> {t('projects.archived')}
          </>
        }
        actions={
          <button className="btn btn--primary" onClick={() => ui.openProject(undefined, true)}>
            <Plus size={16} strokeWidth={2.4} /> {t('projects.newProject')}
          </button>
        }
      />
      <div className="toolbar">
        <Segmented<View>
          label={t('projects.projectFilter')}
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: 'current', label: t('projects.allCurrent') },
            ...PROJECT_STATUSES.map((s) => ({ value: s as View, label: t(`labels.projectStatus.${s}`) })),
            { value: 'archived', label: t('projects.archivedWithCount', { count: archivedCount }) },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<FolderKanban size={22} />}
            title={data.projects.length === 0 ? t('projects.noProjectsYet') : t('projects.noProjectsInView')}
            body={data.projects.length === 0 ? t('projects.groupRelatedTasks') : undefined}
            action={
              data.projects.length === 0 && (
                <button className="btn btn--primary" onClick={() => ui.openProject(undefined, true)}>
                  <Plus size={16} /> {t('projects.createProject')}
                </button>
              )
            }
          />
        </div>
      ) : (
        <ul className="proj-grid stagger">
          {rows.map(({ p, prog }, i) => (
            <li key={p.id} style={{ ['--i' as string]: i }}>
              <ProjectCard project={p} prog={prog} today={today} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProjectCard({ project: p, prog, today }: { project: Project; prog: ProjectProgress; today: string }) {
  const { t } = useLang();
  const daysLeft = p.deadline ? diffDays(today, p.deadline) : null;
  return (
    <a href={`#/projects/${p.id}`} className={cx('proj-card', p.archived && 'is-archived')}>
      <div className="proj-card__top">
        <StatusPill status={p.status} />
        <PriorityBadge priority={p.priority} />
      </div>
      <h2 className="proj-card__name">{p.name}</h2>
      {p.description && <p className="proj-card__desc">{p.description}</p>}
      <div className="proj-card__progress">
        <div className="proj-card__pct">
          <span className="mono">{prog.percent == null ? '—' : `${prog.percent}%`}</span>
          <span className="muted">{prog.total ? t('projects.doneCount', { done: prog.done, total: prog.total }) : t('projects.noTasksYet')}</span>
        </div>
        <ProgressBar value={prog.percent} tone={prog.percent === 100 ? 'mint' : 'accent'} label={`${p.name} progress`} />
      </div>
      <dl className="proj-card__facts">
        <div>
          <dt>{t('projects.deadline')}</dt>
          <dd className={cx('mono', daysLeft != null && daysLeft < 0 && p.status !== 'completed' && 'text-danger')}>{p.deadline ? formatKey(p.deadline) : '—'}</dd>
        </div>
        <div>
          <dt>{t('projects.remaining')}</dt>
          <dd className="mono">{p.status === 'completed' ? t('projects.done') : daysLeft == null ? '—' : daysLeft < 0 ? t('projects.daysLate', { days: -daysLeft }) : t('projects.days', { days: daysLeft })}</dd>
        </div>
        <div>
          <dt>{t('projects.overdueLabel')}</dt>
          <dd className={cx('mono', prog.overdue > 0 && 'text-danger')}>{prog.overdue}</dd>
        </div>
      </dl>
    </a>
  );
}

function ProjectDetail({ id }: { id: string }) {
  const { data, actions } = useStore();
  const ui = useUI();
  const { t } = useLang();
  const confirm = useConfirm();
  const toast = useToast();
  const [quick, setQuick] = useState('');
  const [tab, setTab] = useState<'open' | 'done' | 'all'>('open');
  const today = todayKey();
  const project = data.projects.find((p) => p.id === id);
  const tasks = useMemo(() => data.tasks.filter((t) => t.projectId === id), [data.tasks, id]);
  const prog = useMemo(() => projectProgress(id, data.tasks, today), [id, data.tasks, today]);

  if (!project) {
    return (
      <div className="page">
        <div className="panel">
          <EmptyState icon={<FolderKanban size={22} />} title={t('projects.noProjectsYet')} body={t('projects.groupRelatedTasks')} action={<a className="btn btn--ghost" href="#/projects">{t('projects.backToProjects')}</a>} />
        </div>
      </div>
    );
  }

  const visible = tasks
    .filter((t) => (tab === 'all' ? true : tab === 'done' ? isDone(t) : !isDone(t)))
    .sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || sortByPriorityThenDue(a, b));

  const addQuick = (e: FormEvent) => {
    e.preventDefault();
    if (!quick.trim()) return;
    actions.addTask({ title: quick, description: '', priority: 'medium', dueDate: null, projectId: id });
    setQuick('');
    toast.success(t('projects.taskAddedToProject'));
  };

  const toggleArchive = () => {
    actions.updateProject(id, { archived: !project.archived });
    toast.success(project.archived ? t('projects.projectRestored') : t('projects.projectArchived'));
  };

  const remove = async () => {
    const r = await confirm({
      title: t('projects.deleteThisProject'),
      body: (
        <>
          {t('taskRow.deleteConfirm', { title: project.name })}
          {tasks.length > 0 && <>{t('projects.tasksKept', { count: tasks.length })}</>}
        </>
      ),
      checkbox: tasks.length ? t('projects.alsoDeleteTasks', { count: tasks.length }) : undefined,
      confirmLabel: t('projects.deleteProject'),
      tone: 'danger',
    });
    if (!r.ok) return;
    actions.deleteProject(id, r.checked);
    toast.success(t('projects.projectDeleted'));
    navigate('projects');
  };

  const schedule = (() => {
    if (!project.startDate || !project.deadline) return null;
    const span = Math.max(1, diffDays(project.startDate, project.deadline));
    const elapsed = clamp(diffDays(project.startDate, today) / span, 0, 1);
    return { span, elapsed: Math.round(elapsed * 100), left: diffDays(today, project.deadline) };
  })();

  return (
    <div className="page">
      <a href="#/projects" className="back-link">
        <ArrowLeft size={15} /> {t('projects.title')}
      </a>
      <PageHeader
        className="page-head--project-detail"
        code={`03 · ${t('pages.projects.title')}${project.archived ? ' · ' + t('projects.archived') : ''}`}
        title={project.name}
        subtitle={project.description || undefined}
        media={
          <Project3DViewer
            modelAssetId={project.modelAssetId ?? null}
            detail
            transparent
            cameraDistance={0.9}
            studioLighting
            modelBrightness={project.modelBrightness ?? 100}
            className="project-3d-viewer--detail"
          />
        }
        actions={
          <>
            <button className="btn btn--ghost" onClick={() => ui.openProject(project)}>
              <Pencil size={15} /> {t('projects.edit')}
            </button>
            <button className="btn btn--ghost" onClick={toggleArchive}>
              {project.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />} {project.archived ? t('projects.restore') : t('projects.archive')}
            </button>
            <button className="btn btn--ghost btn--danger-text" onClick={remove}>
              <Trash2 size={15} /> {t('projects.delete')}
            </button>
          </>
        }
      />

      {prog.percent === 100 && project.status !== 'completed' && (
        <div className="banner banner--mint" role="status">
          <CheckCircle2 size={16} aria-hidden /> {t('projects.allTasksComplete')}
          <button className="btn btn--sm btn--ghost" onClick={() => actions.updateProject(id, { status: 'completed' })}>
            {t('projects.markProjectCompleted')}
          </button>
        </div>
      )}

      <div className="grid grid--project">
        <Panel className="span-4 proj-status" label={t('projects.status')} title={t('projects.progress')}>
          <div className="proj-status__ring">
<ProgressRing value={prog.percent} size={148} stroke={10} tone={prog.percent === 100 ? 'mint' : 'accent'} label={`${t('projects.progress')} ${prog.percent ?? 0}%`}>
            <span className="ring__big mono">{prog.percent == null ? '—' : `${prog.percent}%`}</span>
            <span className="ring__small">{prog.total ? t('projects.doneCount', { done: prog.done, total: prog.total }) : t('projects.noTasksYet')}</span>
          </ProgressRing>
          </div>
          <dl className="facts">
            <div>
              <dt>{t('projects.status')}</dt>
              <dd>
                <label className="select-chip select-chip--inline">
                  <select value={project.status} onChange={(e) => actions.updateProject(id, { status: e.target.value as ProjectStatus })} aria-label={t('projects.status')}>
                    {PROJECT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`labels.projectStatus.${s}`)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={13} aria-hidden />
                </label>
              </dd>
            </div>
            <div>
              <dt>{t('projects.status')}</dt>
              <dd>
                <PriorityBadge priority={project.priority} />
              </dd>
            </div>
            <div>
              <dt>{t('projects.inProgress')}</dt>
              <dd className="mono">{prog.inProgress}</dd>
            </div>
            <div>
              <dt>{t('projects.overdueTasks')}</dt>
              <dd className={cx('mono', prog.overdue > 0 && 'text-danger')}>{prog.overdue}</dd>
            </div>
          </dl>
        </Panel>

        <Panel className="span-8" label={t('projects.schedule')} title={t('projects.timeline')}>
          <div className="schedule">
            <div className="schedule__dates">
              <div>
                <span className="field__label">{t('projects.start')}</span>
                <strong className="mono">{project.startDate ? formatKey(project.startDate, { month: 'short', day: 'numeric', year: 'numeric' }) : t('projects.notSet')}</strong>
              </div>
              <CalendarRange size={18} aria-hidden className="muted" />
              <div className="ta-right">
                <span className="field__label">{t('projects.deadline')}</span>
                <strong className="mono">{project.deadline ? formatKey(project.deadline, { month: 'short', day: 'numeric', year: 'numeric' }) : t('projects.notSet')}</strong>
              </div>
            </div>
            {schedule ? (
              <>
                <div className="schedule__track" aria-hidden>
                  <div className="schedule__elapsed" style={{ width: `${schedule.elapsed}%` }} />
                  <div className="schedule__progress" style={{ width: `${prog.percent ?? 0}%` }} />
                  <div className="schedule__today" style={{ left: `${schedule.elapsed}%` }} />
                </div>
                <div className="schedule__legend">
                  <span>
                    <i className="sw sw--elapsed" /> {t('projects.timeElapsed')} <b className="mono">{schedule.elapsed}%</b>
                  </span>
                  <span>
                    <i className="sw sw--progress" /> {t('projects.workCompleted')} <b className="mono">{prog.percent ?? 0}%</b>
                  </span>
                  <span className={cx('mono', schedule.left < 0 && project.status !== 'completed' && 'text-danger')}>
                    {project.status === 'completed' ? t('projects.completed') : schedule.left < 0 ? t('projects.daysPastDeadline', { days: -schedule.left }) : `${schedule.left} ${t('projects.daysRemaining')}`}
                  </span>
                </div>
                {prog.percent != null && project.status !== 'completed' && (
                  <p className="schedule__verdict">
                    {prog.percent >= schedule.elapsed
                      ? t('projects.workKeepingPace')
                      : `${t('projects.workBehind', { points: schedule.elapsed - prog.percent })}`}
                  </p>
                )}
              </>
            ) : (
              <p className="muted">{t('projects.setStartDateDeadline')}</p>
            )}
          </div>
        </Panel>

        <Panel
          className="span-12 panel--flush"
          label={t('projects.manifest')}
          title={`Tasks · ${tasks.length}`}
          action={
            <div className="row gap-8">
              <Segmented size="sm" label={t('projects.taskFilter')} value={tab} onChange={setTab} options={[{ value: 'open', label: t('tasks.open') }, { value: 'done', label: t('tasks.done') }, { value: 'all', label: t('tasks.all') }]} />
              <button className="btn btn--primary btn--sm" onClick={() => ui.openTask(undefined, { projectId: id })}>
                <Plus size={14} /> {t('projects.addTask')}
              </button>
            </div>
          }
        >
          <form className="quick-add quick-add--inset" onSubmit={addQuick}>
            <Plus size={16} aria-hidden />
            <input className="quick-add__input" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder={t('projects.addTaskToProject', { name: project.name })} aria-label={t('projects.addTaskToProject', { name: project.name })} maxLength={300} />
          </form>
          {visible.length === 0 ? (
            <EmptyState compact title={tasks.length ? (tab === 'done' ? t('projects.noCompletedTasks') : t('projects.noOpenTasks')) : t('projects.noTasksInProject')} body={tasks.length ? undefined : t('projects.progressCalculated')} />
          ) : (
            <ul className="tlist tlist--main">
              {visible.map((t) => (
                <TaskRow key={t.id} task={t} showProject={false} />
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <p className="footnote">
        {t('projects.created', { date: formatKey(toKey(project.createdAt)), due: project.deadline ? relativeDue(project.deadline, today) : t('projects.notSet') })}
      </p>
    </div>
  );
}
