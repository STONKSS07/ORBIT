import { useId } from 'react';
import { useReducedMotion } from '../lib/motion';

const RING = 'M44 24 A20 8 0 1 1 4 24 A20 8 0 1 1 44 24';

/**
 * ORBIT identity: a luminous core, a tilted orbital ring with a travelling
 * satellite, and a faint counter-orbit. The satellite is drawn beneath the
 * core so it slips behind it on the far side. Motion is slow (9s/orbit)
 * and disabled entirely under reduced-motion preferences.
 */
export function OrbitMark({ size = 28, animated = true, title = 'ORBIT' }: { size?: number; animated?: boolean; title?: string }) {
  const gid = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const move = animated && !reduce;
  return (
    <svg className="orbit-mark" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={title}>
      <defs>
        <radialGradient id={`core-${gid}`} cx="38%" cy="34%" r="72%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
          <stop offset="38%" stopColor="var(--accent)" />
          <stop offset="100%" stopColor="var(--accent-deep)" />
        </radialGradient>
      </defs>
      <ellipse cx="24" cy="24" rx="21" ry="6.5" transform="rotate(34 24 24)" fill="none" stroke="var(--mint)" strokeOpacity="0.32" strokeWidth="1" />
      <g transform="rotate(-28 24 24)">
        <path d={RING} fill="none" stroke="var(--accent)" strokeOpacity="0.85" strokeWidth="1.5" />
        <circle r="2.7" fill="var(--mint)" cx={move ? 0 : 44} cy={move ? 0 : 24}>
          {move && <animateMotion dur="9s" repeatCount="indefinite" path={RING} />}
        </circle>
      </g>
      <circle cx="24" cy="24" r="7.5" fill={`url(#core-${gid})`} />
    </svg>
  );
}

export function Wordmark({ collapsed = false, subtitle }: { collapsed?: boolean; subtitle: string }) {
  return (
    <span className="wordmark">
      <OrbitMark size={30} />
      {!collapsed && (
        <span className="wordmark__text">
          ORBIT<span className="wordmark__sub">{subtitle}</span>
        </span>
      )}
    </span>
  );
}
