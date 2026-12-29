import { Component, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BarChart3 } from 'lucide-react';
import { cx } from '../lib/id';
import { t, useLang } from '../lib/i18n';

// Translation keys for chart-specific strings
const CHART_TOOLTIP_SEPARATOR = 'chart.tooltipSeparator';
const CHART_LEGEND_PERCENT = 'chart.legendPercent';

// ───────────────────────── helpers ─────────────────────────

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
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

/** Flips to true one frame after mount so CSS transitions can animate from zero. */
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

export class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error('Chart failed to render', e);
  }
  render() {
    if (this.state.failed) return <ChartEmpty message={t('chart.renderError')} />;
    return this.props.children;
  }
}

export function ChartEmpty({ message, height = 160 }: { message: string; height?: number }) {
  return (
    <div className="chart-empty" style={{ minHeight: height }}>
      <BarChart3 size={20} aria-hidden />
      <p>{message}</p>
    </div>
  );
}

export interface Datum {
  key: string;
  label: string;
  value: number;
  /** Long label for tooltip / screen readers */
  title?: string;
  isRealObservation?: boolean;
}

// ───────────────────────── Bar chart ─────────────────────────

export function BarChart({
  data,
  height = 180,
  tone = 'accent',
  format = (v) => String(v),
  ariaLabel,
  highlightLast = true,
}: {
  data: Datum[];
  height?: number;
  tone?: 'accent' | 'mint';
  format?: (v: number) => string;
  ariaLabel: string;
  highlightLast?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const mounted = useMounted();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 28;
  const padB = 22;
  const padT = 10;
  const innerW = Math.max(0, width - padL);
  const innerH = height - padB - padT;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const slot = data.length ? innerW / data.length : 0;
  const barW = Math.max(2, Math.min(28, slot * 0.62));
  const labelEvery = Math.ceil(data.length / Math.max(1, Math.floor(innerW / 38)));
  const ticks = [0, max / 2, max];

  return (
    <div ref={ref} className="chart" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          <title>{ariaLabel}</title>
          {ticks.map((t) => {
            const y = padT + innerH - (t / max) * innerH;
            return (
              <g key={t}>
                <line x1={padL} x2={width} y1={y} y2={y} className="chart__grid" />
                <text x={padL - 8} y={y + 3} className="chart__tick" textAnchor="end">
                  {format(Math.round(t))}
                </text>
              </g>
            );
          })}
          {data.map((d, i) => {
            const h = max ? (d.value / max) * innerH : 0;
            const x = padL + i * slot + (slot - barW) / 2;
            const last = highlightLast && i === data.length - 1;
            return (
              <g key={d.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={padL + i * slot} y={padT} width={slot} height={innerH} fill="transparent" />
                <rect
                  className={cx('chart__bar', `chart__bar--${tone}`, (last || hover === i) && 'is-strong')}
                  x={x}
                  y={padT + innerH - h}
                  width={barW}
                  height={Math.max(0, h)}
                  rx={Math.min(3, barW / 3)}
                  style={{
                    transform: `scaleY(${mounted ? 1 : 0})`,
                    transformOrigin: `0 ${padT + innerH}px`,
                    transitionDelay: `${Math.min(i * 18, 400)}ms`,
                  }}
                >
                  <title>{`${d.title ?? d.label}${t(CHART_TOOLTIP_SEPARATOR)} ${format(d.value)}`}</title>
                </rect>
                {i % labelEvery === 0 && (
                  <text x={x + barW / 2} y={height - 6} className="chart__tick" textAnchor="middle">
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && data[hover] && width > 0 && (
        <div className="chart__tip" style={{ left: Math.min(width - 90, Math.max(0, padL + hover * slot + slot / 2 - 45)), top: 0 }}>
          <span>{data[hover].title ?? data[hover].label}</span>
          <strong className="mono">{format(data[hover].value)}</strong>
        </div>
      )}
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th>{d.title ?? d.label}</th>
              <td>{format(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────── Area chart ─────────────────────────

export function AreaChart({
  data,
  height = 180,
  format = (v) => String(v),
  ariaLabel,
  tone = 'mint',
}: {
  data: Datum[];
  height?: number;
  format?: (v: number) => string;
  ariaLabel: string;
  tone?: 'accent' | 'mint';
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const padL = 34;
  const padB = 22;
  const padT = 12;
  const innerW = Math.max(0, width - padL - 6);
  const innerH = height - padB - padT;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const n = data.length;
  const x = (i: number) => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const pts = data.map((d, i) => [x(i), y(d.value)] as const);
  // Smooth monotone-ish curve using cardinal-like control points (clamped to avoid overshoot below 0).
  const line = pts.reduce((acc, [px, py], i) => {
    if (i === 0) return `M${px},${py}`;
    const [x0, y0] = pts[i - 1];
    const cx1 = x0 + (px - x0) / 2;
    return `${acc} C${cx1},${y0} ${cx1},${py} ${px},${py}`;
  }, '');
  const area = n ? `${line} L${x(n - 1)},${padT + innerH} L${x(0)},${padT + innerH} Z` : '';
  const labelEvery = Math.ceil(n / Math.max(1, Math.floor(innerW / 42)));
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = e.clientX - rect.left - padL;
    const i = n <= 1 ? 0 : Math.round((rel / innerW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div ref={ref} className="chart" style={{ height }}>
      {width > 0 && n > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <title>{ariaLabel}</title>
          <defs>
            <linearGradient id={`area-${gid}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={`var(--${tone})`} stopOpacity="0.28" />
              <stop offset="100%" stopColor={`var(--${tone})`} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, max / 2, max].map((t) => (
            <g key={t}>
              <line x1={padL} x2={width} y1={y(t)} y2={y(t)} className="chart__grid" />
              <text x={padL - 8} y={y(t) + 3} className="chart__tick" textAnchor="end">
                {format(Math.round(t))}
              </text>
            </g>
          ))}
          <path d={area} fill={`url(#area-${gid})`} className="chart__area" />
          <path d={line} fill="none" stroke={`var(--${tone})`} strokeWidth="2" className="chart__line" pathLength={1} />
          {data.map((d, i) =>
            i % labelEvery === 0 ? (
              <text key={d.key} x={x(i)} y={height - 6} className="chart__tick" textAnchor="middle">
                {d.label}
              </text>
            ) : null,
          )}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + innerH} className="chart__cursor" />
              <circle cx={x(hover)} cy={y(data[hover].value)} r="4" fill="var(--surface)" stroke={`var(--${tone})`} strokeWidth="2" />
            </g>
          )}
        </svg>
      )}
      {hover != null && data[hover] && (
        <div className="chart__tip" style={{ left: Math.min(width - 90, Math.max(0, x(hover) - 45)), top: 0 }}>
          <span>{data[hover].title ?? data[hover].label}</span>
          <strong className="mono">{format(data[hover].value)}</strong>
        </div>
      )}
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th>{d.title ?? d.label}</th>
              <td>{format(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────── Donut ─────────────────────────

export interface Segment {
  label: string;
  value: number;
  color: string;
}

export function Donut({ segments, size = 148, stroke = 14, center, ariaLabel }: { segments: Segment[]; size?: number; stroke?: number; center?: ReactNode; ariaLabel: string }) {
  const mounted = useMounted();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const total = segments.reduce((a, s) => a + s.value, 0);
  const gap = total > 0 && segments.filter((s) => s.value > 0).length > 1 ? 3 : 0;
  let offset = 0;
  return (
    <div className="donut">
      <div className="donut__chart" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel}>
          <title>{ariaLabel}</title>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
          {total > 0 &&
            segments.map((s) => {
              const len = (s.value / total) * c;
              const dash = Math.max(0, len - gap);
              const el = (
                <circle
                  key={s.label}
                  className="donut__seg"
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={stroke}
                  strokeDasharray={`${mounted ? dash : 0} ${c}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                >
                  <title>{`${s.label}${t(CHART_TOOLTIP_SEPARATOR)} ${s.value}`}</title>
                </circle>
              );
              offset += len;
              return el;
            })}
        </svg>
        {center && <div className="donut__center">{center}</div>}
      </div>
      <ul className="legend">
        {segments.map((s) => (
          <li key={s.label}>
            <span className="legend__swatch" style={{ background: s.color }} aria-hidden />
            <span className="legend__label">{s.label}</span>
            <span className="legend__value mono">{s.value}</span>
            <span className="legend__pct mono">{total ? Math.round((s.value / total) * 100) : 0}{t(CHART_LEGEND_PERCENT)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ───────────────────────── Heatmap ─────────────────────────

export function Heatmap({ days, ariaLabel, describe }: { days: { key: string; value: number }[]; ariaLabel: string; describe: (key: string, v: number) => string }) {
  const { t } = useLang();
  const max = Math.max(...days.map((d) => d.value), 0);
  const level = (v: number) => (v === 0 || max === 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  // Pad the start so columns align to weeks starting Monday.
  const first = days[0] ? new Date(days[0].key + 'T00:00') : new Date();
  const lead = (first.getDay() + 6) % 7;
  const cells = [...Array(lead).fill(null), ...days];
  const cols = Math.ceil(cells.length / 7);
  return (
    <div className="heat" role="img" aria-label={ariaLabel}>
      <div className="heat__grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {Array.from({ length: cols }).map((_, c) => (
          <div key={c} className="heat__col">
            {Array.from({ length: 7 }).map((__, r) => {
              const d = cells[c * 7 + r];
              if (!d) return <span key={r} className="heat__cell heat__cell--pad" />;
              return <span key={r} className={`heat__cell heat__cell--l${level(d.value)}`} title={describe(d.key, d.value)} />;
            })}
          </div>
        ))}
      </div>
      <div className="heat__legend" aria-hidden>
        <span>{t('chart.less')}</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`heat__cell heat__cell--l${l}`} />
        ))}
        <span>{t('chart.more')}</span>
      </div>
    </div>
  );
}

// ───────────────────────── Weekly rhythm chart (Overview) ─────────────────────────

export function WeeklyRhythmChart({
  data,
  height = 154,
  format = (v) => String(v),
  ariaLabel,
  emptyMessage,
}: {
  data: Datum[];
  height?: number;
  format?: (v: number) => string;
  ariaLabel: string;
  emptyMessage?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const mounted = useMounted();
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const padL = 26;
  const padR = 8;
  const padB = 26;
  const padT = 12;
  const innerW = Math.max(0, width - padL - padR);
  const innerH = height - padB - padT;
  const hasData = data.some((d) => d.value > 0);
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const n = data.length;
  const slot = n ? innerW / n : 0;
  const trackW = Math.max(12, Math.min(34, slot * 0.56));
  const ticks = [0, max / 2, max];
  const cxOf = (i: number) => padL + i * slot + slot / 2;
  const yOf = (v: number) => padT + innerH - (v / max) * innerH;

  return (
    <div ref={ref} className={cx('chart ov-rhythm', !hasData && 'is-empty')}>
      <div className="ov-rhythm__canvas" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={ariaLabel}>
            <title>{ariaLabel}</title>
            <defs>
              <linearGradient id={`rhythm-bar-${gid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.82" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.34" />
              </linearGradient>
            </defs>
            {ticks.map((tk) => {
              const y = yOf(tk);
              return (
                <g key={tk}>
                  <line x1={padL} x2={width - padR} y1={y} y2={y} className="chart__grid ov-rhythm__grid" />
                  <text x={padL - 8} y={y + 3} className="chart__tick" textAnchor="end">
                    {format(Math.round(tk))}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const x = cxOf(i) - trackW / 2;
              const valH = d.value > 0 && max > 0 ? Math.max(4, (d.value / max) * innerH) : 0;
              const last = i === data.length - 1;
              return (
                <g key={d.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={padL + i * slot} y={padT} width={slot} height={innerH} fill="transparent" />
                  <rect
                    data-testid="rhythm-track"
                    data-day={d.key}
                    className={cx('ov-rhythm__track', hover === i && 'is-hovered')}
                    x={x}
                    y={padT}
                    width={trackW}
                    height={innerH}
                    rx={Math.min(7, trackW / 2)}
                  />
                  {d.value > 0 && (
                    <rect
                      data-testid="rhythm-bar"
                      data-day={d.key}
                      data-value={d.value}
                      className={cx('ov-rhythm__bar', (last || hover === i) && 'is-strong')}
                      x={x}
                      y={padT + innerH - valH}
                      width={trackW}
                      height={valH}
                      rx={Math.min(7, trackW / 2)}
                      fill={`url(#rhythm-bar-${gid})`}
                      style={{
                        transform: `scaleY(${mounted ? 1 : 0})`,
                        transformOrigin: `0 ${padT + innerH}px`,
                        transitionDelay: `${Math.min(i * 22, 320)}ms`,
                      }}
                    >
                      <title>{`${d.title ?? d.label}${t(CHART_TOOLTIP_SEPARATOR)} ${format(d.value)}`}</title>
                    </rect>
                  )}
                  <text x={cxOf(i)} y={height - 6} className={cx('chart__tick ov-rhythm__day', ((last || hover === i) && d.value > 0) && 'is-active')} textAnchor="middle">
                    {d.label}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        {hover != null && data[hover] && width > 0 && (
          <div className="chart__tip" style={{ left: Math.min(width - 96, Math.max(0, cxOf(hover) - 48)), top: 0 }}>
            <span>{data[hover].title ?? data[hover].label}</span>
            <strong className="mono">{format(data[hover].value)}</strong>
          </div>
        )}
      </div>
      {!hasData && emptyMessage && <p className="ov-chart-empty-pill">{emptyMessage}</p>}
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th>{d.title ?? d.label}</th>
              <td>{format(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export { PerformanceLineChart } from './PerformanceLineChart';
export { PremiumChart } from './PremiumChart';
