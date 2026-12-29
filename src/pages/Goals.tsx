import { useMemo, useState, type FormEvent } from 'react';
import { CalendarDays, Minus, Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { useStore } from '../data/store';
import { useUI } from '../components/UIContext';
import { useConfirm } from '../components/Confirm';
import { useToast } from '../components/Toast';
import { EmptyState, GoalStatusPill, PageHeader, ProgressRing, Segmented, Stat } from '../components/ui';
import { GoalTrendMiniChart } from '../charts/GoalTrendMiniChart';
import { goalPercent, goalStatus, type GoalStatus } from '../data/selectors';
import { diffDays, formatKey, toKey, todayKey } from '../lib/date';
import { clamp, cx } from '../lib/id';
import type { Goal } from '../data/types';
import { useLang } from '../lib/i18n';

const toneFor = (s: GoalStatus) => (s === 'completed' ? 'mint' : s === 'behind' || s === 'overdue' ? 'danger' : s === 'at_risk' ? 'warn' : 'accent');

function expectedPct(g: Goal, today: string): number | null {
  if (!g.targetDate) return null;
  const start = toKey(g.createdAt);
  const span = Math.max(1, diffDays(start, g.targetDate));
  return Math.round(clamp(diffDays(start, today) / span, 0, 1) * 100);
}

function GoalCard({ goal: g }: { goal: Goal }) {
  const { actions } = useStore();
  const ui = useUI();
  const confirm = useConfirm();
  const toast = useToast();
  const { t } = useLang();
  const today = todayKey();
  const pctv = goalPercent(g);
  const st = goalStatus(g, today);
  const expected = expectedPct(g, today);
  const [value, setValue] = useState('');
  const step = g.target >= 200 ? 10 : g.target >= 50 ? 5 : 1;
  const daysLeft = g.targetDate ? diffDays(today, g.targetDate) : null;

  const set = (v: number) => {
    const before = g.current < g.target;
    actions.setGoalProgress(g.id, v);
    if (before && v >= g.target) toast.success(t('focus.sessionComplete'));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(value);
    if (!value.trim() || !Number.isFinite(n) || n < 0) {
      toast.error(t('tasks.clearSearch'));
      return;
    }
    set(n);
    setValue('');
  };

  const remove = async () => {
    const r = await confirm({ title: t('goals.deleteThisGoal'), body: t('taskRow.deleteConfirmExtended', { title: g.title }), confirmLabel: t('projects.deleteProject'), tone: 'danger' });
    if (!r.ok) return;
    actions.deleteGoal(g.id);
    toast.success(t('projects.projectDeleted'));
  };

  return (
    <article className={cx('goal', `goal--${st}`)} aria-labelledby={`goal-${g.id}`}>
      <header className="goal__head">
        <ProgressRing value={pctv} size={92} stroke={7} tone={toneFor(st)} label={t('goals.progressRingLabel', { title: g.title, pct: pctv })}>
          <span className="ring__big mono">{pctv}%</span>
        </ProgressRing>
        <div className="goal__titles">
          <GoalStatusPill status={st} />
          <h2 className="goal__title" id={`goal-${g.id}`}>
            {g.title}
          </h2>
          <p className="goal__value mono">
            <strong>{g.current}</strong> / {g.target} {g.unit}
          </p>
        </div>
        <div className="goal__menu">
          <button className="icon-btn icon-btn--sm" onClick={() => ui.openGoal(g)} aria-label={t('row.editTask', { title: g.title })}>
            <Pencil size={14} />
          </button>
          <button className="icon-btn icon-btn--sm icon-btn--danger" onClick={remove} aria-label={t('row.delete', { title: g.title })}>
            <Trash2 size={14} />
          </button>
        </div>
      </header>
      {g.description && <p className="goal__desc">{g.description}</p>}

      <div className="goal__track" aria-hidden>
        <div className={`goal__fill goal__fill--${toneFor(st)}`} style={{ transform: `scaleX(${pctv / 100})` }} />
        {expected != null && st !== 'completed' && <div className="goal__pace" style={{ left: `${expected}%` }} title={t('goals.expectedByToday', { pct: expected })} />}
      </div>
      <div className="goal__facts">
        <span>
          <CalendarDays size={13} aria-hidden />{' '}
          {g.targetDate ? (
            <>
              {formatKey(g.targetDate, { month: 'short', day: 'numeric', year: 'numeric' })}
              <span className={cx('muted', daysLeft != null && daysLeft < 0 && st !== 'completed' && 'text-danger')}>
                {' · '}
                {st === 'completed' ? t('projects.completed') : daysLeft! < 0 ? t('projects.daysLate', { days: -daysLeft! }) : daysLeft === 0 ? t('date.today') : t('projects.daysRemaining', { days: daysLeft! })}
              </span>
            </>
          ) : (
            t('projects.notSet')
          )}
        </span>
        {expected != null && st !== 'completed' && <span className="muted">{t('projects.progress')} {expected}%</span>}
      </div>

      <div className="goal__update">
        <div className="stepper" role="group" aria-label={t('goals.adjustProgress', { title: g.title })}>
          <button className="icon-btn" onClick={() => set(Math.max(0, g.current - step))} disabled={g.current <= 0} aria-label={t('goals.decreaseBy', { step })}>
            <Minus size={15} />
          </button>
          <span className="stepper__val mono" aria-live="polite">
            {g.current}
          </span>
          <button className="icon-btn" onClick={() => set(g.current + step)} aria-label={t('goals.increaseBy', { step })}>
            <Plus size={15} />
          </button>
        </div>
        <form className="goal__set" onSubmit={submit}>
          <input className="input input--sm" type="number" step="any" min={0} inputMode="decimal" placeholder={t('goals.valuePlaceholder')} value={value} onChange={(e) => setValue(e.target.value)} aria-label={t('goals.setProgressValue', { title: g.title })} />
          <button className="btn btn--ghost btn--sm" type="submit">
            {t('projects.log')}
          </button>
        </form>
      </div>
      <GoalTrendMiniChart goal={g} />
    </article>
  );
}

type Filter = 'active' | 'completed' | 'all';

export default function Goals() {
  const { data } = useStore();
  const ui = useUI();
  const { t } = useLang();
  const [filter, setFilter] = useState<Filter>('active');
  const today = todayKey();

  const stats = useMemo(() => {
    const statuses = data.goals.map((g) => goalStatus(g, today));
    return {
      total: data.goals.length,
      completed: statuses.filter((s) => s === 'completed').length,
      onTrack: statuses.filter((s) => s === 'on_track').length,
      needsAttention: statuses.filter((s) => s === 'at_risk' || s === 'behind' || s === 'overdue').length,
      avg: data.goals.length ? Math.round(data.goals.reduce((a, g) => a + goalPercent(g), 0) / data.goals.length) : null,
    };
  }, [data.goals, today]);

  const list = useMemo(
    () =>
      data.goals
        .filter((g) => (filter === 'all' ? true : filter === 'completed' ? g.current >= g.target : g.current < g.target))
        .sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || b.updatedAt - a.updatedAt),
    [data.goals, filter],
  );

  return (
    <div className="page page--goals">
      <PageHeader
        code={`05 · ${t('pages.goals.title')}`}
        title={t('pages.goals.title')}
        subtitle={t('goals.subtitle')}
        actions={
          <button className="btn btn--primary" onClick={() => ui.openGoal()}>
            <Plus size={16} strokeWidth={2.4} /> {t('goals.newGoal')}
          </button>
        }
      />
      {data.goals.length > 0 && (
        <div className="telemetry telemetry--4">
          <Stat label={t('pages.goals.title')} value={<span className="mono">{stats.total}</span>} hint={t('goals.activeCount', { count: stats.total - stats.completed })} tone="accent" />
          <Stat label={t('goals.completed')} value={<span className="mono">{stats.completed}</span>} hint={t('goals.completedOfTotal', { done: stats.completed, total: stats.total })} tone="mint" />
          <Stat className={cx(stats.needsAttention > 0 && 'ov-stat--alert')} label={t('projects.inProgress')} value={<span className="mono">{stats.onTrack}</span>} hint={stats.needsAttention ? t('goals.needAttention', { count: stats.needsAttention }) : t('goals.noAttention')} tone={stats.needsAttention ? 'danger' : 'accent'} />
          <Stat label={t('projects.progress')} value={<span className="mono">{stats.avg == null ? '—' : `${stats.avg}%`}</span>} tone="accent" />
        </div>
      )}
      {data.goals.length > 0 && (
        <div className="toolbar">
          <Segmented<Filter> size="sm" label={t('projects.taskFilter')} value={filter} onChange={setFilter} options={[{ value: 'active', label: t('tasks.open') }, { value: 'completed', label: t('tasks.done') }, { value: 'all', label: t('tasks.all') }]} />
        </div>
      )}
      {data.goals.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<Target size={22} />} title={t('goals.noGoalsYet')} body={t('goals.setFirstGoal')} action={<button className="btn btn--primary" onClick={() => ui.openGoal()}> <Plus size={16} /> {t('goals.setFirstGoal')}</button>} />
        </div>
      ) : list.length === 0 ? (
        <div className="panel">
          <EmptyState compact title={filter === 'completed' ? t('goals.noGoalsAchievedYet') : t('goals.everyGoalAchieved')} />
        </div>
      ) : (
        <div className="goal-grid stagger">
          {list.map((g, i) => (
            <div key={g.id} style={{ ['--i' as string]: i }}>
              <GoalCard goal={g} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
