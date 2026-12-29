// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Goal Intelligence Analyzer
// Evaluates goal progress, deadlines, and relationships.
// Pure TypeScript, deterministic, no external dependencies.
// ─────────────────────────────────────────────────────────────

import type { Goal, DateKey } from '../../data/types';
import { formatDate, t as translate } from '../../lib/i18n';
import type { IntelligenceContext } from '../types';

/** Result of analyzing a single goal. */
export interface GoalAnalysis {
  goalId: string;
  goalTitle: string;
  progressPercent: number;
  hasTargetDate: boolean;
  targetDate: DateKey | null;
  daysUntilTarget: number | null;
  isCompleted: boolean;
  isOnTrack: boolean | null;
  isAtRisk: boolean;
  isOverdue: boolean;
  hasRecentUpdates: boolean;
  daysSinceLastUpdate: number | null;
  relatedTaskIds: string[];
  relatedProjectIds: string[];
  relatedTaskCount: number;
  relatedOpenTaskCount: number;
  relatedOverdueTaskCount: number;
  /** Current progress value. */
  current: number;
  /** Target value. */
  target: number;
  /** Unit of measurement. */
  unit: string;
  /** Human-readable assessment. */
  assessment: string;
  /** Evidence supporting the assessment. */
  evidence: string[];
  /** Recommendation, if applicable. */
  recommendation: string | null;
}

/** Aggregated result of goal intelligence analysis. */
export interface GoalIntelligenceResult {
  generatedAt: number;
  analyses: GoalAnalysis[];
  summary: {
    totalGoals: number;
    activeGoals: number;
    completedGoals: number;
    atRiskGoals: number;
    overdueGoals: number;
    goalsNeedingAttention: number;
  };
}

/** Configuration for goal analysis. */
export interface GoalAnalysisConfig {
  /** Days of inactivity after which a goal is considered stale. */
  staleThresholdDays: number;
  /** Minimum progress updates required to assess "on track". */
  minUpdatesForTrend: number;
}

/** Default configuration. */
export const DEFAULT_GOAL_CONFIG: GoalAnalysisConfig = {
  staleThresholdDays: 14,
  minUpdatesForTrend: 3,
};

/**
 * Calculate days between two DateKey strings (a - b).
 * Positive means a is after b.
 */
function diffDays(a: DateKey, b: DateKey): number {
  const ms = new Date(a).getTime() - new Date(b).getTime();
  return Math.round(ms / 86_400_000);
}

/**
 * Get the date of the most recent goal log entry.
 */
function getLastUpdateDate(goal: Goal): DateKey | null {
  if (!goal.log || goal.log.length === 0) return null;
  const latest = goal.log.reduce((max, entry) => (entry.at > max.at ? entry : max));
  const d = new Date(latest.at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Analyze a single goal.
 */
function analyzeGoal(
  goal: Goal,
  context: IntelligenceContext,
  config: GoalAnalysisConfig
): GoalAnalysis {
  const { today } = context;

  const progressPercent = goal.target > 0 ? Math.round((goal.current / goal.target) * 100) : 0;
  const isCompleted = goal.completedAt !== null;
  const hasTargetDate = goal.targetDate !== null;

  let daysUntilTarget: number | null = null;
  let isOverdue = false;

  if (hasTargetDate && goal.targetDate) {
    daysUntilTarget = diffDays(goal.targetDate, today);
    isOverdue = daysUntilTarget < 0 && !isCompleted;
  }

  // Determine whether progress is on pace using elapsed time from creation to target.
  // If dates do not form a valid window, leave the trend unknown rather than guessing.
  let isOnTrack: boolean | null = null;
  if (
    hasTargetDate &&
    goal.targetDate &&
    !isCompleted &&
    !isOverdue &&
    goal.log.length >= config.minUpdatesForTrend &&
    Number.isFinite(goal.createdAt) &&
    goal.createdAt > 0 &&
    goal.createdAt <= Date.now()
  ) {
    const created = new Date(goal.createdAt);
    const createdDate = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}` as DateKey;
    const totalWindowDays = diffDays(goal.targetDate, createdDate);
    const elapsedDays = diffDays(today, createdDate);

    if (totalWindowDays > 0 && elapsedDays >= 0) {
      const expectedProgress = Math.min(100, Math.max(0, (elapsedDays / totalWindowDays) * 100));
      // Allow a 20% tolerance below the linear expected pace.
      isOnTrack = progressPercent >= expectedProgress * 0.8;
    }
  }

  // Check for recent updates
  const lastUpdateDate = getLastUpdateDate(goal);
  let hasRecentUpdates = false;
  let daysSinceLastUpdate: number | null = null;

  if (lastUpdateDate) {
    daysSinceLastUpdate = diffDays(today, lastUpdateDate);
    hasRecentUpdates = daysSinceLastUpdate <= config.staleThresholdDays;
  } else if (goal.updatedAt) {
    const updatedDateKey = new Date(goal.updatedAt).toISOString().split('T')[0];
    daysSinceLastUpdate = diffDays(today, updatedDateKey);
    hasRecentUpdates = daysSinceLastUpdate <= config.staleThresholdDays;
  }

  // Find related entities (via project linkage if any)
  // Current schema doesn't link goals to projects/tasks directly
  const relatedTaskIds: string[] = [];
  const relatedProjectIds: string[] = [];
  const relatedTaskCount = 0;
  const relatedOpenTaskCount = 0;
  const relatedOverdueTaskCount = 0;

  // Determine risk status
  const isAtRisk = !isCompleted && (
    (hasTargetDate && isOverdue) ||
    (!hasRecentUpdates && daysSinceLastUpdate !== null && daysSinceLastUpdate > config.staleThresholdDays * 2) ||
    (isOnTrack === false)
  );

  // Build assessment and evidence
  const evidence: string[] = [];
  const assessmentParts: string[] = [];

  if (isCompleted) {
    assessmentParts.push(translate('intelligence.goal.assessment.completed'));
    evidence.push(
      goal.completedAt
        ? translate('intelligence.goal.evidence.completedOn', { date: formatDate(goal.completedAt) })
        : translate('intelligence.goal.evidence.completedUnknown'),
    );
  } else {
    assessmentParts.push(translate('intelligence.goal.assessment.percentComplete', { percent: progressPercent }));
    evidence.push(
      goal.unit
        ? translate('intelligence.goal.evidence.current', { current: goal.current, target: goal.target, unit: goal.unit })
        : translate('intelligence.goal.evidence.currentNoUnit', { current: goal.current, target: goal.target }),
    );

    if (hasTargetDate && goal.targetDate) {
      if (isOverdue) {
        const overdueDays = Math.abs(daysUntilTarget!);
        assessmentParts.push(
          translate(
            overdueDays === 1 ? 'intelligence.goal.assessment.overdue.one' : 'intelligence.goal.assessment.overdue.other',
            { days: overdueDays },
          ),
        );
        evidence.push(translate('intelligence.goal.evidence.targetOverdue', { date: goal.targetDate }));
      } else if (daysUntilTarget !== null) {
        assessmentParts.push(
          translate(
            daysUntilTarget === 1 ? 'intelligence.goal.assessment.daysLeft.one' : 'intelligence.goal.assessment.daysLeft.other',
            { days: daysUntilTarget },
          ),
        );
        evidence.push(translate('intelligence.goal.evidence.targetDate', { date: goal.targetDate }));
      }
    } else {
      assessmentParts.push(translate('intelligence.goal.assessment.noTargetDate'));
      evidence.push(translate('intelligence.goal.evidence.noDeadline'));
    }

    if (daysSinceLastUpdate !== null) {
      if (daysSinceLastUpdate <= config.staleThresholdDays) {
        evidence.push(
          translate(
            daysSinceLastUpdate === 1 ? 'intelligence.goal.evidence.lastUpdated.one' : 'intelligence.goal.evidence.lastUpdated.other',
            { days: daysSinceLastUpdate },
          ),
        );
      } else {
        evidence.push(
          translate(
            daysSinceLastUpdate === 1 ? 'intelligence.goal.evidence.noUpdatesFor.one' : 'intelligence.goal.evidence.noUpdatesFor.other',
            { days: daysSinceLastUpdate },
          ),
        );
      }
    } else {
      evidence.push(translate('intelligence.goal.evidence.noProgressUpdates'));
    }

    if (isOnTrack === true) {
      evidence.push(translate('intelligence.goal.evidence.onTrack'));
    } else if (isOnTrack === false) {
      evidence.push(translate('intelligence.goal.evidence.behindPace'));
    }
  }

  let recommendation: string | null = null;

  if (!isCompleted) {
    if (isOverdue) {
      recommendation = translate('intelligence.goal.rec.overdue');
    } else if (!hasRecentUpdates && daysSinceLastUpdate !== null && daysSinceLastUpdate > config.staleThresholdDays) {
      recommendation = translate('intelligence.goal.rec.stale');
    } else if (isOnTrack === false) {
      recommendation = translate('intelligence.goal.rec.behindPace');
    } else if (!hasTargetDate) {
      recommendation = translate('intelligence.goal.rec.noTargetDate');
    }
  }

  return {
    goalId: goal.id,
    goalTitle: goal.title,
    progressPercent,
    hasTargetDate,
    targetDate: goal.targetDate,
    daysUntilTarget,
    isCompleted,
    isOnTrack,
    isAtRisk,
    isOverdue,
    hasRecentUpdates,
    daysSinceLastUpdate,
    relatedTaskIds,
    relatedProjectIds,
    relatedTaskCount,
    relatedOpenTaskCount,
    relatedOverdueTaskCount,
    current: goal.current,
    target: goal.target,
    unit: goal.unit,
    assessment: assessmentParts.join(' · '),
    evidence,
    recommendation,
  };
}

/**
 * Run goal intelligence analysis on the full context.
 */
export function analyzeGoals(
  context: IntelligenceContext,
  config: GoalAnalysisConfig = DEFAULT_GOAL_CONFIG
): GoalIntelligenceResult {
  const { goals } = context;

  const analyses = goals.map((goal) => analyzeGoal(goal, context, config));

  const activeGoals = analyses.filter((a) => !a.isCompleted).length;
  const completedGoals = analyses.filter((a) => a.isCompleted).length;
  const atRiskGoals = analyses.filter((a) => a.isAtRisk).length;
  const overdueGoals = analyses.filter((a) => a.isOverdue).length;
  const goalsNeedingAttention = analyses.filter((a) => !a.isCompleted && (a.isAtRisk || a.isOverdue || !a.hasRecentUpdates)).length;

  return {
    generatedAt: Date.now(),
    analyses,
    summary: {
      totalGoals: goals.length,
      activeGoals,
      completedGoals,
      atRiskGoals,
      overdueGoals,
      goalsNeedingAttention,
    },
  };
}

export type { GoalAnalysisConfig as GoalIntelligenceConfig };
export { DEFAULT_GOAL_CONFIG as DEFAULT_GOAL_INTELLIGENCE_CONFIG };