// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Recommendations Engine
// Transforms analysis results into clear, justified recommendations.
// ─────────────────────────────────────────────────────────────

import { uid } from '../lib/id';
import { t as translate } from '../lib/i18n';
import type {
  PriorityRecommendation,
  Recommendation,
  RiskAlert,
  GoalIntelligenceResult,
  FocusIntelligenceResult,
  ContextualIntelligenceResult,
} from './types';

export function buildRecommendations(
  priorities: PriorityRecommendation[],
  risks: RiskAlert[],
  goals?: GoalIntelligenceResult,
  focus?: FocusIntelligenceResult,
  contextual?: ContextualIntelligenceResult,
): Recommendation[] {
  const recs: Recommendation[] = [];

  const critical = priorities.filter((p) => p.classification === 'critical');
  const high = priorities.filter((p) => p.classification === 'high');

  if (critical.length > 0) {
    recs.push({
      id: uid('rec_'),
      origin: 'smart_priorities',
      text: translate(
        critical.length === 1 ? 'intelligence.rec.criticalTasks.one' : 'intelligence.rec.criticalTasks.other',
        { count: critical.length },
      ),
      level: 'critical',
    });
  } else if (high.length > 0) {
    recs.push({
      id: uid('rec_'),
      origin: 'smart_priorities',
      text: translate(
        high.length === 1 ? 'intelligence.rec.highTasks.one' : 'intelligence.rec.highTasks.other',
        { count: high.length },
      ),
      level: 'high',
    });
  }

  const top = priorities[0];
  if (top && top.classification === 'critical') {
    recs.push({
      id: uid('rec_'),
      origin: 'smart_priorities',
      text: translate('intelligence.rec.topTask', {
        title: top.title,
        reasons: top.reasons.join(', '),
      }),
      level: 'critical',
    });
  } else if (top && top.classification === 'high') {
    recs.push({
      id: uid('rec_'),
      origin: 'smart_priorities',
      text: translate('intelligence.rec.topHighTask', {
        title: top.title,
        reasons: top.reasons.join(', '),
      }),
      level: 'high',
    });
  }

  const overdue = risks.filter((r) => r.type === 'overdue_task');
  const upcoming = risks.filter((r) => r.type === 'upcoming_deadline');
  const inactive = risks.filter((r) => r.type === 'project_inactivity');

  if (overdue.length > 0) {
    const highOverdue = overdue.filter((r) => r.level === 'high').length;
    recs.push({
      id: uid('rec_'),
      origin: 'risk_overdue',
      text: highOverdue > 0
        ? translate(
            overdue.length === 1 ? 'intelligence.rec.overdueTasksHigh.one' : 'intelligence.rec.overdueTasksHigh.other',
            { count: overdue.length, high: highOverdue },
          )
        : translate(
            overdue.length === 1 ? 'intelligence.rec.overdueTasks.one' : 'intelligence.rec.overdueTasks.other',
            { count: overdue.length },
          ),
      level: highOverdue > 0 ? 'high' : 'medium',
    });
  }

  if (upcoming.length > 0) {
    recs.push({
      id: uid('rec_'),
      origin: 'risk_upcoming_deadline',
      text: translate(
        upcoming.length === 1 ? 'intelligence.rec.upcomingDeadlines.one' : 'intelligence.rec.upcomingDeadlines.other',
        { count: upcoming.length },
      ),
      level: upcoming.some((r) => r.level === 'medium') ? 'medium' : 'low',
    });
  }

  if (inactive.length > 0) {
    recs.push({
      id: uid('rec_'),
      origin: 'risk_project_inactivity',
      text: inactive.length === 1 && inactive[0].relatedTitle
        ? translate('intelligence.rec.inactiveProject', { project: inactive[0].relatedTitle })
        : translate(
            inactive.length === 1 ? 'intelligence.rec.inactiveProjects.one' : 'intelligence.rec.inactiveProjects.other',
            { count: inactive.length },
          ),
      level: 'low',
    });
  }

  // Goal Intelligence recommendations
  if (goals) {
    const atRiskGoals = goals.analyses.filter((g: import('./analyzers/goals').GoalAnalysis) => g.isAtRisk && !g.isCompleted);
    const overdueGoals = goals.analyses.filter((g: import('./analyzers/goals').GoalAnalysis) => g.isOverdue);
    const staleGoals = goals.analyses.filter((g: import('./analyzers/goals').GoalAnalysis) => !g.isCompleted && !g.hasRecentUpdates && g.daysSinceLastUpdate !== null && g.daysSinceLastUpdate > 14);

    if (overdueGoals.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'goal_intelligence',
        text: translate(
          overdueGoals.length === 1 ? 'intelligence.rec.overdueGoals.one' : 'intelligence.rec.overdueGoals.other',
          { count: overdueGoals.length },
        ),
        level: 'high',
      });
    } else if (atRiskGoals.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'goal_intelligence',
        text: translate(
          atRiskGoals.length === 1 ? 'intelligence.rec.atRiskGoals.one' : 'intelligence.rec.atRiskGoals.other',
          { count: atRiskGoals.length },
        ),
        level: 'medium',
      });
    } else if (staleGoals.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'goal_intelligence',
        text: translate(
          staleGoals.length === 1 ? 'intelligence.rec.staleGoals.one' : 'intelligence.rec.staleGoals.other',
          { count: staleGoals.length },
        ),
        level: 'low',
      });
    }

    // Individual goal recommendations (high priority ones)
    for (const goal of goals.analyses) {
      if (goal.recommendation && (goal.isOverdue || goal.isAtRisk)) {
        recs.push({
          id: uid('rec_'),
          origin: 'goal_intelligence',
          text: translate('intelligence.rec.goalSpecific', {
            title: goal.goalTitle,
            rec: goal.recommendation,
          }),
          level: goal.isOverdue ? 'high' : 'medium',
        });
      }
    }
  }

  // Focus Intelligence recommendations
  if (focus) {
    const tasksWithFocusButPending = focus.taskAnalyses.filter((t: import('./analyzers/focus').TaskFocusAnalysis) => t.hasSessionsButPending && t.sessionCount >= 3);
    const projectsWithFocus = focus.projectAnalyses.filter((p: import('./analyzers/focus').ProjectFocusAnalysis) => p.sessionCount >= 3);

    if (tasksWithFocusButPending.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'focus_intelligence',
        text: translate(
          tasksWithFocusButPending.length === 1 ? 'intelligence.rec.focusPending.one' : 'intelligence.rec.focusPending.other',
          { count: tasksWithFocusButPending.length },
        ),
        level: 'medium',
      });
    }

    // Pattern-based recommendations
    for (const pattern of focus.patterns) {
      if (pattern.type === 'task_persistence' && pattern.confidence === 'high') {
        recs.push({
          id: uid('rec_'),
          origin: 'focus_intelligence',
          text: translate('intelligence.rec.focusPattern', {
            title: pattern.title,
            description: pattern.description,
          }),
          level: 'medium',
        });
      }
    }

    if (projectsWithFocus.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'focus_intelligence',
        text: translate(
          projectsWithFocus.length === 1 ? 'intelligence.rec.focusProjects.one' : 'intelligence.rec.focusProjects.other',
          { count: projectsWithFocus.length },
        ),
        level: 'low',
      });
    }
  }

  // Contextual Intelligence recommendations
  if (contextual) {
    const criticalInsights = contextual.insights.filter((i: import('./analyzers/contextual').ContextualInsight) => i.level === 'critical');
    const highInsights = contextual.insights.filter((i: import('./analyzers/contextual').ContextualInsight) => i.level === 'high');

    if (criticalInsights.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'contextual_intelligence',
        text: translate(
          criticalInsights.length === 1 ? 'intelligence.rec.contextualCritical.one' : 'intelligence.rec.contextualCritical.other',
          { count: criticalInsights.length },
        ),
        level: 'critical',
      });
    } else if (highInsights.length > 0) {
      recs.push({
        id: uid('rec_'),
        origin: 'contextual_intelligence',
        text: translate(
          highInsights.length === 1 ? 'intelligence.rec.contextualSignals.one' : 'intelligence.rec.contextualSignals.other',
          { count: highInsights.length },
        ),
        level: 'high',
      });
    }

    // Individual insight recommendations
    for (const insight of contextual.insights) {
      if (insight.recommendation && (insight.level === 'critical' || insight.level === 'high')) {
        recs.push({
          id: uid('rec_'),
          origin: 'contextual_intelligence',
          text: translate('intelligence.rec.contextualSpecific', {
            title: insight.title,
            rec: insight.recommendation,
          }),
          level: insight.level,
        });
      }
    }
  }

  const seen = new Set<string>();
  const unique: Recommendation[] = [];
  for (const r of recs) {
    const key = `${r.origin}:${r.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(r);
  }

  return unique;
}
