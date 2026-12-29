// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Runtime Notification Localizer
// Resolves localized notification copy from structured i18n
// metadata AND provides backward-compatible fallback parsing
// for legacy persisted notifications without `i18n` metadata.
// Pure TypeScript, independent of React.
// ─────────────────────────────────────────────────────────────

import { t as defaultTranslate } from '../../lib/i18n';
import type { TranslationParams } from '../../lib/i18n/types';
import type { ProactiveNotification, ProactiveNotificationI18n, ProactiveNotificationI18nPart } from './types';

export type TranslateFn = (key: string, params?: TranslationParams) => string;

export interface ResolvedNotificationCopy {
  title: string;
  description: string;
  justification: string;
  actionLabel?: string;
}

function resolveNestedParams(
  base: TranslationParams | undefined,
  nested: ProactiveNotificationI18n['nestedParams'],
  translate: TranslateFn,
): TranslationParams | undefined {
  if (!nested) return base;
  const merged: TranslationParams = { ...(base ?? {}) };
  for (const [paramKey, part] of Object.entries(nested)) {
    merged[paramKey] = translate(part.key, part.params);
  }
  return merged;
}

function resolveParts(
  parts: ProactiveNotificationI18nPart[],
  separator: string,
  suffix: string,
  translate: TranslateFn,
): string {
  return parts.map((p) => translate(p.key, p.params)).join(separator) + suffix;
}

function resolvePluralKey(
  singleKey: string | undefined,
  oneKey: string | undefined,
  otherKey: string | undefined,
  pluralCount: number | undefined,
  params: TranslationParams | undefined,
  translate: TranslateFn,
): string | null {
  if (singleKey) return translate(singleKey, params);
  if (oneKey || otherKey) {
    const key = pluralCount === 1 ? (oneKey ?? otherKey!) : (otherKey ?? oneKey!);
    return translate(key, params);
  }
  return null;
}

function localizeRelativeWhen(raw: string, translate: TranslateFn): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'today') return translate('proactive.relative.today');
  if (lower === 'tomorrow') return translate('proactive.relative.tomorrow');
  const inDays = lower.match(/^in\s+(\d+)\s+days?$/);
  if (inDays) return translate('proactive.relative.inDays', { days: Number(inDays[1]) });
  return raw;
}

function localizeActionLabel(label: string | undefined, translate: TranslateFn): string | undefined {
  if (!label) return label;
  switch (label) {
    case 'Open task':
      return translate('proactive.action.openTask');
    case 'Open tasks':
      return translate('proactive.action.openTasks');
    case 'Open project':
      return translate('proactive.action.openProject');
    case 'Open goal':
      return translate('proactive.action.openGoal');
    case 'Open recurring task':
      return translate('proactive.action.openRecurring');
    default:
      return label;
  }
}

function localizeProjectPart(part: string, translate: TranslateFn): string {
  const trimmed = part.trim();
  let m = trimmed.match(/^(\d+) overdue tasks?$/);
  if (m) {
    const count = Number(m[1]);
    return translate(count === 1 ? 'proactive.project.part.overdue.one' : 'proactive.project.part.overdue.other', { count });
  }
  m = trimmed.match(/^deadline in (\d+) days?$/);
  if (m) {
    const days = Number(m[1]);
    return translate(days === 1 ? 'proactive.project.part.deadlineIn.one' : 'proactive.project.part.deadlineIn.other', { days });
  }
  m = trimmed.match(/^(\d+) days? past deadline$/);
  if (m) {
    const days = Number(m[1]);
    return translate(days === 1 ? 'proactive.project.part.deadlinePast.one' : 'proactive.project.part.deadlinePast.other', { days });
  }
  m = trimmed.match(/^no activity for (\d+) days?$/);
  if (m) {
    const days = Number(m[1]);
    return translate(days === 1 ? 'proactive.project.part.inactive.one' : 'proactive.project.part.inactive.other', { days });
  }
  return trimmed;
}

function localizeGoalPart(part: string, translate: TranslateFn): string {
  const trimmed = part.trim();
  let m = trimmed.match(/^(\d+) day\(s\) past target date$/);
  if (m) {
    const days = Number(m[1]);
    return translate(days === 1 ? 'proactive.goal.part.overdue.one' : 'proactive.goal.part.overdue.other', { days });
  }
  m = trimmed.match(/^no updates for (\d+) day\(s\)$/);
  if (m) {
    const days = Number(m[1]);
    return translate(days === 1 ? 'proactive.goal.part.noUpdates.one' : 'proactive.goal.part.noUpdates.other', { days });
  }
  if (trimmed === 'progress behind expected pace') return translate('proactive.goal.part.behindPace');
  if (trimmed === 'no target date set') return translate('proactive.goal.part.noTargetDate');
  return trimmed;
}

function localizeLegacyNotification(
  notification: ProactiveNotification,
  translate: TranslateFn,
): ResolvedNotificationCopy {
  let title = notification.title;
  let description = notification.description;
  let justification = notification.justification;
  const actionLabel = localizeActionLabel(notification.action?.label, translate);

  // 1. Deadline approaching
  if (notification.category === 'deadline') {
    const tm = title.match(/^Deadline approaching: (.+)$/);
    if (tm) title = translate('proactive.deadline.title', { title: tm[1] });

    const dmp = description.match(/^Task "(.+)" is due (today|tomorrow|in \d+ days?) \(project: (.+)\)\.$/);
    const dm = description.match(/^Task "(.+)" is due (today|tomorrow|in \d+ days?)\.$/);
    if (dmp) {
      description = translate('proactive.deadline.descWithProject', {
        title: dmp[1],
        when: localizeRelativeWhen(dmp[2], translate),
        project: dmp[3],
      });
    } else if (dm) {
      description = translate('proactive.deadline.desc', {
        title: dm[1],
        when: localizeRelativeWhen(dm[2], translate),
      });
    }

    const jm = justification.match(/^Due date: ([^,]+), (\d+) day\(s\) remaining\.$/);
    if (jm) {
      const days = Number(jm[2]);
      const key = days === 0
        ? 'proactive.deadline.just.zero'
        : days === 1
          ? 'proactive.deadline.just.one'
          : 'proactive.deadline.just.other';
      justification = translate(key, { date: jm[1], days });
    }
  }

  // 2. Overdue tasks
  else if (notification.category === 'overdue') {
    let m = title.match(/^Project "(.+)" has (\d+) overdue tasks?$/);
    if (m) {
      const count = Number(m[2]);
      title = translate(
        count === 1 ? 'proactive.overdue.projectTitle.one' : 'proactive.overdue.projectTitle.other',
        { project: m[1], count },
      );
    } else {
      m = title.match(/^(\d+) overdue tasks? \(no project\)$/);
      if (m) {
        const count = Number(m[1]);
        title = translate(
          count === 1 ? 'proactive.overdue.noProjectTitle.one' : 'proactive.overdue.noProjectTitle.other',
          { count },
        );
      }
    }

    const dh = description.match(/^(\d+) tasks? overdue \((\d+) high priority\)$/);
    const dp = description.match(/^(\d+) tasks? overdue$/);
    if (dh) {
      const count = Number(dh[1]);
      description = translate(
        count === 1 ? 'proactive.overdue.descHigh.one' : 'proactive.overdue.descHigh.other',
        { count, high: Number(dh[2]) },
      );
    } else if (dp) {
      const count = Number(dp[1]);
      description = translate(
        count === 1 ? 'proactive.overdue.desc.one' : 'proactive.overdue.desc.other',
        { count },
      );
    }

    const jp = justification.match(/^(\d+) tasks? overdue in project "(.+)": (.+)$/);
    const jn = justification.match(/^(\d+) tasks? overdue without project: (.+)$/);
    if (jp) {
      const count = Number(jp[1]);
      justification = translate(
        count === 1 ? 'proactive.overdue.projectJust.one' : 'proactive.overdue.projectJust.other',
        { count, project: jp[2], tasks: jp[3] },
      );
    } else if (jn) {
      const count = Number(jn[1]);
      justification = translate(
        count === 1 ? 'proactive.overdue.noProjectJust.one' : 'proactive.overdue.noProjectJust.other',
        { count, tasks: jn[2] },
      );
    }
  }

  // 3. Project alerts
  else if (notification.category === 'project') {
    const tm = title.match(/^Project "(.+)" needs attention$/);
    if (tm) title = translate('proactive.project.title', { project: tm[1] });

    if (description.endsWith('.')) {
      const parts = description.slice(0, -1).split(', ').map((p) => localizeProjectPart(p, translate));
      description = parts.join(', ') + '.';
    }

    if (justification.endsWith('.')) {
      const parts = justification.slice(0, -1).split('. ').map((seg) => {
        const hm = seg.match(/^Project "(.+)" \(([^,]+), ([^ ]+) priority\)$/);
        if (hm) {
          return translate('proactive.project.just.header', {
            project: hm[1],
            status: translate(`labels.projectStatus.${hm[2]}`),
            priority: translate(`labels.priority.${hm[3]}`),
          });
        }
        const tsm = seg.match(/^(\d+) open, (\d+) completed$/);
        if (tsm) return translate('proactive.project.just.tasks', { open: Number(tsm[1]), done: Number(tsm[2]) });
        const lam = seg.match(/^last activity (\d+) days? ago$/);
        if (lam) {
          const days = Number(lam[1]);
          return translate(days === 1 ? 'proactive.project.just.lastActivity.one' : 'proactive.project.just.lastActivity.other', { days });
        }
        return localizeProjectPart(seg, translate);
      });
      justification = parts.join('. ') + '.';
    }
  }

  // 4. Goal alerts
  else if (notification.category === 'goal') {
    const to = title.match(/^Goal "(.+)" is past its target date$/);
    const tr = title.match(/^Goal "(.+)" is at risk$/);
    if (to) title = translate('proactive.goal.titleOverdue', { title: to[1] });
    else if (tr) title = translate('proactive.goal.titleAtRisk', { title: tr[1] });

    const fb = description.match(/^Progress: (\d+)%$/);
    if (fb) {
      description = translate('proactive.goal.descFallback', { percent: Number(fb[1]) });
    } else if (description.endsWith('.')) {
      description = description.slice(0, -1).split(', ').map((p) => localizeGoalPart(p, translate)).join(', ') + '.';
    }

    if (justification.endsWith('.')) {
      const parts = justification.slice(0, -1).split('. ').map((seg) => {
        let m = seg.match(/^Goal: (.+)$/);
        if (m) return translate('proactive.goal.just.goal', { title: m[1] });
        m = seg.match(/^Progress: (\d+)\/(\d+) (.+) \((\d+)%\)$/);
        if (m) return translate('proactive.goal.just.progress', { current: Number(m[1]), target: Number(m[2]), unit: m[3], percent: Number(m[4]) });
        m = seg.match(/^Progress: (\d+)\/(\d+) \((\d+)%\)$/);
        if (m) return translate('proactive.goal.just.progressNoUnit', { current: Number(m[1]), target: Number(m[2]), percent: Number(m[3]) });
        m = seg.match(/^Target date: (.+)$/);
        if (m) return translate('proactive.goal.just.targetDate', { date: m[1] });
        if (seg === 'No target date') return translate('proactive.goal.just.noTargetDate');
        m = seg.match(/^Last updated (\d+) day\(s\) ago$/);
        if (m) {
          const days = Number(m[1]);
          return translate(days === 1 ? 'proactive.goal.just.lastUpdated.one' : 'proactive.goal.just.lastUpdated.other', { days });
        }
        if (seg === 'No recent progress updates') return translate('proactive.goal.just.noRecentUpdates');
        m = seg.match(/^(\d+) related task\(s\), (\d+) open$/);
        if (m) {
          const count = Number(m[1]);
          return translate(count === 1 ? 'proactive.goal.just.relatedTasks.one' : 'proactive.goal.just.relatedTasks.other', { count, open: Number(m[2]) });
        }
        if (seg === 'No explicitly linked tasks') return translate('proactive.goal.just.noLinkedTasks');
        return seg;
      });
      justification = parts.join('. ') + '.';
    }
  }

  // 5. Workload alerts
  else if (notification.category === 'workload') {
    const tm = title.match(/^High workload (today|tomorrow|in \d+ days?)$/);
    if (tm) title = translate('proactive.workload.title', { when: localizeRelativeWhen(tm[1], translate) });

    const dm = description.match(/^(\d+) tasks due (today|tomorrow|in \d+ days?)\.$/);
    if (dm) {
      description = translate('proactive.workload.desc', {
        count: Number(dm[1]),
        when: localizeRelativeWhen(dm[2], translate),
      });
    }

    const jm = justification.match(/^(\d+) tasks scheduled for ([^ ]+) \(threshold: (\d+)\)\. Tasks: (.+)$/);
    if (jm) {
      justification = translate('proactive.workload.just', {
        count: Number(jm[1]),
        date: jm[2],
        threshold: Number(jm[3]),
        tasks: jm[4],
      });
    }
  }

  // 6. Recurring alerts (legacy without i18n)
  else if (notification.category === 'recurring') {
    const tm = title.match(/^Recurring task "(.+)" has failed occurrences?$/);
    const dm = description.match(/^(\d+) failed occurrences? \(most recent: (\d+) days? ago\)$/);
    const count = dm ? Number(dm[1]) : 1;
    if (tm) {
      title = translate(
        count === 1 ? 'proactive.recurring.title.one' : 'proactive.recurring.title.other',
        { title: tm[1], count },
      );
    }
    if (dm) {
      description = translate(
        count === 1 ? 'proactive.recurring.description.one' : 'proactive.recurring.description.other',
        { count, daysAgo: Number(dm[2]) },
      );
    }
    const jm = justification.match(/^(\d+) failed occurrences? since ([^.]+)\./);
    if (jm) {
      const jCount = Number(jm[1]);
      justification = translate(
        jCount === 1 ? 'proactive.recurring.justification.one' : 'proactive.recurring.justification.other',
        { count: jCount, startDate: jm[2] },
      );
    }
  }

  // 7. Contextual alerts (legacy without i18n)
  else if (notification.category === 'contextual') {
    let m = title.match(/^Project "(.+)" has overdue tasks with recorded focus time$/);
    if (m) {
      title = translate('intelligence.contextual.projectTaskFocus.title', { project: m[1] });
      const dm = description.match(/^(\d+) overdue task\(s\), (\d+) focus session\(s\) \((\d+) min\) across (\d+) task\(s\)\.$/);
      if (dm) {
        description = translate('intelligence.contextual.projectTaskFocus.desc', {
          overdue: Number(dm[1]),
          sessions: Number(dm[2]),
          minutes: Number(dm[3]),
          tasks: Number(dm[4]),
        });
      }
      justification = translate('intelligence.contextual.projectTaskFocus.just');
    } else if ((m = title.match(/^Tasks in "(.+)" have focus sessions but remain incomplete$/))) {
      title = translate('intelligence.contextual.projectFocusPending.title', { project: m[1] });
      const dm = description.match(/^(\d+) task\(s\) with recorded focus time are still open\.$/);
      if (dm) {
        const count = Number(dm[1]);
        description = translate(
          count === 1 ? 'intelligence.contextual.projectFocusPending.desc.one' : 'intelligence.contextual.projectFocusPending.desc.other',
          { count },
        );
      }
      justification = translate('intelligence.contextual.projectFocusPending.just');
    } else if ((m = title.match(/^Task "(.+)" has repeated focus sessions but remains pending$/))) {
      title = translate('intelligence.contextual.taskFocusPending.title', { task: m[1] });
      const dm = description.match(/^(\d+) sessions over (\d+) day\(s\) \((\d+) min total\), task still open\.$/);
      if (dm) {
        description = translate('intelligence.contextual.taskFocusPending.desc', {
          sessions: Number(dm[1]),
          days: Number(dm[2]),
          minutes: Number(dm[3]),
        });
      }
      justification = translate('intelligence.contextual.taskFocusPending.just');
    } else if ((m = title.match(/^Recurring task "(.+)" has failures; related project has open(?:\/overdue)? tasks$/))) {
      title = translate('intelligence.contextual.recurringProject.title', { title: m[1] });
      const dmo = description.match(/^(\d+) recent failed occurrence\(s\); project "(.+)" has (\d+) open task\(s\), (\d+) overdue\.$/);
      const dm = description.match(/^(\d+) recent failed occurrence\(s\); project "(.+)" has (\d+) open task\(s\)\.$/);
      if (dmo) {
        description = translate('intelligence.contextual.recurringProject.descWithOverdue', {
          failures: Number(dmo[1]),
          project: dmo[2],
          open: Number(dmo[3]),
          overdue: Number(dmo[4]),
        });
      } else if (dm) {
        description = translate('intelligence.contextual.recurringProject.desc', {
          failures: Number(dm[1]),
          project: dm[2],
          open: Number(dm[3]),
        });
      }
      justification = translate('intelligence.contextual.recurringProject.just');
    } else if ((m = title.match(/^Goal "(.+)" has no recent updates$/))) {
      title = translate('intelligence.contextual.goalStagnation.title', { goal: m[1] });
      const dm = description.match(/^Last update was (\d+) days ago\. Progress: (\d+)%\.$/);
      if (dm) {
        description = translate('intelligence.contextual.goalStagnation.desc', {
          days: Number(dm[1]),
          percent: Number(dm[2]),
        });
      }
      justification = translate('intelligence.contextual.goalStagnation.just');
    }
  }

  return { title, description, justification, actionLabel };
}

/**
 * Resolve localized title/description/justification/actionLabel for any notification.
 * Uses structured `i18n` metadata when present, and falls back to legacy English
 * pattern translation for older persisted notifications so they adapt dynamically
 * when the user switches languages without losing notification state.
 */
export function resolveNotificationCopy(
  notification: ProactiveNotification,
  translate: TranslateFn = defaultTranslate,
): ResolvedNotificationCopy {
  const i18n = notification.i18n;
  if (!i18n) {
    return localizeLegacyNotification(notification, translate);
  }

  const baseTitleParams = i18n.pluralCount !== undefined && i18n.titleParams?.count === undefined
    ? { ...i18n.titleParams, count: i18n.pluralCount }
    : i18n.titleParams;
  const titleParams = resolveNestedParams(baseTitleParams, i18n.nestedParams, translate);
  const descParams = resolveNestedParams(i18n.descriptionParams, i18n.nestedParams, translate);
  const justParams = resolveNestedParams(i18n.justificationParams, i18n.nestedParams, translate);

  const title = resolvePluralKey(i18n.titleKey, i18n.titleKeyOne, i18n.titleKeyOther, i18n.pluralCount, titleParams, translate)
    ?? notification.title;

  const description = i18n.descriptionParts
    ? resolveParts(i18n.descriptionParts, i18n.descriptionSeparator ?? ', ', i18n.descriptionSuffix ?? '', translate)
    : (resolvePluralKey(i18n.descriptionKey, i18n.descriptionKeyOne, i18n.descriptionKeyOther, i18n.pluralCount, descParams, translate)
      ?? notification.description);

  const justification = i18n.justificationParts
    ? resolveParts(i18n.justificationParts, i18n.justificationSeparator ?? '. ', i18n.justificationSuffix ?? '', translate)
    : (resolvePluralKey(
        i18n.justificationKeyOne || i18n.justificationKeyOther ? undefined : i18n.justificationKey,
        i18n.justificationKeyOne,
        i18n.justificationKeyOther,
        i18n.pluralCount,
        justParams,
        translate,
      )
      ?? (i18n.justificationKey ? translate(i18n.justificationKey, justParams) : notification.justification));

  const actionLabel = i18n.actionKey
    ? translate(i18n.actionKey, i18n.actionParams)
    : localizeActionLabel(notification.action?.label, translate);

  return { title, description, justification, actionLabel };
}
