import { type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { cx } from '../lib/id';
import { relativeDue, todayKey } from '../lib/date';
import { type Priority, type ProjectStatus, type TaskStatus } from '../data/types';
import { type GoalStatus } from '../data/selectors';
import { useLang } from '../lib/i18n';

export function PageHeader({
  code,
  title,
  subtitle,
  actions,
  /** Conteúdo de mídia (ex. Project3DViewer grande) renderizado numa coluna
   * à direita em desktop, empilhado abaixo em mobile. Sem alterar outros
   * cabeçalhos. Default: undefined. */
  media,
  className,
}: {
  code: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  media?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cx('page-head', className)}>
      <div className="page-head__text">
        <div className="eyebrow">
          <span className="eyebrow__dot" aria-hidden />
          {code}
        </div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {media && <div className="page-head__media">{media}</div>}
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
}

export function Panel({
  label,
  title,
  action,
  children,
  className,
  style,
  id,
}: {
  label?: string;
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  id?: string;
}) {
  return (
    <section className={cx('panel', className)} style={style} aria-labelledby={id ? `${id}-title` : undefined}>
      {(label || title || action) && (
        <header className="panel__head">
          <div>
            {label && <div className="panel__label">{label}</div>}
            {title && (
              <h2 className="panel__title" id={id ? `${id}-title` : undefined}>
                {title}
              </h2>
            )}
          </div>
          {action && <div className="panel__action">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function ProgressBar({ value, tone = 'accent', label, thin }: { value: number | null; tone?: 'accent' | 'mint' | 'warn' | 'danger'; label?: string; thin?: boolean }) {
  const v = value ?? 0;
  return (
    <div
      className={cx('pbar', `pbar--${tone}`, thin && 'pbar--thin')}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
      aria-label={label}
    >
      <div className="pbar__fill" style={{ transform: `scaleX(${v / 100})` }} />
    </div>
  );
}

export function ProgressRing({
  value,
  size = 64,
  stroke = 5,
  tone = 'accent',
  children,
  label,
}: {
  value: number | null;
  size?: number;
  stroke?: number;
  tone?: 'accent' | 'mint' | 'warn' | 'danger';
  children?: ReactNode;
  label?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={label ?? `${value ?? 0}%`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        <circle
          className={`ring__arc ring__arc--${tone}`}
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ ['--c' as string]: c }}
        />
      </svg>
      <div className="ring__center">{children ?? <span className="mono">{value == null ? '—' : `${v}%`}</span>}</div>
    </div>
  );
}

export function PriorityBadge({ priority, compact }: { priority: Priority; compact?: boolean }) {
  const { t } = useLang();
  const Icon = priority === 'high' ? ArrowUp : priority === 'low' ? ArrowDown : Minus;
  const label = t(`labels.priority.${priority}`);
  return (
    <span className={cx('prio', `prio--${priority}`)} title={t('labels.priorityTitle', { label })}>
      <Icon size={12} aria-hidden strokeWidth={2.5} />
      {compact ? <span className="sr-only">{t('labels.priorityTitle', { label })}</span> : label}
    </span>
  );
}

export function StatusPill({ status }: { status: ProjectStatus | TaskStatus }) {
  const { t } = useLang();
  const projectStatuses: ProjectStatus[] = ['planning', 'active', 'on_hold', 'completed'];
  const label = projectStatuses.includes(status as ProjectStatus)
    ? t(`labels.projectStatus.${status}`)
    : t(`labels.taskStatus.${status}`);
  return <span className={cx('pill', `pill--${status}`)}>{label}</span>;
}

export function GoalStatusPill({ status }: { status: GoalStatus }) {
  const { t } = useLang();
  return <span className={cx('pill', `pill--g-${status}`)}>{t(`goalStatus.${status}`)}</span>;
}

export function DueChip({ date, done }: { date: string | null; done?: boolean }) {
  if (!date) return null;
  const today = todayKey();
  const tone = done ? 'muted' : date < today ? 'danger' : date === today ? 'warn' : 'muted';
  return (
    <span className={cx('due', `due--${tone}`)}>
      <time dateTime={date}>{relativeDue(date, today)}</time>
    </span>
  );
}

export function EmptyState({ icon, title, body, action, compact, className }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode; compact?: boolean; className?: string }) {
  return (
    <div className={cx('empty', compact && 'empty--compact', className)}>
      {icon && <div className="empty__icon" aria-hidden>{icon}</div>}
      <p className="empty__title">{title}</p>
      {body && <p className="empty__body">{body}</p>}
      {action && <div className="empty__action">{action}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  size?: 'sm';
}) {
  return (
    <div className={cx('seg', size === 'sm' && 'seg--sm')} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          aria-label={o.title}
          className={cx('seg__opt', value === o.value && 'is-active')}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, tone, className }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'accent' | 'mint' | 'warn' | 'danger'; className?: string }) {
  return (
    <div className={cx('stat', tone && `stat--${tone}`, className)}>
      <div className="stat__label">{label}</div>
      <div className="stat__value">{value}</div>
      {hint && <div className="stat__hint">{hint}</div>}
    </div>
  );
}

export function Badge({ variant = 'default', icon, children }: { variant?: 'default' | 'recurring' | 'success' | 'warning' | 'danger'; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cx('badge', `badge--${variant}`)}>
      {icon && <span className="badge__icon" aria-hidden>{icon}</span>}
      <span className="badge__text">{children}</span>
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Button({ variant = 'primary', children, onClick, ...props }: { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; children: ReactNode; onClick?: () => void } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={cx('btn', `btn--${variant}`)} onClick={onClick} {...props}>
      {children}
    </button>
  );
}
