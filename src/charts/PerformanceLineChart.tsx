import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { cx } from '../lib/id';
import { useLang } from '../lib/i18n';
import type { Datum } from './charts';

interface PerformanceLineChartProps {
  data: Datum[];
  height?: number;
  tone?: 'tasks' | 'projects' | 'goals' | 'overall';
  ariaLabel: string;
  header?: ReactNode;
  footer?: ReactNode;
  showPeriodSelector?: boolean;
  currentPeriod?: '7D' | '30D' | '90D' | '1Y' | 'ALL';
  onPeriodChange?: (period: '7D' | '30D' | '90D' | '1Y' | 'ALL') => void;
  metricValue?: number | null;
  metricChange?: number | null;
  observationsCount?: number;
  emptyMessage?: string;
}

const TONE_COLORS: Record<'tasks' | 'projects' | 'goals' | 'overall', string> = {
  tasks: 'mint',
  projects: 'accent',
  goals: 'ion',
  overall: 'electric',
};

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setW(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setM(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return m;
}

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

/**
 * Generate a smooth monotone cubic spline (Fritsch-Carlson method)
 * Preserves monotonicity - no artificial oscillations
 */
function monotoneSpline(points: Array<[number, number]>): string {
  if (points.length < 2) return '';
  const n = points.length;
  const x = points.map((p) => p[0]);
  const y = points.map((p) => p[1]);

  // Compute slopes
  const m = new Array(n);
  for (let i = 0; i < n - 1; i++) {
    m[i] = (y[i + 1] - y[i]) / (x[i + 1] - x[i]);
  }
  m[n - 1] = m[n - 2];

  // Fritsch-Carlson: adjust slopes to preserve monotonicity
  for (let i = 0; i < n - 1; i++) {
    if (y[i] === y[i + 1]) {
      m[i] = m[i + 1] = 0;
    } else {
      const alpha = m[i] / m[i];
      const beta = m[i + 1] / m[i];
      if (alpha < 0 || beta < 0) {
        m[i] = m[i + 1] = 0;
      } else {
        const tau = 3 / Math.sqrt(alpha * alpha + beta * beta);
        if (tau < 1) {
          m[i] *= tau * alpha;
          m[i + 1] *= tau * beta;
        }
      }
    }
  }

  // Build path
  let path = `M${x[0]},${y[0]}`;
  for (let i = 0; i < n - 1; i++) {
    const x0 = x[i];
    const y0 = y[i];
    const x1 = x[i + 1];
    const y1 = y[i + 1];
    const m0 = m[i];
    const m1 = m[i + 1];

    // Cubic bezier control points
    const cx1 = x0 + (x1 - x0) / 3;
    const cy1 = y0 + m0 * (x1 - x0) / 3;
    const cx2 = x1 - (x1 - x0) / 3;
    const cy2 = y1 - m1 * (x1 - x0) / 3;

    path += ` C${cx1},${cy1} ${cx2},${cy2} ${x1},${y1}`;
  }
  return path;
}

const PERIODS: Array<'7D' | '30D' | '90D' | '1Y' | 'ALL'> = ['7D', '30D', '90D', '1Y', 'ALL'];

export function PerformanceLineChart({
  data,
  height = 200,
  tone = 'tasks',
  ariaLabel,
  header,
  footer,
  showPeriodSelector = false,
  currentPeriod = '30D',
  onPeriodChange,
  metricValue,
  metricChange,
  observationsCount,
  emptyMessage,
}: PerformanceLineChartProps) {
  const { t } = useLang();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const mounted = useMounted();
  const gid = useId().replace(/:/g, '');

  const toneVar = TONE_COLORS[tone];

  // Padding for axes and labels
  const padL = 48;
  const padR = 16;
  const padB = 36;
  const padT = 12;
  const innerW = Math.max(0, width - padL - padR);
  const innerH = height - padB - padT;
  const maxVal = data.length > 0 ? niceMax(Math.max(...data.map((d) => d.value), 0)) : 100;
  const n = data.length;

  // Coordinate transforms
  const x = useMemo(
    () => (i: number) => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW),
    [innerW, n]
  );
  const y = useMemo(() => (v: number) => padT + innerH - (v / maxVal) * innerH, [innerH, maxVal]);

  const pts = useMemo(() => data.map((d, i) => [x(i), y(d.value)] as [number, number]), [data, x, y]);

  // Smooth monotone spline
  const line = useMemo(() => monotoneSpline(pts), [pts]);

  // Area path (fill under curve)
  const area = useMemo(() => {
    if (n === 0) return '';
    const baseY = padT + innerH;
    return `${line} L${x(n - 1)},${baseY} L${x(0)},${baseY} Z`;
  }, [line, n, x, innerH, padT]);

  // Y-axis ticks (0, 25%, 50%, 75%, 100%)
  const yTicks = useMemo(() => {
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    return ticks.map((t) => t * maxVal);
  }, [maxVal]);

  // X-axis labels - show appropriate number based on width
  const labelEvery = Math.ceil(n / Math.max(1, Math.floor(innerW / 60)));

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = e.clientX - rect.left - padL;
    const i = n <= 1 ? 0 : Math.round((rel / innerW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (n === 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setFocusedIndex((prev) => (prev === null ? 0 : Math.min(n - 1, (prev ?? 0) + 1)));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setFocusedIndex((prev) => (prev === null ? n - 1 : Math.max(0, (prev ?? n - 1) - 1)));
    } else if (e.key === 'Escape') {
      setFocusedIndex(null);
      setHover(null);
    }
  };

  const activeIndex = focusedIndex ?? hover;

  const formatChange = (change: number | null) => {
    if (change === null) return '—';
    const sign = change > 0 ? '+' : '';
    return `${sign}${change}pp`;
  };

  const getChangeLabel = (change: number | null) => {
    if (change === null) return t('overview.performance.changeUnavailable');
    if (change > 0) return t('overview.performance.improving');
    if (change < 0) return t('overview.performance.declining');
    return t('overview.performance.stable');
  };

  // Single observation handling
  const isSinglePoint = n === 1;
  const hasData = n > 0;

  return (
    <div
      ref={ref}
      className={cx('chart-panel', `chart-panel--${tone}`)}
      style={{ height: height + (showPeriodSelector ? 56 : 0) }}
    >
      {header && (
        <div className="chart-panel__header">
          {header}
          <div className="chart-panel__metrics">
            <div className="chart-panel__value">
              <span className="mono">{metricValue == null ? '—' : `${metricValue}%`}</span>
              {metricChange != null && (
                <span className={cx('chart-panel__change', metricChange > 0 ? 'positive' : metricChange < 0 ? 'negative' : 'neutral')}>
                  {formatChange(metricChange)} {getChangeLabel(metricChange)}
                </span>
              )}
            </div>
            {observationsCount != null && (
              <div className="chart-panel__observations mono">
                {observationsCount} {plural(observationsCount, t)}
              </div>
            )}
          </div>
        </div>
      )}

      {showPeriodSelector && onPeriodChange && (
        <div className="chart-panel__period" role="group" aria-label={t('overview.performance.period')}>
          {PERIODS.map((p) => (
            <button
              key={p}
              className={cx('seg__opt', currentPeriod === p && 'is-active')}
              onClick={() => onPeriodChange(p)}
              aria-pressed={currentPeriod === p}
            >
              {p}
            </button>
          ))}
        </div>
      )}

      <div className="chart-panel__chart" style={{ height }}>
        {width > 0 && hasData ? (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={ariaLabel}
            tabIndex={0}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHover(null)}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocusedIndex(0)}
            onBlur={() => setFocusedIndex(null)}
          >
            <title>{ariaLabel}</title>
            <defs>
              <linearGradient id={`area-${gid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={`var(--${toneVar})`} stopOpacity="0.18" />
                <stop offset="100%" stopColor={`var(--${toneVar})`} stopOpacity="0" />
              </linearGradient>
              <linearGradient id={`line-${gid}`} x1="0" x2="1" y1="0" y2="0">
                <stop offset="0%" stopColor={`var(--${toneVar})`} />
                <stop offset="100%" stopColor={`var(--${toneVar})`} stopOpacity="0.7" />
              </linearGradient>
            </defs>

            {/* Y-axis grid lines and labels */}
            {yTicks.map((tickVal) => {
              const yy = y(tickVal);
              return (
                <g key={tickVal}>
                  <line
                    x1={padL}
                    x2={width - padR}
                    y1={yy}
                    y2={yy}
                    className="chart__grid"
                    strokeDasharray="2 6"
                  />
                  <text
                    x={padL - 10}
                    y={yy + 3}
                    className="chart__tick"
                    textAnchor="end"
                    fontSize={10}
                  >
                    {Math.round(tickVal)}%
                  </text>
                </g>
              );
            })}

            {/* X-axis baseline */}
            <line
              x1={padL}
              x2={width - padR}
              y1={padT + innerH}
              y2={padT + innerH}
              className="chart__axis"
            />

            {/* Area fill */}
            <path d={area} fill={`url(#area-${gid})`} className="chart__area" />

            {/* Line */}
            <path
              d={line}
              fill="none"
              stroke={`url(#line-${gid})`}
              strokeWidth="2"
              className="chart__line"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1}
              style={{
                strokeDashoffset: mounted ? 0 : 1,
                transition: 'stroke-dashoffset 1.2s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            />

            {/* X-axis labels */}
            {data.map((d, i) =>
              i % labelEvery === 0 ? (
                <text
                  key={d.key}
                  x={x(i)}
                  y={padT + innerH + 20}
                  className="chart__tick"
                  textAnchor="middle"
                  fontSize={10}
                >
                  {d.label}
                </text>
              ) : null
            )}

            {/* Data points */}
            {data.map((d, i) => (
              <g key={d.key}>
                <circle
                  cx={x(i)}
                  cy={y(d.value)}
                  r={activeIndex === i ? 5 : 3.5}
                  fill="var(--surface)"
                  stroke={`var(--${toneVar})`}
                  strokeWidth={activeIndex === i ? 2.5 : 1.5}
                  className="chart__point"
                  style={{
                    opacity: activeIndex === i || hover === i ? 1 : 0,
                    transition: 'opacity 0.15s, r 0.15s, stroke-width 0.15s',
                  }}
                />
              </g>
            ))}

            {/* Active tooltip cursor */}
            {activeIndex != null && (
              <g className="chart__cursor-group">
                <line
                  x1={x(activeIndex)}
                  x2={x(activeIndex)}
                  y1={padT}
                  y2={padT + innerH}
                  className="chart__cursor"
                />
                <circle
                  cx={x(activeIndex)}
                  cy={y(data[activeIndex].value)}
                  r={6}
                  fill="var(--surface)"
                  stroke={`var(--${toneVar})`}
                  strokeWidth={2}
                />
              </g>
            )}
          </svg>
        ) : (
          <div className="chart-empty" style={{ minHeight: height }}>
            <p>{emptyMessage ?? (isSinglePoint ? t('overview.performance.singleObservation') : t('overview.performance.noHistory'))}</p>
            {isSinglePoint && (
              <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                {t('overview.performance.trendAvailableSoon')}
              </p>
            )}
          </div>
        )}

        {activeIndex != null && data[activeIndex] && width > 0 && (
          <div
            className="chart__tip"
            style={{
              left: Math.min(width - 140, Math.max(0, x(activeIndex) - 70)),
              top: 0,
            }}
            role="tooltip"
          >
            <span>{data[activeIndex].title ?? data[activeIndex].label}</span>
            <strong className="mono">{data[activeIndex].value}%</strong>
          </div>
        )}

        {/* Accessible data table */}
        <table className="sr-only">
          <caption>{ariaLabel}</caption>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <th>{d.title ?? d.label}</th>
                <td>{d.value}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {footer && <div className="chart-panel__footer">{footer}</div>}
    </div>
  );
}

// Helper for pluralization
function plural(count: number, t: (key: string, options?: { [key: string]: string | number }) => string): string {
  if (count === 1) return t('overview.performance.observationOne');
  return t('overview.performance.observationOther', { count });
}