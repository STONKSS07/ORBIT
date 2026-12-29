// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Notification UI Components
// Bell indicator and notification panel.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState, useCallback, useRef } from 'react';
import { Bell, X, Clock, ChevronRight, Check, AlertTriangle, Info } from 'lucide-react';
import { useStore } from '../data/store';
import { useLang } from '../lib/i18n';
import { formatDateTime } from '../lib/date';
import { proactiveManager, resolveNotificationCopy, type ProactiveNotification } from '../intelligence/proactive';
import { cx } from '../lib/id';

interface ProactiveBellProps {
  /** Optional custom className for positioning. */
  className?: string;
}

const PANEL_ID = 'proactive-bell-panel';

function getLevelIcon(level: string) {
  switch (level) {
    case 'critical':
    case 'high':
      return AlertTriangle;
    case 'medium':
      return Info;
    default:
      return Info;
  }
}

function getCategoryLabel(category: string, t: (key: string) => string): string {
  switch (category) {
    case 'deadline':
      return t('proactive.category.deadline');
    case 'overdue':
      return t('proactive.category.overdue');
    case 'recurring':
      return t('proactive.category.recurring');
    case 'project':
      return t('proactive.category.project');
    case 'workload':
      return t('proactive.category.workload');
    case 'goal':
      return t('proactive.category.goal');
    case 'contextual':
      return t('proactive.category.contextual');
    default:
      return category;
  }
}

export function ProactiveBell({ className }: ProactiveBellProps) {
  const { data } = useStore();
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<ProactiveNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const bellRef = useRef<HTMLButtonElement>(null);

  // Subscribe to notification changes
  useEffect(() => {
    if (data.settings.profile === 'essential') return;
    const unsubscribe = proactiveManager.subscribe((notifs) => {
      setNotifications(notifs);
      setUnreadCount(notifs.filter((n) => n.state === 'active').length);
    });
    // Initial load
    setNotifications(proactiveManager.getNotifications());
    setUnreadCount(proactiveManager.getNotifications().filter((n) => n.state === 'active').length);
    return unsubscribe;
  }, [data.settings.profile]);

  // Close on Escape key when panel is open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        bellRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Focus the bell when the panel closes
  useEffect(() => {
    if (open) return;
    // Small delay to let the backdrop click settle before refocusing
    const timer = setTimeout(() => {
      bellRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [open]);

  const handleBellClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen((prev) => {
      const next = !prev;
      if (!next) bellRef.current?.focus();
      return next;
    });
  }, []);

  const handleDismiss = useCallback((id: string) => {
    proactiveManager.dismiss(id);
  }, []);

  const handleSnooze = useCallback((id: string, durationMs: number) => {
    proactiveManager.snooze(id, durationMs);
  }, []);

  const handleMarkRead = useCallback((id: string) => {
    proactiveManager.markRead(id);
  }, []);

  const handleAction = useCallback((notification: ProactiveNotification) => {
    if (notification.action?.type === 'navigate' && notification.action.target) {
      window.location.hash = notification.action.target;
      setOpen(false);
    }
  }, []);

  if (data.settings.profile === 'essential') return null;

  const activeNotifications = notifications.filter((n) => n.state === 'active' || n.state === 'snoozed');

  return (
    <div className={cx('proactive-bell', className)}>
      <button
        ref={bellRef}
        className={cx('icon-btn proactive-bell__btn', unreadCount > 0 && 'has-unread', open && 'is-open')}
        onClick={handleBellClick}
        aria-label={unreadCount > 0 ? t('proactive.bell.labelCount', { count: unreadCount }) : t('proactive.bell.label')}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? PANEL_ID : undefined}
        style={open ? { zIndex: 50, position: 'relative' } : undefined}
      >
        <Bell size={16} aria-hidden />
        {unreadCount > 0 && (
          <span
            className="proactive-bell__badge"
            aria-label={t(unreadCount === 1 ? 'proactive.bell.unread.one' : 'proactive.bell.unread.other', { count: unreadCount })}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="proactive-bell__backdrop" onClick={() => setOpen(false)} aria-hidden />
      )}

      {open && (
        <div
          id={PANEL_ID}
          className="proactive-bell__panel"
          role="dialog"
          aria-label={t('proactive.panel.title')}
          aria-modal="true"
        >
          <header className="proactive-panel__head">
            <h3 className="proactive-panel__title">{t('proactive.panel.title')}</h3>
            <div className="proactive-panel__actions">
              {activeNotifications.some((n) => n.state === 'active') && (
                <button
                  className="btn btn--ghost btn--sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    activeNotifications.forEach((n) => {
                      if (n.state === 'active') proactiveManager.markRead(n.id);
                    });
                  }}
                >
                  {t('proactive.panel.markAllRead')}
                </button>
              )}
              <button className="icon-btn" onClick={(e) => { e.stopPropagation(); setOpen(false); }} aria-label={t('proactive.panel.close')}>
                <X size={18} />
              </button>
            </div>
          </header>

          {activeNotifications.length === 0 ? (
            <div className="proactive-panel__empty">
              <Info size={32} aria-hidden />
              <p className="proactive-panel__empty-title">{t('proactive.panel.noAlerts')}</p>
              <p className="proactive-panel__empty-body">{t('proactive.panel.noAlertsBody')}</p>
            </div>
          ) : (
            <div className="proactive-panel__list" role="list" aria-label={t('proactive.panel.alertsList')}>
              {activeNotifications.map((notification) => (
                <ProactiveNotificationItem
                  key={notification.id}
                  notification={notification}
                  onDismiss={handleDismiss}
                  onSnooze={handleSnooze}
                  onAction={handleAction}
                  onMarkRead={handleMarkRead}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ProactiveNotificationItemProps {
  notification: ProactiveNotification;
  onDismiss: (id: string) => void;
  onSnooze: (id: string, durationMs: number) => void;
  onAction: (notification: ProactiveNotification) => void;
  onMarkRead: (id: string) => void;
}

function ProactiveNotificationItem({
  notification,
  onDismiss,
  onSnooze,
  onAction,
  onMarkRead,
}: ProactiveNotificationItemProps) {
  const { t } = useLang();
  const LevelIcon = getLevelIcon(notification.level);
  const isSnoozed = notification.state === 'snoozed';

  // Resolve copy dynamically from structured i18n metadata or legacy fallback so
  // already-persisted notifications immediately follow language changes.
  const { title, description, justification, actionLabel } = resolveNotificationCopy(notification, t);
  const levelLabel = t(`intelligence.level.${notification.level}`);

  return (
    <li className={cx('proactive-item', `proactive-item--${notification.level}`, isSnoozed && 'is-snoozed')} role="listitem">
      <div className="proactive-item__icon">
        <LevelIcon size={18} aria-hidden />
      </div>

      <div className="proactive-item__content">
        <div className="proactive-item__header">
          <span className="proactive-item__category">{getCategoryLabel(notification.category, t)}</span>
          <span
            className={cx('badge', `badge--${notification.level === 'critical' || notification.level === 'high' ? 'danger' : notification.level === 'medium' ? 'warning' : 'default'}`)}
            aria-label={t('proactive.item.severityAria', { level: levelLabel })}
          >
            {levelLabel}
          </span>
          <span className="proactive-item__time">
            {formatDateTime(notification.createdAt)}
          </span>
        </div>

        <h4 className="proactive-item__title">{title}</h4>
        <p className="proactive-item__description">{description}</p>

        {justification && (
          <p className="proactive-item__justification">{justification}</p>
        )}

        <div className="proactive-item__actions">
          {notification.action && (
            <button
              className="btn btn--ghost btn--sm"
              onClick={() => onAction(notification)}
            >
              <ChevronRight size={14} aria-hidden /> {actionLabel}
            </button>
          )}

          <div className="proactive-item__secondary-actions">
            {notification.state === 'active' && (
              <div>
                <button
                  className="icon-btn icon-btn--sm"
                  onClick={() => onMarkRead(notification.id)}
                  aria-label={t('proactive.item.markRead')}
                >
                  <Check size={14} aria-hidden />
                </button>
                <div className="proactive-snooze-menu">
                  <button
                    className="icon-btn icon-btn--sm"
                    onClick={() => onSnooze(notification.id, 60 * 60 * 1000)}
                    aria-label={t('proactive.item.snoozeHour')}
                  >
                    <Clock size={14} aria-hidden />
                  </button>
                  <button
                    className="icon-btn icon-btn--sm"
                    onClick={() => onSnooze(notification.id, 24 * 60 * 60 * 1000)}
                    aria-label={t('proactive.item.snoozeDay')}
                  >
                    <Clock size={14} aria-hidden />
                  </button>
                  <button
                    className="icon-btn icon-btn--sm"
                    onClick={() => onSnooze(notification.id, 7 * 24 * 60 * 60 * 1000)}
                    aria-label={t('proactive.item.snoozeWeek')}
                  >
                    <Clock size={14} aria-hidden />
                  </button>
                </div>
              </div>
            )}
            <button
              className="icon-btn icon-btn--sm"
              onClick={() => onDismiss(notification.id)}
              aria-label={t('proactive.item.dismiss')}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </div>

      {notification.state === 'snoozed' && (
        <span className="proactive-item__snoozed-badge">
          <Clock size={12} aria-hidden /> {t('proactive.item.snoozed')}
        </span>
      )}
    </li>
  );
}
