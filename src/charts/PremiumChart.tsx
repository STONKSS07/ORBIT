// ─────────────────────────────────────────────────────────────────────────────
// ORBIT — Premium Financial Chart (TradingView-inspired)
// High-quality SVG chart with monotone curves, gradient fills, refined interactions
// ─────────────────────────────────────────────────────────────────────────────

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cx } from '../lib/id';
import { useLang } from '../lib/i18n';
import type { Datum } from './charts';

interface PremiumChartProps {
  data: Datum[];
  height?: number;
  tone?: 'tasks' | 'projects' | 'goals' | 'overall';
  ariaLabel: string;
  header?: ReactNode;
  footer?: ReactNode;
  metricValue?: number | null;
  metricChange?: number | null;
  observationsCount?: number;
  period?: '7D' | '30D' | '90D' | '1Y';
  onPeriodChange?: (period: '7D' | '30D' | '90D' | '1Y') => void;
  showPeriodSelector?: boolean;
  emptyMessage?: string;
  // New: show gap indicators
  showGaps?: boolean;
  gapRanges?: Array<{ start: string; end: string; reason: string }>;
  // New: first/last real observation dates
  firstRealDate?: string | null;
  lastRealDate?: string | null;
}

const TONE_COLORS: Record<'tasks' | 'projects' | 'goals' | 'overall', string> = {
  tasks: 'mint',
  projects: 'accent',
  goals: 'goals',
  overall: 'overall',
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

    path += ` C${cx1.toFixed(2)},${cy1.toFixed(2)} ${cx2.toFixed(2)},${cy2.toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }
  return path;
}

const PERIODS: Array<'7D' | '30D' | '90D' | '1Y'> = ['7D', '30D', '90D', '1Y'];

export function PremiumChart({
  data,
  height = 280,
  tone = 'tasks',
  ariaLabel,
  header,
  footer,
  metricValue,
  metricChange,
  period = '30D',
  onPeriodChange,
  showPeriodSelector = true,
  emptyMessage,
  showGaps = true,
  gapRanges = [],
  firstRealDate = null,
  lastRealDate = null,
}: PremiumChartProps) {
  const { t } = useLang();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const mounted = useMounted();
  const gid = useId().replace(/:/g, '');
  const toneVar = TONE_COLORS[tone];

  // Layout constants - generous padding for premium feel
  const padL = 56;
  const padR = 24;
  const padB = 48;
  const padT = 16;
  const innerW = Math.max(0, width - padL - padR);
  const innerH = height - padB - padT;
  const maxVal = data.length > 0 ? niceMax(Math.max(...data.map((d) => d.value), 100)) : 100;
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
    return `${line} L${x(n - 1).toFixed(2)},${baseY.toFixed(2)} L${x(0).toFixed(2)},${baseY.toFixed(2)} Z`;
  }, [line, n, x, innerH, padT]);

  // Y-axis ticks (0, 25%, 50%, 75%, 100%)
  const yTicks = useMemo(() => {
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    return ticks.map((t) => t * maxVal);
  }, [maxVal]);

  // X-axis labels - adaptive density
  const labelEvery = Math.ceil(n / Math.max(1, Math.floor(innerW / 72)));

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

  const isSinglePoint = n === 1;
  const hasData = n > 0;

  // Helper to convert DateKey to Date for gap rendering
  const dateKeyToX = (dateKey: string) => {
    const idx = data.findIndex((d) => d.key === dateKey);
    if (idx >= 0) return x(idx);
    // Interpolate for dates not in data
    const date = new Date(dateKey + 'T00:00:00');
    const startDate = new Date(data[0]?.key + 'T00:00:00');
    const endDate = new Date(data[n - 1]?.key + 'T00:00:00');
    const totalMs = endDate.getTime() - startDate.getTime();
    if (totalMs <= 0) return padL;
    const ratio = (date.getTime() - startDate.getTime()) / totalMs;
    return padL + ratio * innerW;
  };

  return (
    <div
      ref={ref}
      className={cx('chart-panel premium-chart', `chart-panel--${tone}`)}
    >
      {header && (
        <div className="chart-panel__header premium-header">
          {header}
          <div className="chart-panel__metrics premium-metrics">
            <div className="chart-panel__value premium-value">
              <span className="mono">{metricValue == null ? '—' : `${metricValue}%`}</span>
              {metricChange != null && (
                <span className={cx('chart-panel__change premium-change', metricChange > 0 ? 'positive' : metricChange < 0 ? 'negative' : 'neutral')}>
                  {formatChange(metricChange)} {getChangeLabel(metricChange)}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {showPeriodSelector && onPeriodChange && (
        <div className="chart-panel__period premium-period" role="group" aria-label={t('overview.performance.period')}>
          {PERIODS.map((p) => (
            <button
              key={p}
              className={cx('seg__opt premium-seg', period === p && 'is-active')}
              onClick={() => onPeriodChange(p)}
              aria-pressed={period === p}
            >
              {p === '1Y' ? t('overview.performance.period1Y') : p}
            </button>
          ))}
        </div>
      )}

      <div className="chart-panel__chart premium-chart-area" style={{ height, minHeight: height }}>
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
              {/* Area gradient - subtle, premium */}
              <linearGradient id={`area-${gid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={`var(--${toneVar})`} stopOpacity="0.12" />
                <stop offset="40%" stopColor={`var(--${toneVar})`} stopOpacity="0.04" />
                <stop offset="100%" stopColor={`var(--${toneVar})`} stopOpacity="0" />
              </linearGradient>
              {/* Line gradient - elegant */}
              <linearGradient id={`line-${gid}`} x1="0" x2="1" y1="0" y2="0">
                <stop offset="0%" stopColor={`var(--${toneVar})`} />
                <stop offset="100%" stopColor={`var(--${toneVar})`} stopOpacity="0.85" />
              </linearGradient>
              {/* Glow filter for selected point */}
              <filter id={`glow-${gid}`} x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              {/* Subtle line glow */}
              <filter id={`line-glow-${gid}`} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="1.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Gap regions - subtle shaded areas */}
            {showGaps && gapRanges.length > 0 && (
              <g className="chart__gaps">
                {gapRanges.map((gap, idx) => {
                  const x1 = dateKeyToX(gap.start);
                  const x2 = dateKeyToX(gap.end);
                  if (x2 <= x1) return null;
                  return (
                    <rect
                      key={idx}
                      x={x1}
                      y={padT}
                      width={x2 - x1}
                      height={innerH}
                      fill="var(--surface-3)"
                      opacity="0.5"
                      className="chart__gap"
                    />
                  );
                })}
              </g>
            )}

            {/* Y-axis grid lines and labels */}
            <g className="chart__y-axis">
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
                      strokeDasharray="2 8"
                    />
                    <text
                      x={padL - 12}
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
            </g>

            {/* X-axis baseline */}
            <line
              x1={padL}
              x2={width - padR}
              y1={padT + innerH}
              y2={padT + innerH}
              className="chart__axis"
            />

            {/* First/Last real observation markers */}
            {firstRealDate && (
              <line
                x1={dateKeyToX(firstRealDate)}
                x2={dateKeyToX(firstRealDate)}
                y1={padT}
                y2={padT + innerH}
                className="chart__real-marker"
                stroke="var(--text-3)"
                strokeDasharray="4 4"
                strokeWidth={1}
                opacity="0.6"
              />
            )}
            {lastRealDate && lastRealDate !== firstRealDate && (
              <line
                x1={dateKeyToX(lastRealDate)}
                x2={dateKeyToX(lastRealDate)}
                y1={padT}
                y2={padT + innerH}
                className="chart__real-marker"
                stroke="var(--text-3)"
                strokeDasharray="4 4"
                strokeWidth={1}
                opacity="0.6"
              />
            )}

            {/* Area fill */}
            <path d={area} fill={`url(#area-${gid})`} className="chart__area" />

            {/* Line with subtle glow */}
            <path
              d={line}
              fill="none"
              stroke={`url(#line-${gid})`}
              strokeWidth="2.5"
              className="chart__line premium-line"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter={`url(#line-glow-${gid})`}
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
                  y={padT + innerH + 22}
                  className="chart__tick"
                  textAnchor="middle"
                  fontSize={10}
                >
                  {d.label}
                </text>
              ) : null
            )}

            {/* Data points - only show on hover/focus */}
            {data.map((d, i) => (
              <g key={d.key}>
                <circle
                  cx={x(i)}
                  cy={y(d.value)}
                  r={activeIndex === i ? 6 : d.isRealObservation ? 4 : 0}
                  fill="var(--surface)"
                  stroke={`var(--${toneVar})`}
                  strokeWidth={activeIndex === i ? 3 : 2}
                  className="chart__point premium-point"
                  style={{
                    opacity: activeIndex === i || hover === i ? 1 : d.isRealObservation ? 0.6 : 0,
                    transition: 'opacity 0.15s, r 0.15s, stroke-width 0.15s',
                    filter: activeIndex === i ? `url(#glow-${gid})` : 'none',
                  }}
                />
                {/* Real observation marker - small dot always visible for real data */}
                {d.isRealObservation && activeIndex !== i && hover !== i && (
                  <circle
                    cx={x(i)}
                    cy={y(d.value)}
                    r={2.5}
                    fill={`var(--${toneVar})`}
                    className="chart__real-dot"
                    opacity={0.7}
                  />
                )}
              </g>
            ))}

            {/* Active tooltip cursor */}
            {activeIndex != null && (
              <g className="chart__cursor-group premium-cursor">
                <line
                  x1={x(activeIndex)}
                  x2={x(activeIndex)}
                  y1={padT}
                  y2={padT + innerH}
                  className="chart__cursor premium-cursor-line"
                />
                <circle
                  cx={x(activeIndex)}
                  cy={y(data[activeIndex].value)}
                  r={8}
                  fill="var(--surface)"
                  stroke={`var(--${toneVar})`}
                  strokeWidth={2.5}
                  filter={`url(#glow-${gid})`}
                />
              </g>
            )}
          </svg>
        ) : (
          <div className="chart-empty premium-empty" style={{ minHeight: height }}>
            <div className="premium-empty__icon" aria-hidden>
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 3v18h18" />
                <path d="M7 16l4-4 4 4 6-6" />
              </svg>
            </div>
            <p>{emptyMessage ?? (isSinglePoint ? t('overview.performance.singleObservation') : t('overview.performance.noHistory'))}</p>
            {isSinglePoint && (
              <p className="muted premium-empty__hint" style={{ marginTop: 8, fontSize: 12 }}>
                {t('overview.performance.trendAvailableSoon')}
              </p>
            )}
            {gapRanges.length > 0 && (
              <p className="muted premium-empty__hint" style={{ marginTop: 8, fontSize: 11 }}>
                {t('overview.performance.gapsInData', { count: gapRanges.length })}
              </p>
            )}
          </div>
        )}

        {/* Tooltip - premium style */}
        {activeIndex != null && data[activeIndex] && width > 0 && (
          <div
            className="chart__tip premium-tooltip"
            style={{
              left: Math.min(width - 200, Math.max(0, x(activeIndex) - 100)),
              top: 8,
            }}
            role="tooltip"
          >
            <span className="premium-tooltip__date">{data[activeIndex].key}</span>
            <strong className="mono premium-tooltip__value">{data[activeIndex].value}%</strong>
            <span className="premium-tooltip__source">
              {data[activeIndex].isRealObservation ? t('overview.performance.realObservation') : t('overview.performance.interpolated')}
            </span>
          </div>
        )}

        {/* Accessible data table - visually hidden without layout impact */}
        <table className="sr-only" style={{ position: 'absolute', left: -10000, top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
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

      {footer && <div className="chart-panel__footer premium-footer">{footer}</div>}

      {/* Gap legend */}
      {showGaps && gapRanges.length > 0 && (
        <div className="chart-panel__gap-legend premium-gap-legend">
          <span className="premium-gap-legend__dot" aria-hidden />
          <span className="premium-gap-legend__text">
            {t('overview.performance.gapsLegend', { count: gapRanges.length })}
          </span>
        </div>
      )}
    </div>
  );
}