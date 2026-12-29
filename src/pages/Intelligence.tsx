// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Page
// Native intelligence layer: smart priorities, risk detection, goal/focus/contextual analysis.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo } from 'react';
import { ArrowRight, Clock, Lamp, ShieldAlert, TrendingUp, X, Target, Activity, GitBranch, AlertTriangle, Brain, Home } from 'lucide-react';
import { useStore } from '../data/store';
import { PageHeader, Panel, Stat, Badge, PriorityBadge, DueChip, Button } from '../components/ui';
import { runIntelligence, type IntelligenceResult, DEFAULT_INTELLIGENCE_CONFIG } from '../intelligence';
import { todayKey, relativeDue } from '../lib/date';
import { useLang } from '../lib/i18n';
import { navigate } from '../lib/router';
import { cx } from '../lib/id';
import { hasProfileCapability } from '../intelligence/capabilities';

function levelBadge(level: string, t: (key: string) => string) {
  const tone = level === 'critical' || level === 'high' ? 'danger' : level === 'medium' ? 'warning' : 'default';
  const label = t(`intelligence.level.${level}`);
  return <Badge variant={tone}>{label}</Badge>;
}

function AttentionDot({ level }: { level: string }) {
  const color = level === 'critical' || level === 'high' ? 'var(--danger)' : level === 'medium' ? 'var(--warn)' : 'var(--mint)';
  return <span className="attention-dot" style={{ background: color }} aria-hidden />;
}

function ProgressRing({ percent, size = 48, strokeWidth = 4 }: { percent: number; size?: number; strokeWidth?: number }) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;
  const color = percent >= 100 ? 'var(--mint)' : percent >= 70 ? 'var(--accent)' : percent >= 40 ? 'var(--warn)' : 'var(--danger)';

  return (
    <svg width={size} height={size} className="progress-ring" aria-hidden>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--track)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        style={{ transform: 'rotate(-90deg)', transformOrigin: 'center' }}
      />
      <text
        x={size / 2}
        y={size / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={size * 0.24}
        className="progress-ring__text mono"
      >
        {Math.round(percent)}%
      </text>
    </svg>
  );
}

export default function Intelligence() {
  const { data } = useStore();
  const { t, lang } = useLang();
  const today = todayKey();
  const canRunIntelligence = hasProfileCapability(data.settings.profile, 'deterministicIntelligence');
  const canAccessIntelligence = canRunIntelligence && hasProfileCapability(data.settings.profile, 'intelligenceTab');

  // Build config based on profile
  const intelligenceConfig = useMemo(() => {
    const profile = data.settings.profile;
    if (!hasProfileCapability(profile, 'deterministicIntelligence')) {
      return {
        ...DEFAULT_INTELLIGENCE_CONFIG,
        enableGoalIntelligence: false,
        enableFocusIntelligence: false,
        enableContextualIntelligence: false,
      };
    }
    // Intelligent profile gets the deterministic Intelligence page.
    return DEFAULT_INTELLIGENCE_CONFIG;
  }, [data.settings.profile]);

  // Only run the deterministic engine when the selected profile grants access to this page.
  const result: IntelligenceResult = useMemo(() => {
    if (!canAccessIntelligence) {
      // Return minimal result when the Intelligence page is unavailable.
      return {
        generatedAt: Date.now(),
        priorities: [],
        risks: [],
        recommendations: [],
        summary: {
          tasksNeedingAttention: 0,
          overdueCount: 0,
          upcomingCount: 0,
          riskCount: 0,
        },
      } as IntelligenceResult;
    }
    void lang;
    return runIntelligence(data, intelligenceConfig);
  }, [data, intelligenceConfig, canAccessIntelligence, lang]);

  const handleOpenTask = useCallback(() => {
    window.location.hash = '#/tasks';
  }, []);

  // Redirect Essential and Advanced profiles to Overview
  useEffect(() => {
    if (!canAccessIntelligence) {
      navigate('overview');
    }
  }, [canAccessIntelligence]);

  if (!canAccessIntelligence) {
    return (
      <div className="page">
        <PageHeader
          code={`08 · ${t('pages.intelligence.title')}`}
          title={t('pages.intelligence.title')}
          subtitle={t('intelligence.subtitle')}
        />
        <Panel className="span-12" label={t('intelligence.profileRestricted')}>
          <div className="empty empty--centered">
            <Home size={48} aria-hidden />
            <h3 className="empty__title">{t('intelligence.essentialTitle')}</h3>
            <p className="empty__body">{t('intelligence.essentialBody')}</p>
            <Button variant="primary" onClick={() => navigate('settings')} className="mt-4">
              {t('intelligence.openSettings')}
            </Button>
          </div>
        </Panel>
      </div>
    );
  }

  return (
    <div className="page page--intelligence">
      <PageHeader
        code={`08 · ${t('pages.intelligence.title')}`}
        title={t('pages.intelligence.title')}
        subtitle={t('intelligence.subtitle')}
      />

      <div className="telemetry telemetry--4">
        <Stat
          label={t('intelligence.tasksNeedingAttention')}
          value={<span className="mono">{result.summary.tasksNeedingAttention}</span>}
          hint={t('intelligence.smartPrioritiesHint')}
          tone={result.summary.tasksNeedingAttention > 0 ? 'warn' : 'mint'}
        />
        <Stat
          className={cx(result.summary.overdueCount > 0 && 'ov-stat--alert')}
          label={t('intelligence.overdueTasks')}
          value={<span className="mono">{result.summary.overdueCount}</span>}
          hint={t('intelligence.overdueHint')}
          tone={result.summary.overdueCount > 0 ? 'danger' : 'mint'}
        />
        <Stat
          label={t('intelligence.upcomingDeadlines')}
          value={<span className="mono">{result.summary.upcomingCount}</span>}
          hint={t('intelligence.upcomingHint')}
          tone={result.summary.upcomingCount > 0 ? 'warn' : 'mint'}
        />
        <Stat
          className={cx(result.summary.riskCount > 0 && 'ov-stat--alert')}
          label={t('intelligence.alertsIdentified')}
          value={<span className="mono">{result.summary.riskCount}</span>}
          hint={t('intelligence.risksHint')}
          tone={result.summary.riskCount > 0 ? 'danger' : 'mint'}
        />
      </div>

      <div className="grid grid--intelligence">
        <Panel className="span-8" label={t('intelligence.smartPriorities')} title={t('intelligence.smartPrioritiesTitle')}>
          {result.priorities.length === 0 ? (
            <div className="empty empty--compact">
              <Lamp size={32} aria-hidden />
              <p className="empty__title">{t('intelligence.noPriorities')}</p>
              <p className="empty__body">{t('intelligence.noPrioritiesBody')}</p>
            </div>
          ) : (
            <ul className="priority-list">
              {result.priorities.map((p) => (
                <li key={p.taskId} className="priority-item">
                  <div className="priority-item__main">
                    <div className="priority-item__title">{p.title}</div>
                    <div className="priority-item__meta">
                      <span className="priority-chip">{levelBadge(p.classification, t)}</span>
                      <PriorityBadge priority={p.priority} compact />
                      {p.dueDate && <DueChip date={p.dueDate} done={p.status === 'done'} />}
                      {p.projectName && (
                        <span className="priority-project mono">{p.projectName}</span>
                      )}
                    </div>
                    <div className="priority-item__reasons">
                      {p.reasons.map((r, i) => (
                        <span key={i} className="reason-chip">{r}</span>
                      ))}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    onClick={handleOpenTask}
                    aria-label={t('intelligence.openTask', { title: p.title })}
                  >
                    <ArrowRight size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="span-4" label={t('intelligence.riskDetection')} title={t('intelligence.riskDetectionTitle')}>
          {result.risks.length === 0 ? (
            <div className="empty empty--compact">
              <ShieldAlert size={32} aria-hidden />
              <p className="empty__title">{t('intelligence.noRisks')}</p>
              <p className="empty__body">{t('intelligence.noRisksBody')}</p>
            </div>
          ) : (
            <ul className="risk-list">
              {result.risks.map((r) => (
                <li key={r.relatedId + r.type} className={cx('risk-item', `risk-level--${r.level}`)}>
                  <div className="risk-item__head">
                    <AttentionDot level={r.level} />
                    <span className="risk-item__type">{r.type === 'overdue_task' ? t('intelligence.riskOverdue') : r.type === 'upcoming_deadline' ? t('intelligence.riskUpcoming') : t('intelligence.riskInactivity')}</span>
                    {levelBadge(r.level, t)}
                  </div>
                  <div className="risk-item__title">{r.title}</div>
                  <div className="risk-item__description">{r.description}</div>
                  <div className="risk-item__justification">{r.justification}</div>
                  {r.date && (
                    <div className="risk-item__date mono">
                      <Clock size={12} aria-hidden /> {relativeDue(r.date, today)}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Goal Intelligence */}
      {result.goals && (
        <Panel className="span-12" label={t('intelligence.goalAnalysis')} title={t('intelligence.goalAnalysisTitle')}>
          {result.goals.analyses.length === 0 ? (
            <div className="empty empty--compact">
              <Target size={32} aria-hidden />
              <p className="empty__title">{t('intelligence.noGoals')}</p>
              <p className="empty__body">{t('intelligence.noGoalsBody')}</p>
            </div>
          ) : (
            <div className="goal-analysis-grid">
              {result.goals.analyses.map((goal) => (
                <div key={goal.goalId} className="goal-analysis-card">
                  <div className="goal-analysis-card__header">
                    <h4 className="goal-analysis-card__title">{goal.goalTitle}</h4>
                    <span className={cx('goal-status-badge', `goal-status--${goal.isCompleted ? 'completed' : goal.isOverdue ? 'overdue' : goal.isAtRisk ? 'at-risk' : 'active'}`)}>
                      {goal.isCompleted ? t('goalStatus.completed') : goal.isOverdue ? t('goalStatus.overdue') : goal.isAtRisk ? t('goalStatus.at_risk') : t('goalStatus.in_progress')}
                    </span>
                  </div>
                  <div className="goal-analysis-card__progress">
                    <ProgressRing percent={goal.progressPercent} size={64} strokeWidth={5} />
                    <div className="goal-analysis-card__progress-details">
                      <p className="mono">{goal.current}/{goal.target} {goal.unit}</p>
                      {goal.hasTargetDate && goal.targetDate && (
                        <p className="mono">
                          {goal.isOverdue
                            ? t(
                                Math.abs(goal.daysUntilTarget!) === 1 ? 'intelligence.goalOverdue.one' : 'intelligence.goalOverdue.other',
                                { days: Math.abs(goal.daysUntilTarget!) },
                              )
                            : goal.daysUntilTarget !== null
                            ? t(
                                goal.daysUntilTarget === 1 ? 'intelligence.goalDaysLeft.one' : 'intelligence.goalDaysLeft.other',
                                { days: goal.daysUntilTarget },
                              )
                            : t('intelligence.goalNoTargetDate')}
                        </p>
                      )}
                      {!goal.hasTargetDate && <p className="mono">{t('intelligence.goalNoTargetDate')}</p>}
                    </div>
                  </div>
                  <div className="goal-analysis-card__evidence">
                    {goal.evidence.map((e, i) => (
                      <span key={i} className="evidence-chip">{e}</span>
                    ))}
                  </div>
                  {goal.assessment && (
                    <div className="goal-analysis-card__assessment mono">{goal.assessment}</div>
                  )}
                  {goal.recommendation && (
                    <div className="goal-analysis-card__recommendation">
                      <AlertTriangle size={14} aria-hidden />
                      <span>{goal.recommendation}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* Focus Intelligence */}
      {result.focus && (
        <Panel className="span-12" label={t('intelligence.focusAnalysis')} title={t('intelligence.focusAnalysisTitle')}>
          {result.focus.summary.totalSessions === 0 ? (
            <div className="empty empty--compact">
              <Activity size={32} aria-hidden />
              <p className="empty__title">{t('intelligence.noFocusSessions')}</p>
              <p className="empty__body">{t('intelligence.noFocusSessionsBody')}</p>
            </div>
          ) : (
            <div className="focus-analysis-grid">
              <div className="focus-analysis-summary">
                <div className="focus-stat">
                  <span className="focus-stat__value mono">{result.focus.summary.totalSessions}</span>
                  <span className="focus-stat__label">{t('intelligence.focusTotalSessions')}</span>
                </div>
                <div className="focus-stat">
                  <span className="focus-stat__value mono">{t('date.durationM', { m: result.focus.summary.totalMinutes })}</span>
                  <span className="focus-stat__label">{t('intelligence.focusTotalMinutes')}</span>
                </div>
                <div className="focus-stat">
                  <span className="focus-stat__value mono">{t('date.durationM', { m: result.focus.summary.averageMinutesPerSession || 0 })}</span>
                  <span className="focus-stat__label">{t('intelligence.focusAvgMinutes')}</span>
                </div>
                <div className="focus-stat">
                  <span className="focus-stat__value mono">{result.focus.summary.uniqueTasksWithSessions}</span>
                  <span className="focus-stat__label">{t('intelligence.focusTasksWithSessions')}</span>
                </div>
                <div className="focus-stat">
                  <span className="focus-stat__value mono">{result.focus.summary.uniqueProjectsWithSessions}</span>
                  <span className="focus-stat__label">{t('intelligence.focusProjectsWithSessions')}</span>
                </div>
              </div>

              {result.focus.taskAnalyses.length > 0 && (
                <div className="focus-analysis-section">
                  <h4>{t('intelligence.focusTasksWithSessionsTitle')}</h4>
                  <div className="focus-task-list">
                    {result.focus.taskAnalyses.slice(0, 10).map((task) => (
                      <div key={task.taskId} className="focus-task-item">
                        <div className="focus-task-item__info">
                          <span className="focus-task-item__title">{task.taskTitle}</span>
                          <span className="focus-task-item__meta mono">
                            {task.sessionCount} {t('intelligence.focusSessionsShort')} · {t('date.durationM', { m: task.totalMinutes })}
                            {task.projectName && ` · ${task.projectName}`}
                          </span>
                        </div>
                        <div className="focus-task-item__status">
                          {task.isTaskCompleted ? (
                            <span className="status-chip status--done">{t('labels.taskStatus.done')}</span>
                          ) : task.hasSessionsButPending ? (
                            <span className="status-chip status--warning">{t('intelligence.focusPendingWithSessions')}</span>
                          ) : (
                            <span className="status-chip status--active">{t('labels.taskStatus.in_progress')}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.focus.projectAnalyses.length > 0 && (
                <div className="focus-analysis-section">
                  <h4>{t('intelligence.focusProjectsWithSessionsTitle')}</h4>
                  <div className="focus-project-list">
                    {result.focus.projectAnalyses.map((proj) => (
                      <div key={proj.projectId} className="focus-project-item">
                        <div className="focus-project-item__info">
                          <span className="focus-project-item__title">{proj.projectName}</span>
                          <span className="focus-project-item__meta mono">
                            {proj.sessionCount} {t('intelligence.focusSessionsShort')} · {t('date.durationM', { m: proj.totalMinutes })} · {proj.linkedTaskCount} {t('intelligence.focusTasksShort')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.focus.patterns.length > 0 && (
                <div className="focus-analysis-section">
                  <h4>{t('intelligence.focusPatternsTitle')}</h4>
                  <div className="focus-pattern-list">
                    {result.focus.patterns.map((pattern) => (
                      <div key={pattern.type + pattern.title} className={cx('pattern-item', `pattern-confidence--${pattern.confidence}`)}>
                        <div className="pattern-item__icon">
                          {pattern.type === 'temporal_concentration' && <GitBranch size={16} />}
                          {pattern.type === 'task_persistence' && <Target size={16} />}
                          {pattern.type === 'consistent_rhythm' && <Activity size={16} />}
                        </div>
                        <div className="pattern-item__content">
                          <div className="pattern-item__title">{pattern.title}</div>
                          <div className="pattern-item__description">{pattern.description}</div>
                          <div className="pattern-item__evidence mono">
                            {pattern.evidence.join(' · ')}
                          </div>
                        </div>
                        <span
                          className={cx('pattern-confidence-badge', `pattern-confidence--${pattern.confidence}`)}
                          title={t('intelligence.confidence.aria', { level: t(`intelligence.confidence.${pattern.confidence}`) })}
                        >
                          {t(`intelligence.confidence.${pattern.confidence}`)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Panel>
      )}

      {/* Contextual Intelligence */}
      {result.contextual && (
        <Panel className="span-12" label={t('intelligence.contextualAnalysis')} title={t('intelligence.contextualAnalysisTitle')}>
          {result.contextual.insights.length === 0 ? (
            <div className="empty empty--compact">
              <Brain size={32} aria-hidden />
              <p className="empty__title">{t('intelligence.noContextualInsights')}</p>
              <p className="empty__body">{t('intelligence.noContextualInsightsBody')}</p>
            </div>
          ) : (
            <div className="contextual-insight-list">
              {result.contextual.insights.map((insight) => (
                <div key={insight.id} className={cx('contextual-insight-item', `contextual-insight--${insight.level}`)}>
                  <div className="contextual-insight-item__head">
                    <AttentionDot level={insight.level} />
                    <span className="contextual-insight-item__type">{t(`intelligence.contextual.type.${insight.type}`)}</span>
                    {levelBadge(insight.level, t)}
                  </div>
                  <div className="contextual-insight-item__title">{insight.title}</div>
                  <div className="contextual-insight-item__description">{insight.description}</div>
                  <div className="contextual-insight-item__justification">{insight.justification}</div>
                  <div className="contextual-insight-item__references">
                    {insight.references.goals.length > 0 && (
                      <span className="reference-chip goal">{t('intelligence.goalsLabel')}: {insight.references.goals.join(', ')}</span>
                    )}
                    {insight.references.projects.length > 0 && (
                      <span className="reference-chip project">{t('intelligence.projectsLabel')}: {insight.references.projects.join(', ')}</span>
                    )}
                    {insight.references.tasks.length > 0 && (
                      <span className="reference-chip task">{t('intelligence.tasksLabel')}: {insight.references.tasks.slice(0, 3).join(', ')}{insight.references.tasks.length > 3 ? '…' : ''}</span>
                    )}
                    {insight.references.recurringTasks.length > 0 && (
                      <span className="reference-chip recurring">{t('intelligence.recurringLabel')}: {insight.references.recurringTasks.join(', ')}</span>
                    )}
                  </div>
                  {insight.recommendation && (
                    <div className="contextual-insight-item__recommendation">
                      <AlertTriangle size={14} aria-hidden />
                      <span>{insight.recommendation}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      <Panel className="span-12" label={t('intelligence.recommendations')} title={t('intelligence.recommendationsTitle')}>
        {result.recommendations.length === 0 ? (
          <div className="empty empty--compact">
            <TrendingUp size={32} aria-hidden />
            <p className="empty__title">{t('intelligence.noRecommendations')}</p>
            <p className="empty__body">{t('intelligence.noRecommendationsBody')}</p>
          </div>
        ) : (
          <ul className="recommendation-list">
            {result.recommendations.map((r) => (
              <li key={r.id} className="recommendation-item">
                <div className="recommendation-item__head">
                  <span className="recommendation-origin">{t(`intelligence.origin.${r.origin}`)}</span>
                  {levelBadge(r.level, t)}
                </div>
                <div className="recommendation-item__text">{r.text}</div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <p className="footnote">
        <X size={12} aria-hidden />
        {t('intelligence.deterministicNote')}
      </p>
    </div>
  );
}