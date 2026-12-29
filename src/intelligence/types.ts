// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — shared types
// Pure TypeScript, no dependencies, deterministic by design.
// ─────────────────────────────────────────────────────────────

import type { AppData, DateKey, Priority, Project, RecurringTask, Task } from '../data/types';
import type { GoalIntelligenceResult, GoalAnalysisConfig } from './analyzers/goals';
import type { FocusIntelligenceResult, FocusAnalysisConfig } from './analyzers/focus';
import type { ContextualIntelligenceResult, ContextualAnalysisConfig } from './analyzers/contextual';

export type { GoalIntelligenceResult, GoalAnalysisConfig };
export type { FocusIntelligenceResult, FocusAnalysisConfig };
export type { ContextualIntelligenceResult, ContextualAnalysisConfig };

/** Level of attention for an alert or recommendation. */
export type AttentionLevel = 'low' | 'medium' | 'high' | 'critical';

/** Classification for a smart priority recommendation. */
export type PriorityClass = 'critical' | 'high' | 'medium' | 'low';

/** Type of detected risk. */
export type RiskType = 'overdue_task' | 'upcoming_deadline' | 'project_inactivity';

/** Origin of a recommendation — which analysis produced it. */
export type RecommendationOrigin =
  | 'smart_priorities'
  | 'risk_overdue'
  | 'risk_upcoming_deadline'
  | 'risk_project_inactivity'
  | 'goal_intelligence'
  | 'focus_intelligence'
  | 'contextual_intelligence';

/** A single task priority recommendation. */
export interface PriorityRecommendation {
  taskId: string;
  title: string;
  priority: Priority;
  status: string;
  dueDate: DateKey | null;
  projectId: string | null;
  projectName: string | null;
  classification: PriorityClass;
  score: number;
  reasons: string[];
}

/** A single detected risk alert. */
export interface RiskAlert {
  type: RiskType;
  level: AttentionLevel;
  title: string;
  description: string;
  justification: string;
  relatedId: string;
  relatedTitle: string;
  date: DateKey | null;
  days?: number;
}

/** A single user-facing recommendation. */
export interface Recommendation {
  id: string;
  origin: RecommendationOrigin;
  text: string;
  level: AttentionLevel;
}

/** Aggregated result of a full intelligence run. */
export interface IntelligenceResult {
  generatedAt: number;
  priorities: PriorityRecommendation[];
  risks: RiskAlert[];
  recommendations: Recommendation[];
  summary: {
    tasksNeedingAttention: number;
    overdueCount: number;
    upcomingCount: number;
    riskCount: number;
  };
  /** Goal intelligence analysis (Intelligent/Advanced profiles). */
  goals?: GoalIntelligenceResult;
  /** Focus intelligence analysis (Intelligent/Advanced profiles). */
  focus?: FocusIntelligenceResult;
  /** Cross-module contextual intelligence (Intelligent/Advanced profiles). */
  contextual?: ContextualIntelligenceResult;
}

/** Snapshot of ORBIT data prepared for analysis. Read-only view. */
export interface IntelligenceContext {
  tasks: Task[];
  projects: Project[];
  goals: AppData['goals'];
  recurringTasks: RecurringTask[];
  focusSessions: AppData['focusSessions'];
  activity: AppData['activity'];
  today: DateKey;
}

/** Configuration for the intelligence engine. */
export interface IntelligenceConfig {
  /** Days within which a deadline is considered "upcoming". */
  upcomingHorizonDays: number;
  /** Days of inactivity after which a project is flagged. */
  projectInactivityDays: number;
  /** Maximum number of priority recommendations to return. */
  maxPriorityResults: number;
  /** Maximum number of risk alerts to return. */
  maxRiskResults: number;
  /** Enable goal intelligence analysis. */
  enableGoalIntelligence?: boolean;
  /** Enable focus intelligence analysis. */
  enableFocusIntelligence?: boolean;
  /** Enable cross-module contextual intelligence. */
  enableContextualIntelligence?: boolean;
  /** Goal analysis configuration. */
  goalConfig?: import('./analyzers/goals').GoalAnalysisConfig;
  /** Focus analysis configuration. */
  focusConfig?: import('./analyzers/focus').FocusAnalysisConfig;
  /** Contextual analysis configuration. */
  contextualConfig?: import('./analyzers/contextual').ContextualAnalysisConfig;
}

export const DEFAULT_INTELLIGENCE_CONFIG: IntelligenceConfig = {
  upcomingHorizonDays: 7,
  projectInactivityDays: 14,
  maxPriorityResults: 20,
  maxRiskResults: 50,
  enableGoalIntelligence: true,
  enableFocusIntelligence: true,
  enableContextualIntelligence: true,
};
