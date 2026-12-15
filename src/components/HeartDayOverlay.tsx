import { useMemo } from 'react';
import type { CSSProperties } from 'react';

/* ------------------------------------------------------------------------ */
/* HEART THEME — decorative heart layers                                     */
/*                                                                           */
/* Rendered only when `useHeartThemeDay()` is true (the 17th of each month,  */
/* or a forced preview):                                                     */
/*  - hanging heart ornaments along the top edge, gently swaying             */
/*  - hearts falling down the right side of the window                       */
/* Purely decorative: aria-hidden, pointer-events:none (from                 */
/* src/heart-theme.css), and hidden under prefers-reduced-motion.            */
/* ------------------------------------------------------------------------ */

const HEART_COLORS = ['#ff6fa5', '#ff8ab8', '#ffb0cf', '#f6ead7', '#e0447f', '#ffe3ef'];
const HEART_COUNT = 14;

/* Ornament caps: a little creme/gold metallic cap on each hanging heart. */
const ORNAMENT_CAPS = ['#edc98b', '#f6ead7'];
const HANGING_HEART_COUNT = 10;

/* Deterministic pseudo-random values so the arrangement is stable across
   re-renders instead of jumping every time the chat state changes. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

interface HeartSpec {
  key: number;
  x: number;
  size: number;
  duration: number;
  delay: number;
  swayDuration: number;
  drift: number;
  opacity: number;
  color: string;
}

function buildHearts(): HeartSpec[] {
  const rand = seeded(0x17feb);
  return Array.from({ length: HEART_COUNT }, (_, index) => {
    const size = 11 + Math.round(rand() * 14);
    return {
      key: index,
      x: Math.round(rand() * 44), // 0–44% across the strip (left edge position)
      size,
      duration: 9 + rand() * 7,
      delay: -(rand() * 14), // negative delay starts hearts mid-fall
      swayDuration: 2.6 + rand() * 2.2,
      drift: 4 + rand() * 6,
      opacity: 0.32 + rand() * 0.4,
      color: HEART_COLORS[index % HEART_COLORS.length],
    };
  });
}

interface HangingHeartSpec {
  key: number;
  x: number; // percent across the window
  size: number; // ornament width in px
  drop: number; // string length in px
  swayDuration: number;
  swayDelay: number;
  swayAngle: number;
  color: string;
  cap: string;
}

function buildHangingHearts(): HangingHeartSpec[] {
  const rand = seeded(0x17ab);
  return Array.from({ length: HANGING_HEART_COUNT }, (_, index) => {
    // Spread evenly across the top, with a little jitter so the row feels
    // hand-hung instead of gridded.
    const baseX = 6 + (88 * index) / (HANGING_HEART_COUNT - 1);
    const x = Math.min(95, Math.max(5, baseX + (rand() * 6 - 3)));
    return {
      key: index,
      x: Math.round(x * 10) / 10,
      size: 14 + Math.round(rand() * 12),
      drop: 6 + Math.round(rand() * 52),
      swayDuration: 3.2 + rand() * 2.8,
      swayDelay: -(rand() * 6), // negative delay starts ornaments mid-sway
      swayAngle: 2.4 + rand() * 2.6,
      color: HEART_COLORS[index % HEART_COLORS.length],
      cap: ORNAMENT_CAPS[index % ORNAMENT_CAPS.length],
    };
  });
}

export default function HeartDayOverlay() {
  const hearts = useMemo(buildHearts, []);
  const hangingHearts = useMemo(buildHangingHearts, []);

  return (
    <>
      {/* HANGING HEART ORNAMENTS — top edge, swaying like Christmas baubles */}
      <div className="chat-hanging-hearts-layer" aria-hidden="true">
        {hangingHearts.map((heart) => (
          <span
            key={heart.key}
            className="chat-hanging-heart"
            style={
              {
                '--hang-x': `${heart.x}%`,
                '--hang-size': `${heart.size}px`,
                '--hang-drop': `${heart.drop}px`,
                '--hang-sway-duration': `${heart.swayDuration.toFixed(2)}s`,
                '--hang-delay': `${heart.swayDelay.toFixed(2)}s`,
                '--hang-angle': `${heart.swayAngle.toFixed(2)}deg`,
                '--hang-color': heart.color,
                '--hang-cap': heart.cap,
              } as CSSProperties
            }
          >
            <span className="chat-hanging-heart-string" />
            <svg
              className="chat-hanging-heart-ornament"
              viewBox="0 0 24 30"
              fill="none"
              focusable="false"
            >
              {/* Ornament bail loop + cap sitting on the heart's top cleft */}
              <rect x="11.1" y="0" width="1.8" height="3.6" rx="0.9" fill="var(--hang-cap)" />
              <rect x="9.4" y="3" width="5.2" height="2.4" rx="1" fill="var(--hang-cap)" />
              <g transform="translate(0 5)">
                <path
                  fill="currentColor"
                  d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                />
                {/* Glossy highlight so the heart reads as a bauble */}
                <ellipse
                  cx="8.4"
                  cy="8.4"
                  rx="2.1"
                  ry="1.15"
                  fill="#ffffff"
                  opacity="0.36"
                  transform="rotate(-25 8.4 8.4)"
                />
              </g>
            </svg>
          </span>
        ))}
      </div>

      {/* FALLING HEARTS — along the right side of the window */}
      <div className="chat-hearts-layer" aria-hidden="true">
        {hearts.map((heart) => (
          <span
            key={heart.key}
            className="chat-heart"
            style={
              {
                '--heart-x': `${heart.x}%`,
                '--heart-size': `${heart.size}px`,
                '--heart-duration': `${heart.duration.toFixed(2)}s`,
                '--heart-delay': `${heart.delay.toFixed(2)}s`,
                '--heart-sway-duration': `${heart.swayDuration.toFixed(2)}s`,
                '--heart-drift': `${heart.drift.toFixed(1)}px`,
                '--heart-opacity': heart.opacity.toFixed(2),
                '--heart-color': heart.color,
              } as CSSProperties
            }
          >
            <svg viewBox="0 0 24 24" fill="currentColor" focusable="false">
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
            </svg>
          </span>
        ))}
      </div>
    </>
  );
}
