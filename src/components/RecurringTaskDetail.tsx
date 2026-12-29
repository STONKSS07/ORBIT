import { useMemo, useState } from 'react';
import { Calendar, Flame, Award, TrendingUp, TrendingDown, Minus, Pause, Play, Archive, RotateCcw, X, Trash2 } from 'lucide-react';
import { useUI } from './UIContext';
import { useStore } from '../data/store';
import { EmptyState, Stat } from './ui';
import { getTodaysOccurrence, getOccurrencesInRange, getCompletionRate, getCurrentStreak, getBestStreak, getTotalCompleted, getTotalFailed, getTrend, getConsistencyChartData, getNextOccurrence } from '../data/selectors';
import { AreaChart, ChartBoundary } from '../charts/charts';
import { useLang } from '../lib/i18n';
import { formatDateTime, formatKey, relativeDue, todayKey, addDays } from '../lib/date';
import { cx } from '../lib/id';
import { useDeleteRecurringTask } from './TaskRow';

/** Maximum number of characters shown in the description preview. */
const DESCRIPTION_PREVIEW_LIMIT = 180;

/** Truncate text at the nearest word boundary before or at the limit. */
function truncateAtWordBoundary(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace === -1) return cut;
  return text.slice(0, lastSpace);
}

interface RecurringTaskDetailProps {
  taskId: string;
  onClose: () => void;
}

export function RecurringTaskDetail({ taskId, onClose }: RecurringTaskDetailProps) {
  const ui = useUI();
  const { data, actions } = useStore();
  const { t } = useLang();
  const deleteRecurring = useDeleteRecurringTask();
  const today = todayKey();
  const [activeTab, setActiveTab] = useState<'today' | 'history' | 'performance'>('today');
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);

  const task = data.recurringTasks.find((rt) => rt.id === taskId);

  const todaysOccurrence = useMemo(() => task ? getTodaysOccurrence(task, today) : null, [task, today]);
  const nextOccurrence = useMemo(() => task ? getNextOccurrence(task, addDays(today, 1)) : null, [task]);
  const history = useMemo(() => task ? getOccurrencesInRange(task, task.startDate, today) : [], [task, today]);
  const completionRate = useMemo(() => task ? getCompletionRate(task, task.startDate, today) : null, [task, today]);
  const currentStreak = useMemo(() => task ? getCurrentStreak(task, today) : 0, [task, today]);
  const bestStreak = useMemo(() => task ? getBestStreak(task) : 0, [task]);
  const totalCompleted = useMemo(() => task ? getTotalCompleted(task) : 0, [task]);
  const totalFailed = useMemo(() => task ? getTotalFailed(task) : 0, [task]);
  const trend = useMemo(() => task ? getTrend(task, 30) : { direction: 'stable' as const, change: 0 }, [task]);
  const chartData = useMemo(() => task ? getConsistencyChartData(task, 30) : [], [task]);

  if (!task) return null;

  const freqLabels: Record<string, string> = {
    daily: t('recurring.freq.daily'),
    weekdays: t('recurring.freq.weekdays'),
    weekly: t('recurring.freq.weekly'),
    monthly: t('recurring.freq.monthly'),
    custom: t('recurring.freq.custom'),
  };

  const handleCompleteToday = () => {
    if (todaysOccurrence && todaysOccurrence.status === 'pending') {
      actions.updateOccurrence(task.id, today, 'completed');
    }
  };

  const handleFailToday = () => {
    if (todaysOccurrence && todaysOccurrence.status === 'pending') {
      actions.updateOccurrence(task.id, today, 'failed');
    }
  };

  const handleToggleStatus = () => {
    const nextStatus = task.status === 'active' ? 'paused' : task.status === 'paused' ? 'active' : 'active';
    actions.setRecurringStatus(task.id, nextStatus);
  };

  const handleArchive = () => {
    actions.setRecurringStatus(task.id, 'archived');
  };

  const handleUnarchive = () => {
    actions.setRecurringStatus(task.id, 'active');
  };

  const handleDelete = () => {
    deleteRecurring(task).then(() => onClose());
  };

  const handleEdit = () => {
    onClose();
    ui.openRecurring(task);
  };

  return (
    <div className="recurring-detail">
      <header className="recurring-detail__header">
        <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
          <X size={20} />
        </button>
        <div className="recurring-detail__title">
          <h2>{task.title}</h2>
          <div className="recurring-detail__meta">
            <span className={cx('badge', 'badge--recurring')}>
              <Calendar size={12} aria-hidden /> {t('recurring.badge.recurring')}
            </span>
            <span className="mono">{freqLabels[task.freq] ?? task.freq}</span>
            {task.status !== 'active' && (
              <span className={cx('badge', `badge--${task.status}`)}>{t(`recurring.status.${task.status}`)}</span>
            )}
          </div>
        </div>
        <div className="recurring-detail__actions">
          <button className="btn btn--ghost btn--sm" onClick={handleEdit}>
            <RotateCcw size={14} /> {t('common.edit')}
          </button>
          <button
            className="btn btn--ghost btn--sm btn--danger-text"
            onClick={(e) => { e.stopPropagation(); handleDelete(); }}
            aria-label={t('recurring.delete.confirm')}
          >
            <Trash2 size={14} /> {t('recurring.delete.confirm')}
          </button>
        </div>
      </header>

      <div className="recurring-detail__tabs" role="tablist">
        <button
          role="tab"
          aria-selected={activeTab === 'today'}
          className={cx('tab-btn', activeTab === 'today' && 'is-active')}
          onClick={() => setActiveTab('today')}
        >
          {t('recurring.todayOccurrence')}
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'history'}
          className={cx('tab-btn', activeTab === 'history' && 'is-active')}
          onClick={() => setActiveTab('history')}
        >
          {t('recurring.history')}
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'performance'}
          className={cx('tab-btn', activeTab === 'performance' && 'is-active')}
          onClick={() => setActiveTab('performance')}
        >
          {t('recurring.performance')}
        </button>
      </div>

      {/* Today's Occurrence */}
      {activeTab === 'today' && (
      <section className="recurring-detail__panel" aria-labelledby="today-heading">
        <h3 id="today-heading" className="panel__title">{t('recurring.todayOccurrence')}</h3>
        {todaysOccurrence ? (
          <div className={cx('occurrence-card', `occurrence-card--${todaysOccurrence.status}`)}>
            <div className="occurrence-card__status">
              <span className={cx('status-icon', `status-icon--${todaysOccurrence.status}`)}>
                {todaysOccurrence.status === 'completed' && <span className="check">✓</span>}
                {todaysOccurrence.status === 'failed' && <span className="cross">✕</span>}
                {todaysOccurrence.status === 'pending' && <span className="clock">○</span>}
              </span>
              <div>
                <p className="occurrence-card__state">{t(`recurring.occurrence.${todaysOccurrence.status}`)}</p>
                {todaysOccurrence.completedAt && (
                  <p className="occurrence-card__time mono">{t('recurring.history.completedAt')} {formatDateTime(todaysOccurrence.completedAt)}</p>
                )}
              </div>
            </div>
            {todaysOccurrence.status === 'pending' && (
              <div className="occurrence-card__actions">
                <button className="btn btn--primary btn--lg" onClick={handleCompleteToday}>
                  <span className="check">✓</span> {t('taskRow.markAsDone', { title: task.title })}
                </button>
                <button className="btn btn--danger btn--lg" onClick={handleFailToday}>
                  <span className="cross">✕</span> {t('recurring.occurrence.failed')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <EmptyState compact icon={<Calendar size={24} />} title={t('recurring.noHistory')} body={t('recurring.generateOccurrence')} action={<button className="btn btn--primary" onClick={handleCompleteToday}>{t('recurring.generateOccurrence')}</button>} />
        )}
        {nextOccurrence && (
          <div className="recurring-detail__next">
            <Calendar size={14} aria-hidden />
            <span>{t('recurring.nextOccurrence')}: <strong>{formatKey(nextOccurrence, { weekday: 'long', month: 'short', day: 'numeric' })}</strong> ({relativeDue(nextOccurrence, today)})</span>
          </div>
        )}
      </section>
      )}

      {/* History */}
      {activeTab === 'history' && (
      <section className="recurring-detail__panel" aria-labelledby="history-heading">
        <h3 id="history-heading" className="panel__title">{t('recurring.history')}</h3>
        {history.length === 0 ? (
          <EmptyState compact icon={<Calendar size={24} />} title={t('recurring.noHistory')} />
        ) : (
          <div className="history-table">
            <table>
              <thead>
                <tr>
                  <th>{t('recurring.history.date')}</th>
                  <th>{t('recurring.history.result')}</th>
                  <th>{t('recurring.history.completedAt')}</th>
                </tr>
              </thead>
              <tbody>
                {history.slice().reverse().map((o) => (
                  <tr key={o.date} className={cx('history-row', `history-row--${o.status}`)}>
                    <td>{formatKey(o.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</td>
                    <td>
                      <span className={cx('status-badge', `status-badge--${o.status}`)}>
                        {t(`recurring.occurrence.${o.status}`)}
                      </span>
                    </td>
                    <td className="mono">{o.completedAt ? formatDateTime(o.completedAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {/* Performance */}
      {activeTab === 'performance' && (
      <section className="recurring-detail__panel" aria-labelledby="performance-heading">
        <h3 id="performance-heading" className="panel__title">{t('recurring.performance')}</h3>
        <div className="recurring-detail__stats">
          <Stat label={t('recurring.completionRate')} value={<span className="mono">{completionRate == null ? '—' : `${completionRate}%`}</span>} />
          <Stat label={t('recurring.currentStreak')} value={<span className="mono"><Flame size={14} aria-hidden /> {currentStreak}</span>} hint={t('recurring.bestStreak', { count: bestStreak })} tone="mint" />
          <Stat label={t('recurring.totalCompleted')} value={<span className="mono">{totalCompleted}</span>} tone="mint" />
          <Stat label={t('recurring.totalFailed')} value={<span className="mono">{totalFailed}</span>} tone="danger" />
          <Stat label={t('recurring.trend')} value={
            <span className="mono">
              {trend.direction === 'improving' && <TrendingUp size={14} className="text-mint" />}
              {trend.direction === 'declining' && <TrendingDown size={14} className="text-danger" />}
              {trend.direction === 'stable' && <Minus size={14} />}
              {trend.change >= 0 ? '+' : ''}{trend.change.toFixed(1)}pp
            </span>
          } hint={t(`recurring.trend.${trend.direction}`)} />
        </div>

        <ChartBoundary>
          {chartData.length === 0 ? (
            <EmptyState compact icon={<Award size={24} />} title={t('recurring.performance.noData')} />
          ) : (
            <AreaChart
              data={chartData.map((d) => ({ key: d.key, label: d.label, value: d.value, title: d.title }))}
              height={200}
              ariaLabel={t('recurring.performance.chartAria')}
              tone="mint"
            />
          )}
        </ChartBoundary>

        <div className="recurring-detail__period-selector">
          <label>
            <span className="sr-only">{t('recurring.performance.period')}</span>
            <select className="input input--sm" defaultValue="30">
              <option value="30">{t('recurring.performance.last30')}</option>
              <option value="90">{t('recurring.performance.last90')}</option>
              <option value="all">{t('recurring.performance.allTime')}</option>
            </select>
          </label>
        </div>
      </section>
      )}

      {/* Status Actions */}
      <section className="recurring-detail__panel recurring-detail__status-actions">
        <h3 className="panel__title">{t('recurring.statusLabel')}</h3>
        <div className="status-actions">
          {task.status === 'active' && (
            <>
              <button className="btn btn--ghost" onClick={handleToggleStatus}>
                <Pause size={14} /> {t('recurring.pause')}
              </button>
              <button className="btn btn--ghost" onClick={handleArchive}>
                <Archive size={14} /> {t('recurring.archive')}
              </button>
            </>
          )}
          {task.status === 'paused' && (
            <>
              <button className="btn btn--primary" onClick={handleToggleStatus}>
                <Play size={14} /> {t('recurring.resume')}
              </button>
              <button className="btn btn--ghost" onClick={handleArchive}>
                <Archive size={14} /> {t('recurring.archive')}
              </button>
            </>
          )}
          {task.status === 'archived' && (
            <>
              <button className="btn btn--primary" onClick={handleUnarchive}>
                <RotateCcw size={14} /> {t('recurring.unarchive')}
              </button>
            </>
          )}
        </div>
        {task.status === 'paused' && <p className="hint">{t('recurring.pausedHint')}</p>}
        {task.status === 'archived' && <p className="hint">{t('recurring.archivedHint')}</p>}
      </section>

      {task.description && (
        <section className="recurring-detail__panel recurring-detail__description">
          <h3 className="panel__title">{t('recurring.description')}</h3>
          <div className="recurring-detail__description-body">
            {task.description.length > DESCRIPTION_PREVIEW_LIMIT && !isDescriptionExpanded ? (
              <>
                <span className="recurring-detail__description-preview">
                  {truncateAtWordBoundary(task.description, DESCRIPTION_PREVIEW_LIMIT)}
                </span>
                <button
                  type="button"
                  className="recurring-detail__description-expand"
                  onClick={() => setIsDescriptionExpanded(true)}
                  aria-expanded="false"
                  aria-controls="recurring-description-full"
                  aria-label={t('recurring.description.expand')}
                >
                  …
                </button>
              </>
            ) : (
              <>
                <span id="recurring-description-full" className="recurring-detail__description-full">
                  {task.description}
                </span>
                <button
                  type="button"
                  className="recurring-detail__description-collapse"
                  onClick={() => setIsDescriptionExpanded(false)}
                  aria-expanded="true"
                  aria-controls="recurring-description-full"
                  aria-label={t('recurring.description.collapse')}
                >
                  {t('recurring.description.collapse')}
                </button>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}