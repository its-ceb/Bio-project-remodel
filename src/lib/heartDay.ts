import { useEffect, useState } from 'react';

/* ------------------------------------------------------------------------ */
/* 17th-OF-THE-MONTH HEART THEME                                            */
/*                                                                          */
/* SecretChat dresses itself in pink, black and creme — with hearts falling */
/* along the side of the window — on the 17th of every month only. On every */
/* other day `isHeartThemeDay()` is false, the theme class is never added,  */
/* and the regular green/black liquid-glass theme renders untouched.        */
/* The visual layer lives in its own stylesheet: src/heart-theme.css.       */
/* ------------------------------------------------------------------------ */

export const HEART_DAY_OF_MONTH = 17;

/** Class added to the chat roots (and the message-popup portal) on the day. */
export const HEART_THEME_CLASS = 'chat-heart-day';

/**
 * Escape hatch for previewing the theme on any day: append `?heartday=1`
 * to the site URL to force the heart theme on (or `?heartday=0` to force it
 * off). Without the query parameter the 17th-of-the-month rule applies.
 */
function readPreviewOverride(): boolean | null {
  if (typeof window === 'undefined') return null;

  try {
    const value = new URLSearchParams(window.location.search).get('heartday');
    if (value === '1' || value === 'true' || value === 'on') return true;
    if (value === '0' || value === 'false' || value === 'off') return false;
  } catch {
    /* Unparseable URL: fall through to the date check. */
  }

  return null;
}

/** True on the 17th of each month (local time), or when preview-forced. */
export function isHeartThemeDay(date: Date = new Date()): boolean {
  const override = readPreviewOverride();
  if (override !== null) return override;
  return date.getDate() === HEART_DAY_OF_MONTH;
}

const HEART_DAY_RECHECK_MS = 30_000;

/**
 * React hook wrapping `isHeartThemeDay()` with a periodic re-check, so a
 * chat left open across midnight flips back to the normal theme (or into
 * the heart theme) without a page reload.
 */
export function useHeartThemeDay(): boolean {
  const [isHeartDay, setIsHeartDay] = useState<boolean>(() => isHeartThemeDay());

  useEffect(() => {
    const id = window.setInterval(() => {
      setIsHeartDay(isHeartThemeDay());
    }, HEART_DAY_RECHECK_MS);
    return () => window.clearInterval(id);
  }, []);

  return isHeartDay;
}

/* Accent colours written to inline styles from JavaScript can't be reached
   by the stylesheet, so the on-the-day equivalents live here for SecretChat
   to switch between. Values mirror src/heart-theme.css. */
export interface ChatAccentPalette {
  /** Sidebar unread pill / dot. */
  unreadBadge: string;
  /** Swipe-to-reply icon colour. */
  swipeIconColor: string;
  /** Swipe-to-reply icon border. */
  swipeIconBorder: string;
  /** Swipe-to-reply icon fill once the gesture is armed. */
  swipeIconArmedBackground: string;
  /** Swipe-to-reply icon glyph once the gesture is armed. */
  swipeIconArmedColor: string;
}

const NORMAL_ACCENTS: ChatAccentPalette = {
  unreadBadge: '#25d366',
  swipeIconColor: '#34d399',
  swipeIconBorder: 'rgba(16, 185, 129, 0.3)',
  swipeIconArmedBackground: 'rgba(16, 185, 129, 0.25)',
  swipeIconArmedColor: '#ffffff',
};

const HEART_DAY_ACCENTS: ChatAccentPalette = {
  unreadBadge: '#f0558f',
  swipeIconColor: '#ff8ab8',
  swipeIconBorder: 'rgba(255, 111, 165, 0.35)',
  swipeIconArmedBackground: 'rgba(255, 111, 165, 0.28)',
  swipeIconArmedColor: '#fff7ec',
};

export function getChatAccents(isHeartDay: boolean): ChatAccentPalette {
  return isHeartDay ? HEART_DAY_ACCENTS : NORMAL_ACCENTS;
}
