import { get, ref } from 'firebase/database';
import { database } from '@/lib/firebase';

/* ------------------------------------------------------------------------ */
/* SECRET CHAT ENTRY CODE                                                    */
/*                                                                           */
/* The numeric passcode asked for before the chat UI opens (three taps on    */
/* the copyright line). It lives in Firebase at `settings/chatEntryCode` so   */
/* the founder can change it from the chat's Settings panel without a         */
/* redeploy. Until a custom code is saved, the original 6767 is used.         */
/* ------------------------------------------------------------------------ */

export const DEFAULT_CHAT_ENTRY_CODE = '6767';
export const CHAT_ENTRY_CODE_PATH = 'settings/chatEntryCode';
export const CHAT_ENTRY_CODE_LENGTH = 4;

/** Accepts exactly 4 digits, e.g. "0420". Returns the clean code or null. */
export function normaliseChatEntryCode(value: string): string | null {
  const clean = value.trim();
  if (!new RegExp(`^\\d{${CHAT_ENTRY_CODE_LENGTH}}$`).test(clean)) return null;
  return clean;
}

/**
 * Reads the live code from Firebase. Falls back to the default 6767 when no
 * custom code has been saved yet or the lookup fails (e.g. offline), so a
 * network problem can never lock everyone out of the chat.
 */
export async function fetchChatEntryCode(): Promise<string> {
  try {
    const snapshot = await get(ref(database, CHAT_ENTRY_CODE_PATH));
    const raw = snapshot.exists() ? snapshot.val() : null;
    if (typeof raw === 'string') {
      return normaliseChatEntryCode(raw) ?? DEFAULT_CHAT_ENTRY_CODE;
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return normaliseChatEntryCode(String(raw).padStart(CHAT_ENTRY_CODE_LENGTH, '0')) ?? DEFAULT_CHAT_ENTRY_CODE;
    }
  } catch (err) {
    console.error('Could not read the chat entry code:', err);
  }
  return DEFAULT_CHAT_ENTRY_CODE;
}
