// ─────────────────────────────────────────────────────────────────────────────
// ORBIT — Goal Trend Mini Chart (Compact Financial Sparkline + Drag-to-Pan)
// Recessed technical canvas with gridlines, idle latest reference line,
// directional glow, full H+V crosshair, and structured tooltip (date/time,
// crosshair, and structured tooltip (date/time, prev → curr, %, direction, delta).
// Strictly real observations from `goal.log`. Zero fabrication, zero backdrop-filter.
// Supports smooth horizontal drag-to-pan when history exceeds visible limit.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildMonotoneCubicPath, deriveGoalMiniSeries, type TrendDirection } from '../data/goalProgress';
import type { Goal } from '../data/types';
import { formatDateTime } from '../lib/date';
import { cx } from '../lib/id';
import { useLang } from '../lib/i18n';

const DIR_COLOR: Record<TrendDirection, string> = {
  up: 'var(--trend-up)',
  down: 'var(--trend-down)',
  flat: 'var(--trend-flat)',
};

const DIR_ARROW: Record<TrendDirection, string> = {
  up: '↗',
  down: '↘',
  flat: '→',
};

const MINI_LIMIT = 24;

function useWidth<T extends HTMLElement>(): [(node: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setW(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setM(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return m;
}

function formatDeltaPct(delta: number): string {
  if (delta > 0) return `+${delta}%`;
  if (delta < 0) return `${delta}%`;
  return '0%';
}

function formatDeltaPp(delta: number): string {
  if (delta > 0) return `+${delta}pp`;
  if (delta < 0) return `${delta}pp`;
  return '0pp';
}

function formatSignedValue(delta: number, unit: string): string {
  const num = delta > 0 ? `+${delta}` : `${delta}`;
  return unit ? `${num} ${unit}` : num;
}

interface MiniDragState {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  startPan: number;
  axis: 'pending' | 'horizontal' | 'vertical';
  dragged: boolean;
  captured: boolean;
}

export function GoalTrendMiniChart({ goal }: { goal: Goal }) {
  const { t } = useLang();
  const [setContainerEl, width] = useWidth<HTMLDivElement>();
  const mounted = useMounted();
  const gid = useId().replace(/:/g, '');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [panOffset, setPanOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<MiniDragState | null>(null);

  const mini = useMemo(() => deriveGoalMiniSeries(goal, MINI_LIMIT, panOffset), [goal, panOffset]);
  const { points, segments, latestDirection, totalObservations, maxPanOffset } = mini;
  const canPan = maxPanOffset > 0;

  useEffect(() => {
    setPanOffset(0);
    setActiveIdx(null);
    setIsDragging(false);
    dragRef.current = null;
  }, [goal.id]);

  useEffect(() => {
    setPanOffset((prev) => Math.max(0, Math.min(maxPanOffset, prev)));
  }, [maxPanOffset]);

  useEffect(() => {
    setActiveIdx(null);
  }, [points.length]);

  const count = points.length;

  // 0 observations — quiet, compact empty state
  if (totalObservations === 0 || count === 0) {
    return (
      <div className="goal-mini goal-mini--empty" data-testid="goal-mini-empty">
        <span className="goal-mini__empty-text">{t('goals.noUpdatesYet')}</span>
      </div>
    );
  }

  // Compact global-aligned terminal geometry (thin strip inside GoalCard)
  const height = 38;
  const padX = 8;
  const padY = 5;
  const innerW = Math.max(0, width - padX * 2);
  const innerH = height - padY * 2;
  const baseLineY = height - padY;

  const pcts = points.map((p) => p.percent);
  const minP = Math.min(...pcts);
  const maxP = Math.max(...pcts);
  const rangePad = maxP === minP ? 10 : Math.max(4, Math.round((maxP - minP) * 0.14));
  const yMin = Math.max(0, minP - rangePad);
  const yMax = Math.min(100, maxP + rangePad);
  const ySpan = Math.max(1, yMax - yMin);

  const xAt = (i: number) =>
    count <= 1 ? padX + innerW / 2 : padX + (i / (count - 1)) * innerW;
  const yAt = (pct: number) =>
    count <= 1
      ? padY + innerH / 2
      : padY + innerH - ((Math.max(yMin, Math.min(yMax, pct)) - yMin) / ySpan) * innerH;

  const pointDirections: TrendDirection[] = points.map((_, i) =>
    i === 0 ? 'flat' : segments[i - 1].direction,
  );

  const resolvedIdx = activeIdx !== null && activeIdx < count && !isDragging ? activeIdx : null;
  const activePoint = resolvedIdx !== null ? points[resolvedIdx] : null;
  const prevPoint = resolvedIdx !== null && resolvedIdx > 0 ? points[resolvedIdx - 1] : null;
  const activeSegment = resolvedIdx !== null && resolvedIdx > 0 ? segments[resolvedIdx - 1] : null;

  const hudPoint = activePoint ?? points[count - 1];
  const hudDirection: TrendDirection = activePoint
    ? activeSegment
      ? activeSegment.direction
      : 'flat'
    : latestDirection;

  const dirLabel = (dir: TrendDirection) =>
    dir === 'up' ? t('goals.trendUp') : dir === 'down' ? t('goals.trendDown') : t('goals.trendFlat');

  const hudBadgeText = (() => {
    if (count === 1) return `${hudPoint.percent}%`;
    if (activePoint) {
      if (!activeSegment) return `${hudPoint.percent}%`;
      return `${DIR_ARROW[activeSegment.direction]} ${formatDeltaPct(activeSegment.deltaPercent)}`;
    }
    const lastSeg = segments[segments.length - 1];
    return `${DIR_ARROW[lastSeg.direction]} ${formatDeltaPct(lastSeg.deltaPercent)}`;
  })();

  const selectAtClientX = (clientX: number, rect: DOMRect) => {
    if (count === 0 || innerW <= 0) return;
    if (count === 1) {
      setActiveIdx(0);
      return;
    }
    const rel = Math.max(0, Math.min(innerW, clientX - rect.left - padX));
    const idx = Math.round((rel / innerW) * (count - 1));
    setActiveIdx(Math.max(0, Math.min(count - 1, idx)));
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const drag: MiniDragState = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      startPan: panOffset,
      axis: 'pending',
      dragged: false,
      captured: false,
    };
    if (e.pointerType === 'mouse' && canPan) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.captured = true;
      } catch {
        // ignore
      }
    }
    dragRef.current = drag;
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (drag && e.pointerId === drag.pointerId) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (drag.axis === 'pending') {
        if (drag.pointerType !== 'mouse') {
          if (Math.hypot(dx, dy) >= 6) {
            if (Math.abs(dy) >= Math.abs(dx)) {
              drag.axis = 'vertical';
              return;
            }
            drag.axis = 'horizontal';
            if (canPan) {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.captured = true;
              } catch {
                // ignore
              }
            }
          } else {
            return;
          }
        } else if (Math.abs(dx) >= 5) {
          drag.axis = 'horizontal';
        }
      }

      if (drag.axis === 'horizontal' && canPan) {
        drag.dragged = true;
        setIsDragging(true);
        setActiveIdx(null);
        const obsDelta = Math.round((dx / Math.max(1, innerW)) * count);
        setPanOffset(Math.max(0, Math.min(maxPanOffset, drag.startPan + obsDelta)));
        return;
      }
      if (drag.axis === 'vertical') return;
    }

    if (e.pointerType === 'mouse' && !isDragging) {
      selectAtClientX(e.clientX, e.currentTarget.getBoundingClientRect());
    }
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (drag.captured) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    const isTouchTap = !drag.dragged && drag.pointerType !== 'mouse';
    dragRef.current = null;
    setIsDragging(false);
    if (isTouchTap) {
      selectAtClientX(e.clientX, e.currentTarget.getBoundingClientRect());
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (count === 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? 0 : Math.min(count - 1, prev + 1)));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveIdx((prev) => (prev === null ? count - 1 : Math.max(0, prev - 1)));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIdx(count - 1);
    } else if (e.key === 'Escape') {
      setActiveIdx(null);
    }
  };

  const lastIdx = count - 1;
  const lastX = xAt(lastIdx);
  const lastY = yAt(points[lastIdx].percent);
  const hGridFracs = [0.25, 0.5, 0.75];
  const vGridFracs = [0.25, 0.5, 0.75];
  const isDense = count > 16;

  return (
    <div className="goal-mini" data-testid="goal-mini-chart">
      <div className="goal-mini__hud">
        <span className="goal-mini__meta mono">
          {activePoint
            ? formatDateTime(activePoint.at)
            : count === 1
              ? t('goals.miniObsShortOne')
              : t('goals.miniObsShortOther', { count: totalObservations })}
        </span>
        <span
          className={`goal-mini__badge goal-mini__badge--${hudDirection} mono`}
          data-direction={hudDirection}
          data-testid="goal-mini-badge"
        >
          {hudBadgeText}
        </span>
      </div>

      <div ref={setContainerEl} className="goal-mini__canvas" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={t('goals.sparklineAria', { count: totalObservations })}
            tabIndex={0}
            className={cx(canPan && 'is-pannable', isDragging && 'is-dragging')}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onMouseLeave={() => {
              if (!isDragging) setActiveIdx(null);
            }}
            onDoubleClick={() => setPanOffset(0)}
            onKeyDown={handleKeyDown}
            onBlur={() => setActiveIdx(null)}
            data-can-pan={canPan ? 'true' : 'false'}
            data-pan-offset={panOffset}
          >
            <defs>
              <linearGradient id={`gm-up-${gid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--trend-up)" stopOpacity="0.26" />
                <stop offset="100%" stopColor="var(--trend-up)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id={`gm-down-${gid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--trend-down)" stopOpacity="0.26" />
                <stop offset="100%" stopColor="var(--trend-down)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id={`gm-flat-${gid}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--trend-flat)" stopOpacity="0.14" />
                <stop offset="100%" stopColor="var(--trend-flat)" stopOpacity="0" />
              </linearGradient>
              <filter id={`gm-glow-${gid}`} x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="2.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Minor vertical technical gridlines (matching global terminal) */}
            {vGridFracs.map((f) => {
              const gx = padX + f * innerW;
              return (
                <line
                  key={`vg-${f}`}
                  x1={gx}
                  x2={gx}
                  y1={padY}
                  y2={baseLineY}
                  className="goal-mini__grid-minor"
                />
              );
            })}

            {/* Major horizontal dashed gridlines (matching global terminal) */}
            {hGridFracs.map((f) => {
              const gy = padY + f * innerH;
              return (
                <line
                  key={`hg-${f}`}
                  x1={padX}
                  x2={width - padX}
                  y1={gy}
                  y2={gy}
                  className="goal-mini__grid"
                  strokeDasharray="2 5"
                />
              );
            })}

            {/* Idle latest-value dashed reference line */}
            {resolvedIdx === null && (
              <line
                x1={padX}
                x2={width - padX}
                y1={lastY}
                y2={lastY}
                stroke={DIR_COLOR[latestDirection]}
                strokeOpacity="0.4"
                strokeWidth="1"
                strokeDasharray="2 3"
                pointerEvents="none"
              />
            )}

            {/* Smooth overshoot-free directional curves + gradient wash (aligned with global Design) */}
            {count >= 2 && buildMonotoneCubicPath(points.map((p, idx) => ({ x: xAt(idx), y: yAt(p.percent) }))).map((bz, i) => {
              const seg = segments[i];
              const d = `M${bz.x1.toFixed(2)},${bz.y1.toFixed(2)} C${bz.cp1x.toFixed(2)},${bz.cp1y.toFixed(2)} ${bz.cp2x.toFixed(2)},${bz.cp2y.toFixed(2)} ${bz.x2.toFixed(2)},${bz.y2.toFixed(2)}`;
              const areaD = `${d} L${bz.x2.toFixed(2)},${baseLineY.toFixed(2)} L${bz.x1.toFixed(2)},${baseLineY.toFixed(2)} Z`;
              return (
                <g key={`seg-${seg.from.at}-${seg.to.at}-${i}`}>
                  <path
                    d={areaD}
                    fill={`url(#gm-${seg.direction}-${gid})`}
                    className="goal-mini__area"
                    style={{ opacity: mounted ? 1 : 0 }}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={DIR_COLOR[seg.direction]}
                    strokeWidth="1.85"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="goal-mini__seg"
                    data-testid="goal-mini-segment"
                    data-direction={seg.direction}
                    style={{ opacity: mounted ? 1 : 0 }}
                  />
                </g>
              );
            })}

            {/* Real observation markers (clean Design micro-dots) */}
            {count > 1 && points.map((p, i) => {
              if (i === lastIdx) return null;
              const dir = pointDirections[i];
              return (
                <circle
                  key={`dot-${p.at}-${i}`}
                  cx={xAt(i)}
                  cy={yAt(p.percent)}
                  r={resolvedIdx === i ? 3 : isDense ? 1.25 : 1.65}
                  fill={resolvedIdx === i ? 'var(--surface)' : DIR_COLOR[dir]}
                  fillOpacity={isDense && resolvedIdx !== i ? 0.72 : 1}
                  stroke={DIR_COLOR[dir]}
                  strokeWidth={resolvedIdx === i ? 1.5 : 0.7}
                  data-testid="goal-mini-point"
                  data-direction={dir}
                />
              );
            })}

            {/* Single observation or latest observation marker */}
            <g>
              <circle
                cx={lastX}
                cy={lastY}
                r={count === 1 ? 6 : 5}
                fill={DIR_COLOR[latestDirection]}
                fillOpacity="0.18"
              />
              <circle
                cx={lastX}
                cy={lastY}
                r={count === 1 ? 3 : 2.6}
                fill="var(--surface)"
                stroke={DIR_COLOR[latestDirection]}
                strokeWidth="1.7"
                data-testid="goal-mini-point"
                data-direction={latestDirection}
              />
            </g>

            {/* Full horizontal + vertical dashed crosshair with active glow ring (matching global terminal) */}
            {resolvedIdx !== null && activePoint && (
              <g pointerEvents="none">
                <line
                  x1={xAt(resolvedIdx)}
                  x2={xAt(resolvedIdx)}
                  y1={padY - 2}
                  y2={height - padY + 2}
                  className="goal-mini__crosshair-line"
                  strokeDasharray="2 3"
                />
                <line
                  x1={padX}
                  x2={width - padX}
                  y1={yAt(activePoint.percent)}
                  y2={yAt(activePoint.percent)}
                  className="goal-mini__crosshair-line"
                  strokeDasharray="2 3"
                />
                <circle
                  cx={xAt(resolvedIdx)}
                  cy={yAt(activePoint.percent)}
                  r="6.5"
                  fill={DIR_COLOR[hudDirection]}
                  fillOpacity="0.24"
                />
                <circle
                  cx={xAt(resolvedIdx)}
                  cy={yAt(activePoint.percent)}
                  r="3.6"
                  fill="var(--surface)"
                  stroke={DIR_COLOR[hudDirection]}
                  strokeWidth="2.1"
                  filter={`url(#gm-glow-${gid})`}
                />
              </g>
            )}
          </svg>
        )}

        {resolvedIdx !== null && activePoint && width > 0 && (
          <div
            className="chart__tip goal-mini__tip"
            style={{
              left: Math.min(Math.max(0, xAt(resolvedIdx) - 96), Math.max(0, width - 196)),
              bottom: height + 8,
            }}
            role="tooltip"
            data-testid="goal-mini-tooltip"
          >
            <div className="goal-mini__tip-head">
              <span className="goal-mini__tip-date">{formatDateTime(activePoint.at)}</span>
              <span
                className={`goal-mini__badge goal-mini__badge--${hudDirection} mono`}
                data-direction={hudDirection}
              >
                {activeSegment
                  ? `${DIR_ARROW[activeSegment.direction]} ${dirLabel(activeSegment.direction)} · ${formatDeltaPp(activeSegment.deltaPercent)}`
                  : t('goals.trendFirstObs')}
              </span>
            </div>
            <strong className="mono goal-mini__tip-val">
              {prevPoint
                ? `${prevPoint.value} → ${activePoint.value} / ${activePoint.target}`
                : `${activePoint.value} / ${activePoint.target}`}
              {goal.unit ? ` ${goal.unit}` : ''} · {activePoint.percent}%
            </strong>
            {activeSegment && (
              <span className="goal-mini__tip-sub mono">
                {formatSignedValue(activeSegment.deltaValue, goal.unit)} ({formatDeltaPct(activeSegment.deltaPercent)})
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
