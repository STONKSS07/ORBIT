// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Cross-Module Contextual Analyzer
// Correlates goals, projects, tasks, focus sessions, and recurring tasks.
// Pure TypeScript, deterministic, no external dependencies.
// ─────────────────────────────────────────────────────────────

import type { Goal, Task, Project, RecurringTask, FocusSession, DateKey } from '../../data/types';
import { t as translate } from '../../lib/i18n';
import type { IntelligenceContext } from '../types';
import type { GoalAnalysis, GoalIntelligenceResult } from './goals';
import type { FocusIntelligenceResult, TaskFocusAnalysis, ProjectFocusAnalysis } from './focus';
import type { PriorityRecommendation, RiskAlert } from '../types';
import type { ProactiveNotificationI18n } from '../proactive/types';

/** A contextual insight linking multiple entities. */
export interface ContextualInsight {
  id: string;
  type: 'goal_project_risk' | 'project_task_focus' | 'task_focus_pending' | 'recurring_project_link' | 'goal_stagnation';
  level: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  description: string;
  justification: string;
  /** IDs of entities that support this insight. */
  evidence: {
    goalIds: string[];
    projectIds: string[];
    taskIds: string[];
    recurringTaskIds: string[];
    focusSessionIds: string[];
  };
  /** Human-readable references for UI. */
  references: {
    goals: string[];
    projects: string[];
    tasks: string[];
    recurringTasks: string[];
  };
  /** Actionable recommendation. */
  recommendation: string | null;
  /** Optional i18n descriptors so proactive notifications derived from this insight follow language changes. */
  i18n?: ProactiveNotificationI18n;
}

/** Aggregated cross-module analysis result. */
export interface ContextualIntelligenceResult {
  generatedAt: number;
  insights: ContextualInsight[];
  summary: {
    totalInsights: number;
    criticalInsights: number;
    highInsights: number;
    insightsByType: Record<string, number>;
  };
}

/** Configuration for contextual analysis. */
export interface ContextualAnalysisConfig {
  /** Minimum evidence items required to generate an insight. */
  minEvidenceCount: number;
  /** Enable goal-project correlation (requires explicit link in future). */
  enableGoalProjectLink: boolean;
}

/** Default configuration. */
export const DEFAULT_CONTEXTUAL_CONFIG: ContextualAnalysisConfig = {
  minEvidenceCount: 2,
  enableGoalProjectLink: false,
};

/**
 * Generate a deterministic ID for insights based on their evidence.
 * Same evidence = same ID across runs.
 */
function generateInsightId(
  type: string,
  evidence: ContextualInsight['evidence']
): string {
  const parts = [
    type,
    evidence.goalIds.sort().join(','),
    evidence.projectIds.sort().join(','),
    evidence.taskIds.sort().join(','),
    evidence.recurringTaskIds.sort().join(','),
    evidence.focusSessionIds.sort().join(','),
  ];
  const str = parts.join('|');
  // Simple deterministic hash
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return `ctx_${type}_${Math.abs(hash).toString(36)}`;
}

/**
 * Find tasks belonging to a project.
 */
function getProjectTasks(projectId: string, tasks: Task[]): Task[] {
  return tasks.filter((t) => t.projectId === projectId);
}

/**
 * Find overdue tasks in a project.
 */
function getProjectOverdueTasks(projectId: string, tasks: Task[], today: DateKey): Task[] {
  return tasks.filter((t) =>
    t.projectId === projectId &&
    t.status !== 'done' &&
    t.dueDate &&
    t.dueDate < today
  );
}

/**
 * Find focus sessions for tasks in a project.
 */
function getProjectFocusSessions(projectId: string, tasks: Task[], focusSessions: FocusSession[]): FocusSession[] {
  const projectTaskIds = new Set(tasks.filter((t) => t.projectId === projectId).map((t) => t.id));
  return focusSessions.filter((s) => s.taskId && projectTaskIds.has(s.taskId));
}

/**
 * Analyze goal-project-task correlations.
 * Current schema: Goals don't have explicit project links.
 * This is a placeholder for future enhancement when goals can link to projects.
 */
function analyzeGoalProjectCorrelations(
  _goals: Goal[],
  _projects: Project[],
  _tasks: Task[],
  _goalAnalyses: GoalAnalysis[],
  _config: ContextualAnalysisConfig
): ContextualInsight[] {
  const insights: ContextualInsight[] = [];

  // Current schema doesn't link goals to projects directly.
  // When that link exists, we can correlate:
  // - Goal at risk + project with overdue tasks = compound risk
  // - Goal stagnation + project inactivity = aligned signals

  if (!_config.enableGoalProjectLink) return insights;

  // Future implementation would go here
  // goal_project_risk is NOT implemented because schema lacks goal-project links.
  // Do not invent relationships based on name similarity.
  // A proper schema migration is required to support this insight type.

  return insights;
}

/**
 * Analyze project-task-focus correlations.
 * Projects with overdue tasks AND focus sessions indicate active effort.
 */
function analyzeProjectTaskFocusCorrelations(
  projects: Project[],
  tasks: Task[],
  focusSessions: FocusSession[],
  projectFocusAnalyses: ProjectFocusAnalysis[],
  today: DateKey
): ContextualInsight[] {
  const insights: ContextualInsight[] = [];
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  for (const projectAnalysis of projectFocusAnalyses) {
    const project = projects.find((p) => p.id === projectAnalysis.projectId);
    if (!project) continue;

    const overdueTasks = getProjectOverdueTasks(project.id, tasks, today);
    const focusSessionsForProject = getProjectFocusSessions(project.id, tasks, focusSessions);

    // Insight: Project has overdue tasks but also focus sessions (effort being made)
    if (overdueTasks.length > 0 && focusSessionsForProject.length > 0) {
      const uniqueTasksWithFocus = new Set(focusSessionsForProject.map((s) => s.taskId).filter(Boolean)).size;
      const totalFocusMinutes = focusSessionsForProject.reduce((sum, s) => sum + Math.round(s.durationMs / 60_000), 0);

      const evidence = {
        goalIds: [] as string[],
        projectIds: [project.id] as string[],
        taskIds: overdueTasks.map((t) => t.id),
        recurringTaskIds: [] as string[],
        focusSessionIds: focusSessionsForProject.map((s) => s.id),
      };

      insights.push({
        id: generateInsightId('project_task_focus', evidence),
        type: 'project_task_focus',
        level: overdueTasks.some((t) => t.priority === 'high') ? 'high' : 'medium',
        title: translate('intelligence.contextual.projectTaskFocus.title', { project: project.name }),
        description: translate('intelligence.contextual.projectTaskFocus.desc', {
          overdue: overdueTasks.length,
          sessions: focusSessionsForProject.length,
          minutes: totalFocusMinutes,
          tasks: uniqueTasksWithFocus,
        }),
        justification: translate('intelligence.contextual.projectTaskFocus.just'),
        evidence,
        references: {
          goals: [],
          projects: [project.name],
          tasks: overdueTasks.map((t) => t.title),
          recurringTasks: [],
        },
        recommendation: translate('intelligence.contextual.projectTaskFocus.rec'),
        i18n: {
          titleKey: 'intelligence.contextual.projectTaskFocus.title',
          titleParams: { project: project.name },
          descriptionKey: 'intelligence.contextual.projectTaskFocus.desc',
          descriptionParams: {
            overdue: overdueTasks.length,
            sessions: focusSessionsForProject.length,
            minutes: totalFocusMinutes,
            tasks: uniqueTasksWithFocus,
          },
          justificationKey: 'intelligence.contextual.projectTaskFocus.just',
        },
      });
    }

    // Insight: Project has focus sessions but tasks remain pending
    // FIXED: Use taskId from sessionsByTask entries (the Map key), not taskTitle
    const tasksWithFocusButPending = projectAnalysis.sessionsByTask
      ? Array.from(projectAnalysis.sessionsByTask.entries())
          .filter(([taskId]) => {
            const task = taskMap.get(taskId);
            return task && task.status !== 'done';
          })
          .length
      : 0;

    if (tasksWithFocusButPending > 0 && projectAnalysis.sessionCount >= 3) {
      const evidence = {
        goalIds: [] as string[],
        projectIds: [project.id] as string[],
        taskIds: [] as string[],
        recurringTaskIds: [] as string[],
        focusSessionIds: focusSessionsForProject.map((s) => s.id),
      };

      insights.push({
        id: generateInsightId('task_focus_pending', evidence),
        type: 'task_focus_pending',
        level: 'medium',
        title: translate('intelligence.contextual.projectFocusPending.title', { project: project.name }),
        description: translate(
          tasksWithFocusButPending === 1
            ? 'intelligence.contextual.projectFocusPending.desc.one'
            : 'intelligence.contextual.projectFocusPending.desc.other',
          { count: tasksWithFocusButPending },
        ),
        justification: translate('intelligence.contextual.projectFocusPending.just'),
        evidence,
        references: {
          goals: [],
          projects: [project.name],
          tasks: [],
          recurringTasks: [],
        },
        recommendation: translate('intelligence.contextual.projectFocusPending.rec'),
        i18n: {
          titleKey: 'intelligence.contextual.projectFocusPending.title',
          titleParams: { project: project.name },
          descriptionKeyOne: 'intelligence.contextual.projectFocusPending.desc.one',
          descriptionKeyOther: 'intelligence.contextual.projectFocusPending.desc.other',
          descriptionParams: { count: tasksWithFocusButPending },
          justificationKey: 'intelligence.contextual.projectFocusPending.just',
          pluralCount: tasksWithFocusButPending,
        },
      });
    }
  }

  return insights;
}

/**
 * Analyze task-focus correlations (tasks with sessions but still pending).
 */
function analyzeTaskFocusCorrelations(
  taskFocusAnalyses: TaskFocusAnalysis[]
): ContextualInsight[] {
  const insights: ContextualInsight[] = [];

  for (const taskAnalysis of taskFocusAnalyses) {
    if (!taskAnalysis.hasSessionsButPending) continue;

    // Only flag if there are multiple sessions over multiple days
    if (taskAnalysis.sessionCount >= 3) {
      const uniqueDays = taskAnalysis.lastSessionDate && taskAnalysis.firstSessionDate
        ? Math.ceil((new Date(taskAnalysis.lastSessionDate).getTime() - new Date(taskAnalysis.firstSessionDate).getTime()) / 86_400_000) + 1
        : 1;

      if (uniqueDays >= 2) {
        const evidence = {
          goalIds: [] as string[],
          projectIds: taskAnalysis.projectId ? [taskAnalysis.projectId] : [],
          taskIds: [taskAnalysis.taskId],
          recurringTaskIds: [] as string[],
          focusSessionIds: [] as string[],
        };

        insights.push({
          id: generateInsightId('task_focus_pending', evidence),
          type: 'task_focus_pending',
          level: taskAnalysis.sessionCount >= 5 ? 'high' : 'medium',
          title: translate('intelligence.contextual.taskFocusPending.title', { task: taskAnalysis.taskTitle }),
          description: translate('intelligence.contextual.taskFocusPending.desc', {
            sessions: taskAnalysis.sessionCount,
            days: uniqueDays,
            minutes: taskAnalysis.totalMinutes,
          }),
          justification: translate('intelligence.contextual.taskFocusPending.just'),
          evidence,
          references: {
            goals: [],
            projects: taskAnalysis.projectName ? [taskAnalysis.projectName] : [],
            tasks: [taskAnalysis.taskTitle],
            recurringTasks: [],
          },
          recommendation: translate('intelligence.contextual.taskFocusPending.rec'),
          i18n: {
            titleKey: 'intelligence.contextual.taskFocusPending.title',
            titleParams: { task: taskAnalysis.taskTitle },
            descriptionKey: 'intelligence.contextual.taskFocusPending.desc',
            descriptionParams: {
              sessions: taskAnalysis.sessionCount,
              days: uniqueDays,
              minutes: taskAnalysis.totalMinutes,
            },
            justificationKey: 'intelligence.contextual.taskFocusPending.just',
          },
        });
      }
    }
  }

  return insights;
}

/**
 * Analyze recurring task - project correlations.
 */
function analyzeRecurringProjectCorrelations(
  recurringTasks: RecurringTask[],
  projects: Project[],
  tasks: Task[],
  today: DateKey
): ContextualInsight[] {
  const insights: ContextualInsight[] = [];
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  for (const rt of recurringTasks) {
    if (rt.status !== 'active') continue;

    // Check if recurring task has a project
    if (rt.projectId) {
      const project = projectMap.get(rt.projectId);
      if (!project) continue;

      // Check recent failed occurrences
      const recentFailures = Object.entries(rt.occurrences)
        .filter(([date, status]) => status === 'failed' && date >= today)
        .length;

      // Check project tasks
      const projectTasks = getProjectTasks(project.id, tasks);
      const openProjectTasks = projectTasks.filter((t) => t.status !== 'done').length;
      const overdueProjectTasks = getProjectOverdueTasks(project.id, tasks, today).length;

      if (recentFailures > 0 && (openProjectTasks > 0 || overdueProjectTasks > 0)) {
        const evidence = {
          goalIds: [] as string[],
          projectIds: [project.id] as string[],
          taskIds: projectTasks.filter((t) => t.status !== 'done').map((t) => t.id),
          recurringTaskIds: [rt.id],
          focusSessionIds: [] as string[],
        };

        const descKey = overdueProjectTasks > 0
          ? 'intelligence.contextual.recurringProject.descWithOverdue'
          : 'intelligence.contextual.recurringProject.desc';
        const descParams = {
          failures: recentFailures,
          project: project.name,
          open: openProjectTasks,
          overdue: overdueProjectTasks,
        };

        insights.push({
          id: generateInsightId('recurring_project_link', evidence),
          type: 'recurring_project_link',
          level: overdueProjectTasks > 0 ? 'high' : 'medium',
          title: translate('intelligence.contextual.recurringProject.title', { title: rt.title }),
          description: translate(descKey, descParams),
          justification: translate('intelligence.contextual.recurringProject.just'),
          evidence,
          references: {
            goals: [],
            projects: [project.name],
            tasks: projectTasks.filter((t) => t.status !== 'done').map((t) => t.title),
            recurringTasks: [rt.title],
          },
          recommendation: translate('intelligence.contextual.recurringProject.rec'),
          i18n: {
            titleKey: 'intelligence.contextual.recurringProject.title',
            titleParams: { title: rt.title },
            descriptionKey: descKey,
            descriptionParams: descParams,
            justificationKey: 'intelligence.contextual.recurringProject.just',
          },
        });
      }
    }
  }

  return insights;
}

/**
 * Analyze goal stagnation (goals without updates).
 * This can be calculated independently using only goal data:
 * - Goal.updatedAt
 * - Goal.log
 * - Goal.createdAt
 * - Goal.targetDate
 * - Goal state
 * - Progress data
 * Does NOT require goal-project links.
 */
function analyzeGoalStagnation(
  goalAnalyses: GoalAnalysis[],
  goals: Goal[]
): ContextualInsight[] {
  const insights: ContextualInsight[] = [];

  // Goal stagnation can be detected from goal data alone.
  // It does NOT require enableGoalProjectLink.
  for (const goalAnalysis of goalAnalyses) {
    if (goalAnalysis.isCompleted) continue;
    // Find the original goal to access createdAt
    const originalGoal = goals.find(g => g.id === goalAnalysis.goalId);
    // Stagnation: no updates for >30 days AND not recently created
    // Also require some meaningful history (at least one update or created > 7 days ago)
    const hasHistory = goalAnalysis.daysSinceLastUpdate !== null || (originalGoal?.createdAt && goalAnalysis.daysSinceLastUpdate !== null);
    if (!goalAnalysis.hasRecentUpdates && goalAnalysis.daysSinceLastUpdate !== null && goalAnalysis.daysSinceLastUpdate > 30 && hasHistory) {
      const evidence = {
        goalIds: [goalAnalysis.goalId],
        projectIds: [] as string[],
        taskIds: [] as string[],
        recurringTaskIds: [] as string[],
        focusSessionIds: [] as string[],
      };

      insights.push({
        id: generateInsightId('goal_stagnation', evidence),
        type: 'goal_stagnation',
        level: 'low',
        title: translate('intelligence.contextual.goalStagnation.title', { goal: goalAnalysis.goalTitle }),
        description: translate('intelligence.contextual.goalStagnation.desc', {
          days: goalAnalysis.daysSinceLastUpdate,
          percent: goalAnalysis.progressPercent,
        }),
        justification: translate('intelligence.contextual.goalStagnation.just'),
        evidence,
        references: {
          goals: [goalAnalysis.goalTitle],
          projects: [],
          tasks: [],
          recurringTasks: [],
        },
        recommendation: translate('intelligence.contextual.goalStagnation.rec'),
        i18n: {
          titleKey: 'intelligence.contextual.goalStagnation.title',
          titleParams: { goal: goalAnalysis.goalTitle },
          descriptionKey: 'intelligence.contextual.goalStagnation.desc',
          descriptionParams: {
            days: goalAnalysis.daysSinceLastUpdate,
            percent: goalAnalysis.progressPercent,
          },
          justificationKey: 'intelligence.contextual.goalStagnation.just',
        },
      });
    }
  }

  return insights;
}

/**
 * Run cross-module contextual analysis.
 */
export function analyzeContextual(
  context: IntelligenceContext,
  goalResult: GoalIntelligenceResult,
  focusResult: FocusIntelligenceResult,
  _priorities: PriorityRecommendation[],
  _risks: RiskAlert[],
  config: ContextualAnalysisConfig = DEFAULT_CONTEXTUAL_CONFIG
): ContextualIntelligenceResult {
  const { goals, projects, tasks, recurringTasks, focusSessions, today } = context;

  const allInsights: ContextualInsight[] = [];

  // 1. Goal-Project correlations (when enabled) - currently returns empty
  allInsights.push(...analyzeGoalProjectCorrelations(
    goals, projects, tasks, goalResult.analyses, config
  ));

  // 2. Project-Task-Focus correlations
  allInsights.push(...analyzeProjectTaskFocusCorrelations(
    projects, tasks, focusSessions, focusResult.projectAnalyses, today
  ));

  // 3. Task-Focus correlations
  allInsights.push(...analyzeTaskFocusCorrelations(
    focusResult.taskAnalyses
  ));

  // 4. Recurring-Project correlations
  allInsights.push(...analyzeRecurringProjectCorrelations(
    recurringTasks, projects, tasks, today
  ));

  // 5. Goal stagnation (independent of goal-project links)
  allInsights.push(...analyzeGoalStagnation(
    goalResult.analyses, goals
  ));

  // Deduplicate insights with same evidence
  const seen = new Set<string>();
  const uniqueInsights: ContextualInsight[] = [];
  for (const insight of allInsights) {
    const key = `${insight.type}:${insight.evidence.taskIds.sort().join(',')}:${insight.evidence.projectIds.sort().join(',')}:${insight.evidence.goalIds.sort().join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueInsights.push(insight);
  }

  // Sort by level priority
  const levelOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  uniqueInsights.sort((a, b) => (levelOrder[a.level] ?? 99) - (levelOrder[b.level] ?? 99));

  // Summary
  const insightsByType: Record<string, number> = {};
  for (const insight of uniqueInsights) {
    insightsByType[insight.type] = (insightsByType[insight.type] ?? 0) + 1;
  }

  return {
    generatedAt: Date.now(),
    insights: uniqueInsights,
    summary: {
      totalInsights: uniqueInsights.length,
      criticalInsights: uniqueInsights.filter((i) => i.level === 'critical').length,
      highInsights: uniqueInsights.filter((i) => i.level === 'high').length,
      insightsByType,
    },
  };
}

export type { ContextualAnalysisConfig as ContextualIntelligenceConfig };
export { DEFAULT_CONTEXTUAL_CONFIG as DEFAULT_CONTEXTUAL_INTELLIGENCE_CONFIG };