// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Risk Detection Analyzer
// Identifies situations that deserve user attention.
// ─────────────────────────────────────────────────────────────

import { t as translate } from '../lib/i18n';
import type {
  IntelligenceConfig,
  IntelligenceContext,
  RiskAlert,
} from './types';

function dateDiffDays(a: string, b: string): number {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.round(ms / 86_400_000);
}

function levelForPriority(priority: string): 'low' | 'medium' | 'high' {
  if (priority === 'high') return 'high';
  if (priority === 'medium') return 'medium';
  return 'low';
}

export function detectRisks(context: IntelligenceContext, config: IntelligenceConfig): RiskAlert[] {
  const { tasks, projects, today } = context;
  const alerts: RiskAlert[] = [];
  const overdueTitle = translate('intelligence.risk.overdue.title');
  const upcomingTitle = translate('intelligence.risk.upcoming.title');
  const inactivityTitle = translate('intelligence.risk.inactivity.title');

  // ── A. Overdue tasks ──────────────────────────────────────
  for (const t of tasks) {
    if (t.status === 'done') continue;
    if (!t.dueDate) continue;
    if (t.dueDate >= today) continue;

    const daysOverdue = dateDiffDays(t.dueDate, today);
    alerts.push({
      type: 'overdue_task',
      level: levelForPriority(t.priority),
      title: overdueTitle,
      description: translate('intelligence.risk.overdue.desc', { title: t.title }),
      justification: translate(
        daysOverdue === 1 ? 'intelligence.risk.overdue.just.one' : 'intelligence.risk.overdue.just.other',
        { date: t.dueDate, days: daysOverdue },
      ),
      relatedId: t.id,
      relatedTitle: t.title,
      date: t.dueDate,
      days: daysOverdue,
    });
  }

  // ── B. Upcoming deadlines ─────────────────────────────────
  const horizon = addDays(today, config.upcomingHorizonDays);
  for (const t of tasks) {
    if (t.status === 'done') continue;
    if (!t.dueDate) continue;
    if (t.dueDate < today) continue;
    if (t.dueDate > horizon) continue;

    const daysUntil = dateDiffDays(today, t.dueDate);
    const level = daysUntil <= 3 ? 'medium' : 'low';
    const description = daysUntil === 0
      ? translate('intelligence.risk.upcoming.descToday', { title: t.title })
      : translate(
          daysUntil === 1 ? 'intelligence.risk.upcoming.desc.one' : 'intelligence.risk.upcoming.desc.other',
          { title: t.title, days: daysUntil },
        );
    const justification = daysUntil === 0
      ? translate('intelligence.risk.upcoming.justToday', { date: t.dueDate })
      : translate(
          daysUntil === 1 ? 'intelligence.risk.upcoming.just.one' : 'intelligence.risk.upcoming.just.other',
          { date: t.dueDate, days: daysUntil },
        );
    alerts.push({
      type: 'upcoming_deadline',
      level,
      title: upcomingTitle,
      description,
      justification,
      relatedId: t.id,
      relatedTitle: t.title,
      date: t.dueDate,
      days: daysUntil,
    });
  }

  // ── C. Project inactivity ─────────────────────────────────
  // Only flag when there is reliable data: project has tasks and we can check task updates.
  const projectTaskUpdatedAt = new Map<string, number>();
  const projectHasTasks = new Set<string>();
  for (const t of tasks) {
    if (!t.projectId) continue;
    projectHasTasks.add(t.projectId);
    const prev = projectTaskUpdatedAt.get(t.projectId) ?? 0;
    if (t.updatedAt > prev) projectTaskUpdatedAt.set(t.projectId, t.updatedAt);
  }

  const inactivityMs = config.projectInactivityDays * 86_400_000;
  const nowMs = Date.now();
  for (const p of projects) {
    if (p.archived) continue;
    if (p.status === 'completed') continue;
    if (!projectHasTasks.has(p.id)) continue;

    const lastActivity = projectTaskUpdatedAt.get(p.id) ?? p.updatedAt;
    if (nowMs - lastActivity > inactivityMs) {
      const daysInactive = Math.round((nowMs - lastActivity) / 86_400_000);
      alerts.push({
        type: 'project_inactivity',
        level: 'low',
        title: inactivityTitle,
        description: translate('intelligence.risk.inactivity.desc', { name: p.name }),
        justification: translate(
          daysInactive === 1 ? 'intelligence.risk.inactivity.just.one' : 'intelligence.risk.inactivity.just.other',
          { days: daysInactive },
        ),
        relatedId: p.id,
        relatedTitle: p.name,
        date: null,
        days: daysInactive,
      });
    }
  }

  const levelOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  alerts.sort((a, b) => {
    const la = levelOrder[a.level] ?? 99;
    const lb = levelOrder[b.level] ?? 99;
    if (la !== lb) return la - lb;
    const da = a.date ?? '';
    const db = b.date ?? '';
    return da.localeCompare(db);
  });

  return alerts.slice(0, config.maxRiskResults);
}

function addDays(key: string, n: number): string {
  const d = new Date(key);
  d.setDate(d.getDate() + n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
