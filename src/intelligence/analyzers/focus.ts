// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Focus Intelligence Analyzer
// Analyzes focus sessions: patterns, duration, distribution, task links.
// Pure TypeScript, deterministic, no external dependencies.
// ─────────────────────────────────────────────────────────────

import type { FocusSession, Task, Project, DateKey } from '../../data/types';
import { t as translate } from '../../lib/i18n';
import type { IntelligenceContext } from '../types';

/** Focus session with enriched data. */
export interface EnrichedFocusSession {
  session: FocusSession;
  taskTitle: string | null;
  projectName: string | null;
  dateKey: DateKey;
  durationMinutes: number;
}

/** Aggregated focus statistics for a time period. */
export interface FocusPeriodStats {
  periodStart: DateKey;
  periodEnd: DateKey;
  totalSessions: number;
  totalMinutes: number;
  averageMinutesPerSession: number;
  sessionsByDate: Map<DateKey, { count: number; minutes: number }>;
  sessionsByMode: Map<string, { count: number; minutes: number }>;
}

/** Analysis of focus sessions linked to a specific task. */
export interface TaskFocusAnalysis {
  taskId: string;
  taskTitle: string;
  projectId: string | null;
  projectName: string | null;
  sessionCount: number;
  totalMinutes: number;
  averageMinutesPerSession: number;
  firstSessionDate: DateKey | null;
  lastSessionDate: DateKey | null;
  isTaskCompleted: boolean;
  /** Sessions occurred but task remains open. */
  hasSessionsButPending: boolean;
}

/** Analysis of focus sessions linked to a project. */
export interface ProjectFocusAnalysis {
  projectId: string;
  projectName: string;
  sessionCount: number;
  totalMinutes: number;
  linkedTaskCount: number;
  sessionsByTask: Map<string, { taskTitle: string; minutes: number; count: number }>;
}

/** Result of a full focus intelligence analysis. */
export interface FocusIntelligenceResult {
  generatedAt: number;
  /** All focus sessions enriched with task/project names. */
  enrichedSessions: EnrichedFocusSession[];
  /** Overall statistics for the available history. */
  overallStats: FocusPeriodStats;
  /** Per-task focus analysis (only tasks with sessions). */
  taskAnalyses: TaskFocusAnalysis[];
  /** Per-project focus analysis (only projects with sessions). */
  projectAnalyses: ProjectFocusAnalysis[];
  /** Detected patterns. */
  patterns: FocusPattern[];
  /** Summary counts. */
  summary: {
    totalSessions: number;
    totalMinutes: number;
    averageMinutesPerSession: number;
    sessionsWithTask: number;
    sessionsWithoutTask: number;
    uniqueTasksWithSessions: number;
    uniqueProjectsWithSessions: number;
    dateRange: { start: DateKey | null; end: DateKey | null };
  };
}

/** A detected pattern in focus behavior. */
export interface FocusPattern {
  type: 'temporal_concentration' | 'task_persistence' | 'project_focus' | 'consistent_rhythm';
  title: string;
  description: string;
  evidence: string[];
  confidence: 'low' | 'medium' | 'high';
  relatedEntityIds: string[];
}

/** Configuration for focus analysis. */
export interface FocusAnalysisConfig {
  /** Minimum sessions required to detect a pattern. */
  minSessionsForPattern: number;
  /** Days to look back for recent activity (0 = all history). */
  recentWindowDays: number;
}

/** Default configuration. */
export const DEFAULT_FOCUS_CONFIG: FocusAnalysisConfig = {
  minSessionsForPattern: 3,
  recentWindowDays: 0,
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
 * Convert timestamp to DateKey.
 */
function timestampToDateKey(ts: number): DateKey {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Enrich focus sessions with task and project names.
 */
function enrichSessions(
  sessions: FocusSession[],
  tasks: Task[],
  projects: Project[]
): EnrichedFocusSession[] {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  return sessions.map((session) => {
    const task = session.taskId ? taskMap.get(session.taskId) : null;
    const project = task ? projectMap.get(task.projectId!) : null;
    const dateKey = timestampToDateKey(session.startedAt);
    const durationMinutes = Math.round(session.durationMs / 60_000);

    return {
      session,
      taskTitle: task?.title ?? null,
      projectName: project?.name ?? null,
      dateKey,
      durationMinutes,
    };
  });
}

/**
 * Calculate overall statistics for a set of enriched sessions.
 */
function calculateOverallStats(
  enriched: EnrichedFocusSession[],
  recentWindowDays: number,
  today: DateKey
): FocusPeriodStats {
  const filtered = recentWindowDays > 0
    ? enriched.filter((s) => diffDays(today, s.dateKey) <= recentWindowDays)
    : enriched;

  if (filtered.length === 0) {
    return {
      periodStart: today,
      periodEnd: today,
      totalSessions: 0,
      totalMinutes: 0,
      averageMinutesPerSession: 0,
      sessionsByDate: new Map(),
      sessionsByMode: new Map(),
    };
  }

  const dates = filtered.map((s) => s.dateKey).sort();
  const periodStart = dates[0];
  const periodEnd = dates[dates.length - 1];

  const sessionsByDate = new Map<DateKey, { count: number; minutes: number }>();
  const sessionsByMode = new Map<string, { count: number; minutes: number }>();

  let totalMinutes = 0;

  for (const s of filtered) {
    // By date
    const dateEntry = sessionsByDate.get(s.dateKey) ?? { count: 0, minutes: 0 };
    dateEntry.count += 1;
    dateEntry.minutes += s.durationMinutes;
    sessionsByDate.set(s.dateKey, dateEntry);

    // By mode
    const modeEntry = sessionsByMode.get(s.session.mode) ?? { count: 0, minutes: 0 };
    modeEntry.count += 1;
    modeEntry.minutes += s.durationMinutes;
    sessionsByMode.set(s.session.mode, modeEntry);

    totalMinutes += s.durationMinutes;
  }

  return {
    periodStart,
    periodEnd,
    totalSessions: filtered.length,
    totalMinutes,
    averageMinutesPerSession: Math.round(totalMinutes / filtered.length),
    sessionsByDate,
    sessionsByMode,
  };
}



/**
 * Detect patterns in focus behavior.
 */
function detectPatterns(
  enriched: EnrichedFocusSession[],
  taskAnalyses: TaskFocusAnalysis[],
  config: FocusAnalysisConfig
): FocusPattern[] {
  const patterns: FocusPattern[] = [];

  if (enriched.length < config.minSessionsForPattern) return patterns;

  // Pattern 1: Temporal concentration - sessions clustered on few days
  const sessionsByDate = new Map<DateKey, number>();
  for (const s of enriched) {
    sessionsByDate.set(s.dateKey, (sessionsByDate.get(s.dateKey) ?? 0) + 1);
  }

  const totalDays = sessionsByDate.size;
  const totalSessions = enriched.length;
  const avgSessionsPerDay = totalSessions / Math.max(1, totalDays);
  const maxSessionsInDay = Math.max(...sessionsByDate.values());

  if (totalDays >= 3 && maxSessionsInDay >= 3 && maxSessionsInDay > avgSessionsPerDay * 2) {
    patterns.push({
      type: 'temporal_concentration',
      title: translate('intelligence.focus.pattern.concentration.title'),
      description: translate('intelligence.focus.pattern.concentration.desc', {
        max: maxSessionsInDay,
        avg: avgSessionsPerDay.toFixed(1),
      }),
      evidence: [
        translate('intelligence.focus.pattern.concentration.ev1', {
          sessions: totalSessions,
          days: totalDays,
        }),
        translate('intelligence.focus.pattern.concentration.ev2', {
          max: maxSessionsInDay,
        }),
      ],
      confidence: totalSessions >= 10 ? 'high' : 'medium',
      relatedEntityIds: [],
    });
  }

  // Pattern 2: Task persistence - sessions on same task over multiple days
  for (const taskAnalysis of taskAnalyses) {
    if (taskAnalysis.sessionCount >= config.minSessionsForPattern) {
      const enrichedForTask = enriched.filter((s) => s.session.taskId === taskAnalysis.taskId);
      const uniqueDays = new Set(enrichedForTask.map((s) => s.dateKey)).size;

      if (uniqueDays >= 3 && taskAnalysis.hasSessionsButPending) {
        patterns.push({
          type: 'task_persistence',
          title: translate('intelligence.focus.pattern.persistence.title', {
            title: taskAnalysis.taskTitle,
          }),
          description: translate('intelligence.focus.pattern.persistence.desc', {
            sessions: taskAnalysis.sessionCount,
            days: uniqueDays,
          }),
          evidence: [
            translate(
              taskAnalysis.sessionCount === 1
                ? 'intelligence.focus.pattern.persistence.evSessions.one'
                : 'intelligence.focus.pattern.persistence.evSessions.other',
              { count: taskAnalysis.sessionCount },
            ),
            translate(
              uniqueDays === 1
                ? 'intelligence.focus.pattern.persistence.evDays.one'
                : 'intelligence.focus.pattern.persistence.evDays.other',
              { count: uniqueDays },
            ),
            translate('intelligence.focus.pattern.persistence.evMinutes', {
              minutes: taskAnalysis.totalMinutes,
            }),
            translate('intelligence.focus.pattern.persistence.evStatus', {
              status: taskAnalysis.isTaskCompleted
                ? translate('labels.taskStatus.done')
                : translate('intelligence.focus.statusPending'),
            }),
          ],
          confidence: taskAnalysis.sessionCount >= 5 ? 'high' : 'medium',
          relatedEntityIds: [taskAnalysis.taskId],
        });
      }
    }
  }

  // Pattern 3: Project focus - multiple tasks in same project have sessions
  // (requires task->project mapping, skipped for now)

  // Pattern 4: Consistent rhythm - regular daily/weekly sessions
  if (totalDays >= 7) {
    const dayCounts = Array.from(sessionsByDate.values()).sort((a, b) => b - a);
    const variance = dayCounts.reduce((sum, c) => sum + Math.pow(c - avgSessionsPerDay, 2), 0) / dayCounts.length;
    const cv = avgSessionsPerDay > 0 ? Math.sqrt(variance) / avgSessionsPerDay : 0;

    if (cv < 0.5 && avgSessionsPerDay >= 1) {
      patterns.push({
        type: 'consistent_rhythm',
        title: translate('intelligence.focus.pattern.rhythm.title'),
        description: translate('intelligence.focus.pattern.rhythm.desc', {
          avg: avgSessionsPerDay.toFixed(1),
        }),
        evidence: [
          translate('intelligence.focus.pattern.rhythm.evDays', { days: totalDays }),
          translate('intelligence.focus.pattern.rhythm.evAvg', { avg: avgSessionsPerDay.toFixed(1) }),
          translate('intelligence.focus.pattern.rhythm.evCv', { cv: (cv * 100).toFixed(0) }),
        ],
        confidence: totalSessions >= 14 ? 'high' : 'medium',
        relatedEntityIds: [],
      });
    }
  }

  return patterns;
}

/**
 * Run focus intelligence analysis on the full context.
 */
export function analyzeFocus(
  context: IntelligenceContext,
  config: FocusAnalysisConfig = DEFAULT_FOCUS_CONFIG
): FocusIntelligenceResult {
  const { focusSessions, tasks, projects, today } = context;

  // Enrich sessions
  const enriched = enrichSessions(focusSessions, tasks, projects);

  // Calculate overall stats
  const overallStats = calculateOverallStats(enriched, config.recentWindowDays, today);

  // Analyze per-task (need tasks for project names)
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const sessionsByTask = new Map<string, EnrichedFocusSession[]>();
  for (const s of enriched) {
    if (!s.session.taskId) continue;
    const existing = sessionsByTask.get(s.session.taskId) ?? [];
    existing.push(s);
    sessionsByTask.set(s.session.taskId, existing);
  }

  const taskAnalyses: TaskFocusAnalysis[] = [];
  for (const [taskId, sessions] of sessionsByTask) {
    const task = taskMap.get(taskId);
    if (!task) continue;

    const totalMinutes = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
    const dates = sessions.map((s) => s.dateKey).sort();

    taskAnalyses.push({
      taskId,
      taskTitle: task.title,
      projectId: task.projectId,
      projectName: task.projectId ? projectMap.get(task.projectId)?.name ?? null : null,
      sessionCount: sessions.length,
      totalMinutes,
      averageMinutesPerSession: Math.round(totalMinutes / sessions.length),
      firstSessionDate: dates[0] ?? null,
      lastSessionDate: dates[dates.length - 1] ?? null,
      isTaskCompleted: task.status === 'done',
      hasSessionsButPending: task.status !== 'done',
    });
  }

  // Analyze per-project
  const sessionsByProject = new Map<string, EnrichedFocusSession[]>();
  for (const s of enriched) {
    if (!s.session.taskId) continue;
    const task = taskMap.get(s.session.taskId);
    if (!task?.projectId) continue;
    const existing = sessionsByProject.get(task.projectId) ?? [];
    existing.push(s);
    sessionsByProject.set(task.projectId, existing);
  }

  const projectAnalyses: ProjectFocusAnalysis[] = [];
  for (const [projectId, sessions] of sessionsByProject) {
    const project = projectMap.get(projectId);
    if (!project) continue;

    const totalMinutes = sessions.reduce((sum, s) => sum + s.durationMinutes, 0);
    const sessionsByTask = new Map<string, { taskTitle: string; minutes: number; count: number }>();

    for (const s of sessions) {
      if (!s.session.taskId) continue;
      const task = taskMap.get(s.session.taskId);
      if (!task) continue;

      const existing = sessionsByTask.get(task.id) ?? { taskTitle: task.title, minutes: 0, count: 0 };
      existing.minutes += s.durationMinutes;
      existing.count += 1;
      sessionsByTask.set(task.id, existing);
    }

    projectAnalyses.push({
      projectId,
      projectName: project.name,
      sessionCount: sessions.length,
      totalMinutes,
      linkedTaskCount: sessionsByTask.size,
      sessionsByTask,
    });
  }

  // Detect patterns
  const patterns = detectPatterns(enriched, taskAnalyses, config);

  // Summary
  const sessionsWithTask = enriched.filter((s) => s.session.taskId !== null).length;
  const sessionsWithoutTask = enriched.length - sessionsWithTask;
  const uniqueTasksWithSessions = taskAnalyses.length;
  const uniqueProjectsWithSessions = projectAnalyses.length;
  const averageMinutesPerSession = enriched.length > 0
    ? Math.round(overallStats.totalMinutes / enriched.length)
    : 0;

  const dateKeys = enriched.map((s) => s.dateKey).sort();
  const dateRange = {
    start: dateKeys[0] ?? null,
    end: dateKeys[dateKeys.length - 1] ?? null,
  };

  return {
    generatedAt: Date.now(),
    enrichedSessions: enriched,
    overallStats,
    taskAnalyses,
    projectAnalyses,
    patterns,
    summary: {
      totalSessions: enriched.length,
      totalMinutes: overallStats.totalMinutes,
      averageMinutesPerSession,
      sessionsWithTask,
      sessionsWithoutTask,
      uniqueTasksWithSessions,
      uniqueProjectsWithSessions,
      dateRange,
    },
  };
}

export type { FocusAnalysisConfig as FocusIntelligenceConfig };
export { DEFAULT_FOCUS_CONFIG as DEFAULT_FOCUS_INTELLIGENCE_CONFIG };