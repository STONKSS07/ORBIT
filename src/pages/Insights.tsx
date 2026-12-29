import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { PageHeader, Panel, ProgressBar, Segmented, Stat } from '../components/ui';
import { AreaChart, BarChart, ChartBoundary, ChartEmpty, Donut, Heatmap, type Datum } from '../charts/charts';
import { activityHeat, completedPerDay, focusPerDay, isDone, priorityDistribution, projectProgress, taskSummary } from '../data/selectors';
import { formatDuration, formatKey, todayKey, weekdayShort, toKey } from '../lib/date';
import { pct } from '../lib/id';
import { useLang } from '../lib/i18n';

type Range = '7' | '14' | '30' | '90';

function toDatum(days: { key: string; value: number }[], range: number): Datum[] {
  return days.map((d) => ({
    key: d.key,
    label: range <= 7 ? weekdayShort(d.key) : formatKey(d.key, { day: 'numeric', month: range > 30 ? 'short' : undefined }),
    title: formatKey(d.key, { weekday: 'short', month: 'short', day: 'numeric' }),
    value: d.value,
  }));
}

export default function Insights() {
  const { data } = useStore();
  const { t } = useLang();
  const [range, setRange] = useState<Range>('14');
  const [prioScope, setPrioScope] = useState<'open' | 'all'>('all');
  const n = Number(range);
  const today = todayKey();

  const m = useMemo(() => {
    const completed = completedPerDay(data.tasks, n, today);
    const focus = focusPerDay(data.focusSessions, n, today);
    const keys = new Set(completed.map((d) => d.key));
    const sessionsInRange = data.focusSessions.filter((s) => s.mode === 'focus' && keys.has(toKey(s.completedAt)));
    const createdInRange = data.tasks.filter((t) => keys.has(toKey(t.createdAt))).length;
    const doneInRange = completed.reduce((a, d) => a + d.value, 0);
    const focusMin = focus.reduce((a, d) => a + d.value, 0);
    const activeFocusDays = focus.filter((d) => d.value > 0).length;
    const best = completed.reduce((b, d) => (d.value > b.value ? d : b), { key: '', value: 0 });
    return { completed, focus, sessionsInRange, createdInRange, doneInRange, focusMin, activeFocusDays, best };
  }, [data.tasks, data.focusSessions, n, today]);

  const summary = useMemo(() => taskSummary(data.tasks, today), [data.tasks, today]);
  const prio = useMemo(() => priorityDistribution(data.tasks), [data.tasks]);
  const projects = useMemo(
    () =>
      data.projects
        .filter((p) => !p.archived)
        .map((p) => ({ p, prog: projectProgress(p.id, data.tasks, today) }))
        .sort((a, b) => (b.prog.percent ?? -1) - (a.prog.percent ?? -1)),
    [data.projects, data.tasks, today],
  );
  const heat = useMemo(() => activityHeat(data, 18, today), [data, today]);
  const heatTotal = heat.reduce((a, d) => a + d.value, 0);

  const prioSegments = [
    { label: t('labels.priority.high'), value: prioScope === 'open' ? prio.high.open : prio.high.open + prio.high.done, color: 'var(--danger)' },
    { label: t('labels.priority.medium'), value: prioScope === 'open' ? prio.medium.open : prio.medium.open + prio.medium.done, color: 'var(--warn)' },
    { label: t('labels.priority.low'), value: prioScope === 'open' ? prio.low.open : prio.low.open + prio.low.done, color: 'var(--text-3)' },
  ];
  const prioTotal = prioSegments.reduce((a, s) => a + s.value, 0);
  const statusSegments = [
    { label: t('goals.completed'), value: summary.done, color: 'var(--mint)' },
    { label: t('projects.inProgress'), value: summary.inProgress, color: 'var(--accent)' },
    { label: t('labels.taskStatus.todo'), value: data.tasks.filter((t) => t.status === 'todo').length, color: 'var(--surface-4)' },
  ];

  return (
    <div className="page page--insights">
      <PageHeader
        code={t('insights.pageCode')}
        title={t('pages.insights.title')}
        subtitle={t('insights.subtitle')}
        actions={<Segmented<Range> label={t('insights.timeRange')} value={range} onChange={setRange} options={[{ value: '7', label: t('insights.range7d') }, { value: '14', label: t('insights.range14d') }, { value: '30', label: t('insights.range30d') }, { value: '90', label: t('insights.range90d') }]} />}
      />

      <div className="telemetry telemetry--5">
        <Stat label={t('insights.completed', { n })} value={<span className="mono">{m.doneInRange}</span>} hint={`${m.createdInRange} ${t('insights.created')}`} tone="mint" />
        <Stat label={t('insights.completionRate')} value={<span className="mono">{summary.completionRate == null ? '—' : `${summary.completionRate}%`}</span>} hint={`${summary.done}/${summary.total} ${t('insights.allTasks')}`} tone="accent" />
        <Stat label={t('insights.focusTime', { n })} value={<span className="mono">{formatDuration(m.focusMin * 60_000)}</span>} hint={`${m.sessionsInRange.length} ${t('insights.sessions')}`} tone="accent" />
        <Stat label={t('insights.focusAvg')} value={<span className="mono">{m.activeFocusDays ? formatDuration((m.focusMin / m.activeFocusDays) * 60_000) : '—'}</span>} hint={`${m.activeFocusDays} ${m.activeFocusDays === 1 ? t('insights.activeDays') : t('insights.activeDays_plural')}`} tone="mint" />
        <Stat label={t('insights.bestDay')} value={<span className="mono">{m.best.value || '—'}</span>} hint={m.best.value ? formatKey(m.best.key, { weekday: 'short', month: 'short', day: 'numeric' }) : t('insights.noCompletions')} tone="accent" />
      </div>

      <div className="grid grid--insights">
        <Panel className="span-8" label={t('insights.tasksCompleted', { n })} title={t('insights.tasksCompletedOverTime')}>
          <ChartBoundary>
            {m.doneInRange === 0 ? (
              <ChartEmpty message={t('insights.noTasksCompleted', { n })} height={200} />
            ) : (
              <BarChart data={toDatum(m.completed, n)} height={220} tone="mint" ariaLabel={t('insights.tasksCompletedPerDay', { n })} />
            )}
          </ChartBoundary>
        </Panel>

        <Panel className="span-4" label={t('insights.taskRatio')} title={t('insights.taskCompletionTitle')}>
          <ChartBoundary>
            {summary.total === 0 ? (
              <ChartEmpty message={t('tasks.noTasksYet')} height={200} />
            ) : (
              <Donut
                segments={statusSegments}
                ariaLabel={t('insights.taskStatus', { done: summary.done, inProgress: summary.inProgress })}
                center={
                  <>
                    <span className="ring__big mono">{summary.completionRate}%</span>
                    <span className="ring__small">{t('insights.complete')}</span>
                  </>
                }
              />
            )}
          </ChartBoundary>
        </Panel>

        <Panel className="span-8" label={t('insights.focusTimeByDay', { n })} title={t('insights.focusTimeByDayTitle')}>
          <ChartBoundary>
            {m.focusMin === 0 ? (
              <ChartEmpty message={t('insights.noFocusSessions', { n })} height={200} />
            ) : (
               <AreaChart data={toDatum(m.focus, n)} height={220} format={(v) => `${v}${t('insights.minutesAbbr')}`} ariaLabel={t('insights.focusMinutesPerDayAria', { n })} />
            )}
          </ChartBoundary>
        </Panel>

        <Panel
          className="span-4"
          label={t('insights.priorityDistribution')}
          title={t('insights.tasksByPriorityTitle')}
          action={<Segmented<'open' | 'all'> size="sm" label={t('insights.priorityScope')} value={prioScope} onChange={setPrioScope} options={[{ value: 'all', label: t('insights.all') }, { value: 'open', label: t('insights.open') }]} />}
        >
          <ChartBoundary>
            {prioTotal === 0 ? (
              <ChartEmpty message={prioScope === 'open' ? t('tasks.noTasksYet') : t('tasks.noTasksYet')} height={200} />
            ) : (
              <Donut
                segments={prioSegments}
                ariaLabel={t('insights.taskDistributionByPriority')}
                center={
                  <>
                    <span className="ring__big mono">{prioTotal}</span>
                    <span className="ring__small">{prioScope === 'open' ? t('insights.open') : t('insights.all')}</span>
                  </>
                }
              />
            )}
          </ChartBoundary>
        </Panel>

        <Panel className="span-6" label={t('overview.fleet')} title={t('insights.projectProgressTitle')}>
          {projects.length === 0 ? (
            <ChartEmpty message={t('projects.noProjectsYet')} height={160} />
          ) : (
            <ul className="hbars">
              {projects.map(({ p, prog }) => (
                <li key={p.id}>
                  <a href={`#/projects/${p.id}`} className="hbars__row">
                    <span className="hbars__name">{p.name}</span>
                    <span className="hbars__val mono">{prog.percent == null ? t('insights.noTasks') : `${prog.percent}%`}</span>
                    <ProgressBar value={prog.percent} tone={prog.percent === 100 ? 'mint' : 'accent'} label={t('insights.progress', { name: p.name })} />
                    <span className="hbars__meta">
                      {prog.done}/{prog.total} {t('insights.tasks')}{prog.overdue ? ` · ${t('insights.tasksOverdue', { done: prog.done, total: prog.total, overdue: prog.overdue })}` : ''}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="span-6" label={t('insights.activity')} title={t('insights.consistency')}>
          {heatTotal === 0 ? (
            <ChartEmpty message={t('insights.noActivity')} height={160} />
          ) : (
            <>
               <Heatmap days={heat} ariaLabel={t('insights.activityHeatmap', { total: heatTotal })} describe={(k, v) => `${formatKey(k, { weekday: 'short', month: 'short', day: 'numeric' })}${t('chart.tooltipSeparator')} ${v} ${v === 1 ? t('insights.activeDays') : t('insights.activeDays_plural')}`} />
              <p className="footnote">
                {t('insights.completedTasksAndFocusSessions', { count: heatTotal })} · {pct(heat.filter((d) => d.value > 0).length, heat.length)}% {t('insights.ofDaysActive')}
              </p>
            </>
          )}
        </Panel>
      </div>
      {data.tasks.some((t) => isDone(t) && !t.completedAt) && <p className="footnote">{t('insights.importedTasksNote')}</p>}
    </div>
  );
}
