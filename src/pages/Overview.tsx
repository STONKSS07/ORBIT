import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, CalendarClock, CheckSquare, FolderKanban, NotebookPen, Pin, Plus, Rocket, Sparkles, Target, Timer } from 'lucide-react';
import { useStore } from '../data/store';
import { useUI } from '../components/UIContext';
import { EmptyState, Panel, ProgressBar, ProgressRing, Stat, GoalStatusPill } from '../components/ui';
import { TaskRow } from '../components/TaskRow';
import {
  activeProjects,
  completedPerDay,
  focusPerDay,
  focusSummary,
  goalPercent,
  goalStatus,
  isDone,
  isOverdue,
  projectProgress,
  sortByPriorityThenDue,
  taskSummary,
  upcomingDeadlines,
  calculateTasksPerformance,
  calculateProjectsPerformance,
  calculateGoalsPerformance,
  calculateOverallPerformance,
  deriveAllHistories,
  historyToChartData,
  PERIOD_OPTIONS,
} from '../data/selectors';
import { formatDuration, formatKey, greeting, relativeDue, timeAgo, todayKey, fromKey } from '../lib/date';
import { ChartBoundary, PremiumChart, WeeklyRhythmChart } from '../charts/charts';
import { buildSampleData } from '../data/sample';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/Confirm';
import { navigate } from '../lib/router';
import { cx } from '../lib/id';
import { useLang, plural, formatDate } from '../lib/i18n';

function useToday() {
  return todayKey();
}

export default function Overview() {
  const { data, actions, replaceAll } = useStore();
  const ui = useUI();
  const toast = useToast();
  const confirm = useConfirm();
  const { t } = useLang();
  const today = useToday();
  const now = new Date();
  const [quick, setQuick] = useState('');

  const summary = useMemo(() => taskSummary(data.tasks, today), [data.tasks, today]);
  const focus = useMemo(() => focusSummary(data.focusSessions, today), [data.focusSessions, today]);
  const projectMap = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);

  const todayList = useMemo(() => {
    const overdue = data.tasks.filter((t) => isOverdue(t, today)).sort(sortByPriorityThenDue);
    const due = data.tasks.filter((t) => t.dueDate === today).sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || sortByPriorityThenDue(a, b));
    return { overdue, due };
  }, [data.tasks, today]);

  const week = useMemo(() => {
    const done = completedPerDay(data.tasks, 7, today);
    const mins = focusPerDay(data.focusSessions, 7, today);
    return {
      bars: done.map((d) => ({ key: d.key, label: formatDate(fromKey(d.key), { weekday: 'short' }).replace(/\.$/, ''), title: formatKey(d.key, { weekday: 'long', month: 'short', day: 'numeric' }), value: d.value })),
      completed: done.reduce((a, d) => a + d.value, 0),
      focusMin: mins.reduce((a, d) => a + d.value, 0),
    };
  }, [data.tasks, data.focusSessions, today]);

  const projects = useMemo(
    () =>
      activeProjects(data.projects)
        .map((p) => ({ p, prog: projectProgress(p.id, data.tasks, today) }))
        .sort((a, b) => (a.p.deadline ?? '9999').localeCompare(b.p.deadline ?? '9999'))
        .slice(0, 5),
    [data.projects, data.tasks, today],
  );
  const goals = useMemo(() => data.goals.filter((g) => g.current < g.target).slice(0, 4), [data.goals]);
  const deadlines = useMemo(() => upcomingDeadlines(data, today, 14).slice(0, 7), [data, today]);
  const notes = useMemo(() => [...data.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt).slice(0, 4), [data.notes]);
  const activity = data.activity.slice(0, 8);

  // Performance Markets — Derived Historical Series
  const [perfPeriod, setPerfPeriod] = useState<'7D' | '30D' | '90D' | '1Y'>('30D');

  // Current performance metrics (for header values)
  const tasksPerf = useMemo(() => calculateTasksPerformance(data.tasks), [data.tasks]);
  const projectsPerf = useMemo(() => calculateProjectsPerformance(data.projects, data.tasks), [data.projects, data.tasks]);
  const goalsPerf = useMemo(() => calculateGoalsPerformance(data.goals), [data.goals]);
  const overallPerf = useMemo(() => calculateOverallPerformance({ tasks: tasksPerf, projects: projectsPerf, goals: goalsPerf }), [tasksPerf, projectsPerf, goalsPerf]);

  // Derived historical series from real events (not from performanceHistory snapshots)
  const derivedHistory = useMemo(() =>
    deriveAllHistories(data, perfPeriod, today),
    [data.tasks, data.projects, data.goals, data.activity, perfPeriod, today]
  );

  // Convert to chart data format
  const tasksChartData = useMemo(() => historyToChartData(derivedHistory.tasks), [derivedHistory.tasks]);
  const projectsChartData = useMemo(() => historyToChartData(derivedHistory.projects), [derivedHistory.projects]);
  const goalsChartData = useMemo(() => historyToChartData(derivedHistory.goals), [derivedHistory.goals]);
  const overallChartData = useMemo(() => historyToChartData(derivedHistory.overall), [derivedHistory.overall]);

  // Check if we have any real observations across all dimensions
  const hasAnyRealData =
    derivedHistory.tasks.points.some((p) => p.isRealObservation) ||
    derivedHistory.projects.points.some((p) => p.isRealObservation) ||
    derivedHistory.goals.points.some((p) => p.isRealObservation);

  // First real observation date across all dimensions
  const allRealDates = [
    derivedHistory.tasks.firstRealDate,
    derivedHistory.projects.firstRealDate,
    derivedHistory.goals.firstRealDate,
  ].filter((d): d is string => d !== null);
  const trackingSince = allRealDates.length > 0 ? allRealDates.sort()[0] : null;

  const isEmpty = !data.tasks.length && !data.projects.length && !data.notes.length && !data.goals.length;

  const addQuick = (e: FormEvent) => {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    actions.addTask({ title, description: '', priority: 'medium', dueDate: today, projectId: null });
    setQuick('');
    toast.success(t('common.newTask'));
  };

  const loadSample = async () => {
    const r = await confirm({
      title: t('pages.settings.title'),
      body: t('overview.welcomeBody'),
      confirmLabel: t('overview.loadSample'),
    });
    if (!r.ok) return;
    try {
      await replaceAll(buildSampleData(data));
      toast.success(t('common.newTask'));
    } catch (e) {
      toast.error(`${t('settings.importFailedDetail')} ${(e as Error).message}`);
    }
  };

  const headline = (() => {
    const parts: string[] = [];
    if (summary.dueTodayOpen) parts.push(plural(summary.dueTodayOpen, { one: t('overview.tasksDueToday', { count: summary.dueTodayOpen }), other: t('overview.tasksDueToday_plural', { count: summary.dueTodayOpen }) }));
    if (summary.overdue) parts.push(plural(summary.overdue, { one: t('overview.overdueCount', { count: summary.overdue }), other: t('overview.overdueCount_plural', { count: summary.overdue }) }));
    if (focus.todaySessions) parts.push(plural(focus.todaySessions, { one: t('overview.focusSessionsLogged', { count: focus.todaySessions }), other: t('overview.focusSessionsLogged_plural', { count: focus.todaySessions }) }));
    if (!parts.length) return summary.open ? plural(summary.open, { one: t('overview.nothingDueTodayQueue', { count: summary.open }), other: t('overview.nothingDueTodayQueue_plural', { count: summary.open }) }) : t('overview.allClear');
    return t('overview.youHave', { items: parts.join(', ').replace(/, ([^,]*)$/, `, ${t('common.and')} $1`) });
  })();

  const greetingText = (() => {
    const g = greeting(now);
    const map: Record<string, string> = {
      'Working late': t('date.workingLate'),
      'Good morning': t('date.goodMorning'),
      'Good afternoon': t('date.goodAfternoon'),
      'Good evening': t('date.goodEvening'),
      'Good night': t('date.goodNight'),
    };
    return map[g] ?? g;
  })();

  return (
    <div className="page page--overview">
      <div className="ov-ambient" aria-hidden="true" />
      <section className="hero stagger" aria-labelledby="hero-title">
        <div className="hero__text" style={{ ['--i' as string]: 0 }}>
          <div className="eyebrow ov-eyebrow">
            01 · {t('overview.title')} · {formatDate(fromKey(today), { weekday: 'long' }).toUpperCase()}
          </div>
          <h1 className="page-title" id="hero-title">
            {greetingText}.
          </h1>
          <p className="hero__date">{formatDate(fromKey(today), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
          <p className="hero__summary">{headline}</p>
        </div>
        <div className="hero__actions" style={{ ['--i' as string]: 1 }}>
          <button className="btn btn--primary btn--lg ov-btn-primary" onClick={() => ui.openTask(undefined, { dueDate: today })} data-testid="quick-task">
            <Plus size={18} strokeWidth={2.4} /> {t('common.newTask')}
          </button>
          <button className="btn btn--ghost btn--lg ov-btn-glass" onClick={() => navigate('focus')}>
            <Timer size={17} /> {t('nav.focus')}
          </button>
        </div>
      </section>

      <div className="telemetry stagger" role="list" aria-label={t('overview.todayAtAGlance')}>
        {[
          <Stat key="due" className="ov-stat ov-stat--due" label={t('overview.dueToday')} value={<span className="mono">{summary.dueTodayOpen}</span>} hint={`${summary.dueToday.length} ${t('overview.dueTodayHint')}`} tone="accent" />,
          <Stat key="done" className="ov-stat ov-stat--done" label={t('overview.completedToday')} value={<span className="mono">{summary.completedToday}</span>} hint={`${summary.done} ${t('overview.completedTodayHint')}`} tone="mint" />,
          <Stat key="open" className="ov-stat ov-stat--pending" label={t('overview.pending')} value={<span className="mono">{summary.open}</span>} hint={`${summary.inProgress} ${t('overview.pendingHint')}`} tone="warn" />,
          <Stat key="over" className={cx('ov-stat ov-stat--overdue', summary.overdue > 0 && 'ov-stat--alert')} label={t('overview.overdue')} value={<span className="mono">{summary.overdue}</span>} hint={summary.overdue ? t('overview.overdueHintNeedsAttention') : t('overview.overdueHintOnSchedule')} tone={summary.overdue ? 'danger' : undefined} />,
          <Stat key="focus" className="ov-stat ov-stat--focus" label={t('overview.focusToday')} value={<span className="mono">{formatDuration(focus.todayMs)}</span>} hint={`${plural(focus.todaySessions, { one: t('focus.sessionCountOne', { count: focus.todaySessions }), other: t('focus.sessionCountOther', { count: focus.todaySessions }) })} · ${t('overview.streakDays', { count: focus.streak })}`} />,
          <Stat key="rate" className="ov-stat ov-stat--rate" label={t('overview.completionRate')} value={<span className="mono">{summary.completionRate == null ? '—' : `${summary.completionRate}%`}</span>} hint={`${summary.done}/${summary.total} ${t('overview.tasksCompleted')}`} tone="accent" />,
        ].map((el, i) => (
          <div role="listitem" key={i} style={{ ['--i' as string]: i + 2 }}>
            {el}
          </div>
        ))}
      </div>

      {isEmpty && (
        <section className="welcome panel ov-panel" aria-labelledby="welcome-title">
          <div className="welcome__body">
            <Rocket size={22} aria-hidden className="welcome__icon" />
            <div>
              <h2 id="welcome-title" className="panel__title">
                {t('overview.welcomeTitle')}
              </h2>
              <p className="muted">
                {t('overview.welcomeBody')}
              </p>
            </div>
          </div>
          <div className="welcome__actions">
            <button className="btn btn--primary ov-btn-primary" onClick={() => ui.openTask()}>
              <Plus size={16} /> {t('overview.firstTask')}
            </button>
            <button className="btn btn--ghost ov-btn-glass" onClick={() => ui.openProject(undefined, true)}>
              <FolderKanban size={16} /> {t('overview.newProject')}
            </button>
            <button className="btn btn--ghost ov-btn-glass" onClick={loadSample} data-testid="load-sample">
              <Sparkles size={16} /> {t('overview.loadSample')}
            </button>
          </div>
        </section>
      )}

      <div className="grid grid--overview">
        <Panel
          className="span-7 panel--today ov-panel"
          label={t('overview.queueToday')}
          title={t('overview.todaysTasks')}
          id="today"
          action={
            <a href="#/tasks" className="link-btn ov-pill-link">
              {t('overview.allTasks')} <ArrowRight size={14} />
            </a>
          }
        >
          <form className="quick-add" onSubmit={addQuick}>
            <Plus size={16} aria-hidden />
            <input className="quick-add__input" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder={t('shell.search.placeholder')} aria-label={t('shell.search.aria')} maxLength={300} />
          </form>
          {todayList.overdue.length === 0 && todayList.due.length === 0 ? (
            <EmptyState compact icon={<CheckSquare size={18} />} title={t('overview.nothingScheduled')} body={t('overview.tasksWithDueDate')} />
          ) : (
            <div className="today-lists">
              {todayList.overdue.length > 0 && (
                <>
                  <div className="list-label list-label--danger">{t('overview.overdueLabel', { count: todayList.overdue.length })}</div>
                  <ul className="tlist">
                    {todayList.overdue.slice(0, 5).map((t) => (
                      <TaskRow key={t.id} task={t} project={t.projectId ? projectMap.get(t.projectId) : undefined} compact />
                    ))}
                  </ul>
                </>
              )}
              {todayList.due.length > 0 && (
                <>
                  <div className="list-label">{t('overview.dueTodayLabel', { done: todayList.due.filter((t) => isDone(t)).length, total: todayList.due.length })}</div>
                  <ul className="tlist">
                    {todayList.due.map((t) => (
                      <TaskRow key={t.id} task={t} project={t.projectId ? projectMap.get(t.projectId) : undefined} compact />
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </Panel>

        <Panel className="span-5 panel--prod ov-panel" label={t('overview.telemetry7Days')} title={t('overview.productivity')} id="prod" action={<a href="#/insights" className="link-btn ov-pill-link">{t('nav.insights')} <ArrowRight size={14} /></a>}>
          <div className="prod-summary">
            <ProgressRing value={summary.completionRate} size={92} stroke={8} tone="mint" label={`${t('overview.completionRate')} ${summary.completionRate ?? 0}%`}>
              <span className="ring__big mono">{summary.completionRate == null ? '—' : `${summary.completionRate}%`}</span>
              <span className="ring__small">{t('overview.done')}</span>
            </ProgressRing>
            <dl className="prod-summary__stats">
              <div>
                <dt>{t('overview.tasksCompleted')}</dt>
                <dd className="mono">{week.completed}</dd>
              </div>
              <div>
                <dt>{t('overview.focusTime')}</dt>
                <dd className="mono">{formatDuration(week.focusMin * 60_000)}</dd>
              </div>
            </dl>
          </div>
          <ChartBoundary>
            <WeeklyRhythmChart
              data={week.bars}
              height={154}
              ariaLabel={t('overview.tasksCompletedInLast7Days')}
              emptyMessage={t('overview.completeTasksToSeeRhythm')}
            />
          </ChartBoundary>
        </Panel>

        <Panel className="span-4 ov-panel" label={t('overview.fleet')} title={t('overview.activeProjects')} id="projects" action={<a href="#/projects" className="link-btn ov-pill-link">{t('overview.allTasks')} <ArrowRight size={14} /></a>}>
          {projects.length === 0 ? (
            <EmptyState compact icon={<FolderKanban size={18} />} title={t('overview.noActiveProjects')} action={<button className="btn btn--ghost btn--sm ov-btn-glass" onClick={() => ui.openProject(undefined, true)}><Plus size={14} /> {t('overview.newProject')}</button>} />
          ) : (
            <ul className="mini-list">
              {projects.map(({ p, prog }) => (
                <li key={p.id}>
                  <a href={`#/projects/${p.id}`} className="mini-proj">
                    <div className="mini-proj__top">
                      <span className="mini-proj__name">{p.name}</span>
                      <span className="mono mini-proj__pct">{prog.percent == null ? '—' : `${prog.percent}%`}</span>
                    </div>
                    <ProgressBar value={prog.percent} thin label={`${p.name} progress`} />
                    <div className="mini-proj__meta">
                      <span>
                        {prog.done}/{prog.total} {plural(prog.total, { one: t('overview.taskCount', { count: prog.total }).replace(/\{\{count\}\}/g, ''), other: t('overview.taskCount_plural', { count: prog.total }).replace(/\{\{count\}\}/g, '') })}
                      </span>
                      {p.deadline && <span className={cx(p.deadline < today && 'text-danger')}>{relativeDue(p.deadline, today)}</span>}
                    </div>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="span-4 ov-panel" label={t('overview.trajectory')} title={t('overview.goals')} id="goals" action={<a href="#/goals" className="link-btn ov-pill-link">{t('overview.allTasks')} <ArrowRight size={14} /></a>}>
          {goals.length === 0 ? (
            <EmptyState compact icon={<Target size={18} />} title={data.goals.length ? t('overview.allGoalsAchieved') : t('overview.noGoalsYet')} action={<button className="btn btn--ghost btn--sm ov-btn-glass" onClick={() => ui.openGoal()}><Plus size={14} /> {t('overview.newGoal')}</button>} />
          ) : (
            <ul className="mini-goals">
              {goals.map((g) => {
                const pctv = goalPercent(g);
                const st = goalStatus(g, today);
                return (
                  <li key={g.id}>
                    <ProgressRing value={pctv} size={46} stroke={4} tone={st === 'behind' || st === 'overdue' ? 'danger' : st === 'at_risk' ? 'warn' : 'accent'}>
                      <span className="mono ring__xs">{pctv}</span>
                    </ProgressRing>
                    <div className="mini-goals__text">
                      <span className="mini-goals__title">{g.title}</span>
                      <span className="mini-goals__meta mono">
                        {g.current}/{g.target} {g.unit}
                      </span>
                    </div>
                    <GoalStatusPill status={st} />
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel className="span-4 ov-panel" label={t('overview.horizon14Days')} title={t('overview.upcomingDeadlines')} id="deadlines">
          {deadlines.length === 0 ? (
            <EmptyState compact icon={<CalendarClock size={18} />} title={t('overview.noDeadlines')} />
          ) : (
            <ol className="timeline">
              {deadlines.map((d) => (
                <li key={`${d.kind}-${d.id}`} className={cx('timeline__item', d.days < 0 && 'is-overdue', d.days === 0 && 'is-today')}>
                    <span className="timeline__date mono">
                      <strong>{formatKey(d.date, { day: '2-digit' })}</strong>
                      {formatDate(fromKey(d.date), { month: 'short' }).toUpperCase()}
                    </span>
                  <span className="timeline__body">
                    <a href={d.kind === 'project' ? `#/projects/${d.id}` : d.kind === 'goal' ? '#/goals' : '#/tasks'} className="timeline__title">
                      {d.title}
                    </a>
                    <span className="timeline__meta">
                      <span className={`kind kind--${d.kind}`}>{t(`overview.kind${d.kind.charAt(0).toUpperCase()}${d.kind.slice(1)}`)}</span> {relativeDue(d.date, today)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel className="span-5 ov-panel" label={t('overview.archive')} title={t('overview.recentNotes')} id="notes" action={<a href="#/notes" className="link-btn ov-pill-link">{t('overview.allTasks')} <ArrowRight size={14} /></a>}>
          {notes.length === 0 ? (
            <EmptyState
              compact
              icon={<NotebookPen size={18} />}
              title={t('overview.noNotesYet')}
              action={
                <button
                  className="btn btn--ghost btn--sm ov-btn-glass"
                  onClick={() => {
                    const n = actions.addNote();
                    navigate('notes', n.id);
                  }}
                >
                  <Plus size={14} /> {t('overview.newNote')}
                </button>
              }
            />
          ) : (
            <ul className="note-cards">
              {notes.map((n) => (
                <li key={n.id}>
                  <a href={`#/notes/${n.id}`} className="note-card">
                    <span className="note-card__title">
                      {n.pinned && <Pin size={12} aria-label={t('notes.pinned')} />} {n.title || t('overview.untitledNote')}
                    </span>
                    <span className="note-card__excerpt">{n.content.replace(/[#*`[\]-]/g, '').slice(0, 110) || t('overview.emptyNote')}</span>
                    <span className="note-card__time mono">{timeAgo(n.updatedAt)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="span-7 ov-panel" label={t('overview.recentActivity')} title={t('overview.recentActivity')} id="activity">
          {activity.length === 0 ? (
            <EmptyState compact title={t('overview.noActivityRecorded')} body={t('overview.activityLogged')} />
          ) : (
            <ol className="activity">
              {activity.map((a) => (
                <li key={a.id} className={`activity__item activity__item--${a.kind}`}>
                  <span className="activity__dot" aria-hidden />
                  <span className="activity__text">
                    <span className="activity__verb">{t(a.verb)}</span>
                    {a.label && <span className="activity__label"> {a.label}</span>}
                  </span>
                  <time className="activity__time mono" dateTime={new Date(a.at).toISOString()}>
                    {timeAgo(a.at)}
                  </time>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        {/* Performance Markets v3.0 — Premium Trading Terminal */}
        <section className="performance-markets span-12" aria-labelledby="perf-title">
          <div className="performance-markets__head">
            <div>
              <div className="eyebrow">
                <span className="eyebrow__dot" aria-hidden />
                02 · {t('overview.performance.title')}
              </div>
              <h2 id="perf-title" className="page-title page-title--sm">
                {t('overview.performance.title')}
              </h2>
            </div>
            <div className="performance-markets__period" role="group" aria-label={t('overview.performance.period')}>
              {PERIOD_OPTIONS.map((p) => (
                <button
                  key={p.key}
                  className={cx('seg__opt', perfPeriod === p.key && 'is-active')}
                  onClick={() => setPerfPeriod(p.key)}
                  aria-pressed={perfPeriod === p.key}
                >
                  {p.key === '1Y' ? t('overview.performance.period1Y') : p.label}
                </button>
              ))}
            </div>
          </div>

          {hasAnyRealData ? (
            <>
              <div className="grid grid--performance">
                <PremiumChart
                  data={tasksChartData}
                  height={280}
                  tone="tasks"
                  ariaLabel={t('overview.performance.tasks')}
                  header={
                    <>
                      <div className="premium-chart__identity">
                        <span className="premium-chart__icon" aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M9 11l3 3L22 4" />
                            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                          </svg>
                        </span>
                        <span className="premium-chart__title">{t('overview.performance.tasks')}</span>
                      </div>
                      <div className="premium-chart__metric-row">
                        <span className="premium-chart__metric-label">{t('overview.performance.tasksScore')}</span>
                        <span className="premium-chart__period-info">
                          {derivedHistory.tasks.points.filter((p) => p.isRealObservation).length} {t('overview.performance.realObservationsShort')}
                          {derivedHistory.tasks.firstRealDate && (
                            <> · {t('overview.performance.from')} {derivedHistory.tasks.firstRealDate}</>
                          )}
                        </span>
                      </div>
                    </>
                  }
                  metricValue={tasksPerf.score}
                  metricChange={tasksChartData.length >= 2 ? tasksChartData[tasksChartData.length - 1].value - tasksChartData[0].value : null}
                  period={perfPeriod}
                  onPeriodChange={setPerfPeriod}
                  showPeriodSelector={false}
                  showGaps={true}
                  gapRanges={derivedHistory.tasks.gapRanges}
                  firstRealDate={derivedHistory.tasks.firstRealDate}
                  lastRealDate={derivedHistory.tasks.lastRealDate}
                  emptyMessage={t('overview.performance.noHistory')}
                />
                <PremiumChart
                  data={projectsChartData}
                  height={280}
                  tone="projects"
                  ariaLabel={t('overview.performance.projects')}
                  header={
                    <>
                      <div className="premium-chart__identity">
                        <span className="premium-chart__icon" aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="2" y="3" width="20" height="14" rx="2" />
                            <path d="M8 21h8" />
                            <path d="M12 17v4" />
                          </svg>
                        </span>
                        <span className="premium-chart__title">{t('overview.performance.projects')}</span>
                      </div>
                      <div className="premium-chart__metric-row">
                        <span className="premium-chart__metric-label">{t('overview.performance.projectsScore')}</span>
                        <span className="premium-chart__period-info">
                          {derivedHistory.projects.points.filter((p) => p.isRealObservation).length} {t('overview.performance.realObservationsShort')}
                          {derivedHistory.projects.firstRealDate && (
                            <> · {t('overview.performance.from')} {derivedHistory.projects.firstRealDate}</>
                          )}
                        </span>
                      </div>
                    </>
                  }
                  metricValue={projectsPerf.score}
                  metricChange={projectsChartData.length >= 2 ? projectsChartData[projectsChartData.length - 1].value - projectsChartData[0].value : null}
                  period={perfPeriod}
                  onPeriodChange={setPerfPeriod}
                  showPeriodSelector={false}
                  showGaps={true}
                  gapRanges={derivedHistory.projects.gapRanges}
                  firstRealDate={derivedHistory.projects.firstRealDate}
                  lastRealDate={derivedHistory.projects.lastRealDate}
                  emptyMessage={t('overview.performance.noHistory')}
                />
                <PremiumChart
                  data={goalsChartData}
                  height={280}
                  tone="goals"
                  ariaLabel={t('overview.performance.goals')}
                  header={
                    <>
                      <div className="premium-chart__identity">
                        <span className="premium-chart__icon" aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                          </svg>
                        </span>
                        <span className="premium-chart__title">{t('overview.performance.goals')}</span>
                      </div>
                      <div className="premium-chart__metric-row">
                        <span className="premium-chart__metric-label">{t('overview.performance.goalsScore')}</span>
                        <span className="premium-chart__period-info">
                          {derivedHistory.goals.points.filter((p) => p.isRealObservation).length} {t('overview.performance.realObservationsShort')}
                          {derivedHistory.goals.firstRealDate && (
                            <> · {t('overview.performance.from')} {derivedHistory.goals.firstRealDate}</>
                          )}
                        </span>
                      </div>
                    </>
                  }
                  metricValue={goalsPerf.score}
                  metricChange={goalsChartData.length >= 2 ? goalsChartData[goalsChartData.length - 1].value - goalsChartData[0].value : null}
                  period={perfPeriod}
                  onPeriodChange={setPerfPeriod}
                  showPeriodSelector={false}
                  showGaps={true}
                  gapRanges={derivedHistory.goals.gapRanges}
                  firstRealDate={derivedHistory.goals.firstRealDate}
                  lastRealDate={derivedHistory.goals.lastRealDate}
                  emptyMessage={t('overview.performance.noHistory')}
                />
                <PremiumChart
                  data={overallChartData}
                  height={280}
                  tone="overall"
                  ariaLabel={t('overview.performance.overall')}
                  header={
                    <>
                      <div className="premium-chart__identity">
                        <span className="premium-chart__icon" aria-hidden>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M12 2L2 7l10 5 10-5-10-5z" />
                            <path d="M2 17l10 5 10-5" />
                            <path d="M2 12l10 5 10-5" />
                          </svg>
                        </span>
                        <span className="premium-chart__title">{t('overview.performance.overall')}</span>
                      </div>
                      <div className="premium-chart__metric-row">
                        <span className="premium-chart__metric-label">{t('overview.performance.overallScore')}</span>
                        <span className="premium-chart__period-info">
                          {derivedHistory.overall.points.filter((p) => p.isRealObservation).length} {t('overview.performance.realObservationsShort')}
                          {derivedHistory.overall.firstRealDate && (
                            <> · {t('overview.performance.from')} {derivedHistory.overall.firstRealDate}</>
                          )}
                        </span>
                      </div>
                    </>
                  }
                  metricValue={overallPerf.score}
                  metricChange={overallChartData.length >= 2 ? overallChartData[overallChartData.length - 1].value - overallChartData[0].value : null}
                  period={perfPeriod}
                  onPeriodChange={setPerfPeriod}
                  showPeriodSelector={false}
                  showGaps={true}
                  gapRanges={derivedHistory.overall.gapRanges}
                  firstRealDate={derivedHistory.overall.firstRealDate}
                  lastRealDate={derivedHistory.overall.lastRealDate}
                  emptyMessage={overallPerf.dimensionsAvailable < 3 ? t('overview.performance.insufficientDimensions', { count: overallPerf.dimensionsAvailable }) : t('overview.performance.noHistory')}
                />
              </div>

              {/* Summary Cards - Complementary information */}
              <div className="performance-markets__summary premium-summary">
                <div className="premium-summary__card premium-summary__card--tasks">
                  <div className="premium-summary__header">
                    <span className="premium-summary__icon" aria-hidden>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M9 11l3 3L22 4" />
                        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                      </svg>
                    </span>
                    <div>
                      <span className="premium-summary__label">{t('overview.performance.tasks')}</span>
                    </div>
                  </div>
                  <div className="premium-summary__details">
                    <span>{tasksPerf.completed} {t('overview.performance.of')} {tasksPerf.total} {t('overview.performance.completed')}</span>
                    <span>{tasksPerf.inProgress} {t('overview.performance.inProgress')}</span>
                    <span>{tasksPerf.open - tasksPerf.inProgress} {t('overview.performance.pending')}</span>
                  </div>
                </div>
                <div className="premium-summary__card premium-summary__card--projects">
                  <div className="premium-summary__header">
                    <span className="premium-summary__icon" aria-hidden>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="2" y="3" width="20" height="14" rx="2" />
                        <path d="M8 21h8" />
                        <path d="M12 17v4" />
                      </svg>
                    </span>
                    <div>
                      <span className="premium-summary__label">{t('overview.performance.projects')}</span>
                    </div>
                  </div>
                  <div className="premium-summary__details">
                    {data.projects.filter(p => !p.archived && p.status !== 'completed').map((p) => {
                      const prog = data.tasks.filter(t => t.projectId === p.id);
                      const done = prog.filter(t => t.status === 'done').length;
                      const total = prog.length;
                      return (
                        <span key={p.id}>{p.name}: {done}/{total} {t('overview.performance.tasksCompleted')}</span>
                      );
                    })}
                    {data.projects.filter(p => !p.archived && p.status !== 'completed').length === 0 && (
                      <span>{t('overview.noActiveProjects')}</span>
                    )}
                  </div>
                </div>
                <div className="premium-summary__card premium-summary__card--goals">
                  <div className="premium-summary__header">
                    <span className="premium-summary__icon" aria-hidden>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                      </svg>
                    </span>
                    <div>
                      <span className="premium-summary__label">{t('overview.performance.goals')}</span>
                    </div>
                  </div>
                  <div className="premium-summary__details">
                    {data.goals.map((g) => (
                      <span key={g.id}>{g.title}: {g.current}/{g.target} {g.unit} ({g.current >= g.target ? t('overview.performance.completed') : Math.round((g.current/g.target)*100)}%)</span>
                    ))}
                    {data.goals.length === 0 && (
                      <span>{t('overview.noGoalsYet')}</span>
                    )}
                  </div>
                </div>
                <div className="premium-summary__card premium-summary__card--overall">
                  <div className="premium-summary__header">
                    <span className="premium-summary__icon" aria-hidden>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 2L2 7l10 5 10-5-10-5z" />
                        <path d="M2 17l10 5 10-5" />
                        <path d="M2 12l10 5 10-5" />
                      </svg>
                    </span>
                    <div>
                      <span className="premium-summary__label">{t('overview.performance.overall')}</span>
                    </div>
                  </div>
                  <div className="premium-summary__details">
                    <span>{overallPerf.dimensionsAvailable} {t('overview.performance.dimensionsAvailable')} {t('overview.performance.inAverage')}</span>
                    {overallPerf.tasksScore != null && (
                      <span>{t('overview.performance.tasksShort')}: {overallPerf.tasksScore}%</span>
                    )}
                    {overallPerf.projectsScore != null && (
                      <span>{t('overview.performance.projectsShort')}: {overallPerf.projectsScore}%</span>
                    )}
                    {overallPerf.goalsScore != null && (
                      <span>{t('overview.performance.goalsShort')}: {overallPerf.goalsScore}%</span>
                    )}
                  </div>
                </div>
              </div>

              {trackingSince && (
                <p className="performance-markets__since mono premium-tracking-since">
                  {t('overview.performance.trackingSince', { date: formatDate(fromKey(trackingSince), { year: 'numeric', month: 'long', day: 'numeric' }) })}
                </p>
              )}
            </>
          ) : (
            <div className="empty empty--compact premium-empty-state" style={{ gridColumn: '1 / -1' }}>
              <div className="premium-empty-state__icon" aria-hidden>
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 3v18h18" />
                  <path d="M7 16l4-4 4 4 6-6" />
                </svg>
              </div>
              <p>{t('overview.performance.noHistory')}</p>
              <p className="muted">{t('overview.performance.insufficientHistory')}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
