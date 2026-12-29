// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Smart Priorities Analyzer
// Deterministic, rule-based scoring of open tasks.
// ─────────────────────────────────────────────────────────────

import type { Priority } from '../data/types';
import { t as translate } from '../lib/i18n';
import type {
  IntelligenceConfig,
  IntelligenceContext,
  PriorityClass,
  PriorityRecommendation,
} from './types';

const PRIORITY_SCORE: Record<Priority, number> = { high: 30, medium: 20, low: 10 };

function scoreForDate(
  dueDate: string | null,
  today: string,
  labels: { overdue: string; dueSoon: string; due3: string; due7: string },
): { points: number; reason: string | null } {
  if (!dueDate) return { points: 0, reason: null };
  if (dueDate < today) return { points: 40, reason: labels.overdue };
  const diff = dateDiffDays(today, dueDate);
  if (diff <= 1) return { points: 30, reason: labels.dueSoon };
  if (diff <= 3) return { points: 20, reason: labels.due3 };
  if (diff <= 7) return { points: 10, reason: labels.due7 };
  return { points: 0, reason: null };
}

function dateDiffDays(a: string, b: string): number {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.round(ms / 86_400_000);
}

function classify(score: number): PriorityClass {
  if (score >= 70) return 'critical';
  if (score >= 40) return 'high';
  if (score >= 20) return 'medium';
  return 'low';
}

export function analyzePriorities(
  context: IntelligenceContext,
  config: IntelligenceConfig,
): PriorityRecommendation[] {
  const { tasks, projects, today } = context;
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const activeProjectIds = new Set(
    projects.filter((p) => !p.archived && p.status !== 'completed').map((p) => p.id),
  );

  // Precompute static localized labels once per run (keeps 1,500+ task scoring fast)
  const dateLabels = {
    overdue: translate('intelligence.reason.overdueDeadline'),
    dueSoon: translate('intelligence.reason.dueSoon'),
    due3: translate('intelligence.reason.dueWithin3Days'),
    due7: translate('intelligence.reason.dueWithin7Days'),
  };
  const priorityReasons: Record<Priority, string> = {
    high: translate('intelligence.reason.priority', { priority: translate('labels.priority.high') }),
    medium: translate('intelligence.reason.priority', { priority: translate('labels.priority.medium') }),
    low: translate('intelligence.reason.priority', { priority: translate('labels.priority.low') }),
  };
  const inProgressLabel = translate('intelligence.reason.inProgress');
  const activeProjectLabel = translate('intelligence.reason.activeProject');

  const results: PriorityRecommendation[] = [];

  for (const t of tasks) {
    if (t.status === 'done') continue;

    let score = 0;
    const reasons: string[] = [];

    const pScore = PRIORITY_SCORE[t.priority];
    score += pScore;
    if (pScore > 0) {
      reasons.push(priorityReasons[t.priority]);
    }

    const dateScore = scoreForDate(t.dueDate, today, dateLabels);
    score += dateScore.points;
    if (dateScore.reason) reasons.push(dateScore.reason);

    if (t.status === 'in_progress') {
      score += 10;
      reasons.push(inProgressLabel);
    }

    if (t.projectId && activeProjectIds.has(t.projectId)) {
      score += 5;
      const p = projectMap.get(t.projectId);
      reasons.push(
        p
          ? translate('intelligence.reason.activeProjectNamed', { project: p.name })
          : activeProjectLabel,
      );
    }

    const classification = classify(score);

    results.push({
      taskId: t.id,
      title: t.title,
      priority: t.priority,
      status: t.status,
      dueDate: t.dueDate,
      projectId: t.projectId,
      projectName: t.projectId ? projectMap.get(t.projectId)?.name ?? null : null,
      classification,
      score,
      reasons,
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return 0;
  });

  return results.slice(0, config.maxPriorityResults);
}
