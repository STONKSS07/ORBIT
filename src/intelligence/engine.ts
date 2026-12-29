// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Engine
// Orchestrates context building, analysis, and recommendations.
// ─────────────────────────────────────────────────────────────

import { buildContext } from './context';
import { analyzePriorities } from './priorities';
import { detectRisks } from './risks';
import { buildRecommendations } from './recommendations';
import { analyzeGoals } from './analyzers/goals';
import { analyzeFocus } from './analyzers/focus';
import { analyzeContextual } from './analyzers/contextual';
import type { AppData } from '../data/types';
import type {
  IntelligenceConfig,
  IntelligenceContext,
  IntelligenceResult,
} from './types';
import { DEFAULT_INTELLIGENCE_CONFIG } from './types';

export { DEFAULT_INTELLIGENCE_CONFIG } from './types';

/** Run a full intelligence analysis over live ORBIT data.
 * Pure function — no side effects, no data mutation, deterministic output.
 */
export function runIntelligence(data: AppData, config?: Partial<IntelligenceConfig>): IntelligenceResult {
  const cfg = { ...DEFAULT_INTELLIGENCE_CONFIG, ...config };
  const context = buildContext(data);

  // Core analyses (always run)
  const priorities = analyzePriorities(context, cfg);
  const risks = detectRisks(context, cfg);

  const overdueCount = risks.filter((r) => r.type === 'overdue_task').length;
  const upcomingCount = risks.filter((r) => r.type === 'upcoming_deadline').length;

  // Extended analyses (only for Intelligent/Advanced profiles)
  // Profile is determined by the caller via config flags
  let goals: IntelligenceResult['goals'];
  let focus: IntelligenceResult['focus'];
  let contextual: IntelligenceResult['contextual'];

  if (cfg.enableGoalIntelligence) {
    goals = analyzeGoals(context, cfg.goalConfig);
  }

  if (cfg.enableFocusIntelligence) {
    focus = analyzeFocus(context, cfg.focusConfig);
  }

  if (cfg.enableContextualIntelligence && goals && focus) {
    contextual = analyzeContextual(context, goals, focus, priorities, risks, cfg.contextualConfig);
  }

  // Build recommendations including extended analyses
  const recommendations = buildRecommendations(priorities, risks, goals, focus, contextual);

  return {
    generatedAt: Date.now(),
    priorities,
    risks,
    recommendations,
    summary: {
      tasksNeedingAttention: priorities.filter((p) => p.classification === 'critical' || p.classification === 'high').length,
      overdueCount,
      upcomingCount,
      riskCount: risks.length,
    },
    goals,
    focus,
    contextual,
  };
}

export type { IntelligenceContext };
