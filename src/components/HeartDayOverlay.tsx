import { useMemo } from 'react';
import type { CSSProperties } from 'react';

/* ------------------------------------------------------------------------ */
/* HEART THEME — falling hearts along the right side of the window           */
/*                                                                          */
/* Rendered only when `useHeartThemeDay()` is true (the 17th of each month,  */
/* or a forced preview). Purely decorative: aria-hidden, pointer-events:none */
/* (from src/heart-theme.css), and hidden under prefers-reduced-motion.      */
/* ------------------------------------------------------------------------ */

const HEART_COLORS = ['#ff6fa5', '#ff8ab8', '#ffb0cf', '#f6ead7', '#e0447f', '#ffe3ef'];
const HEART_COUNT = 14;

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

export default function HeartDayOverlay() {
  const hearts = useMemo(buildHearts, []);

  return (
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
  );
}
