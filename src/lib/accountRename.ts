import { database } from '@/lib/firebase';
import { get, ref, update } from 'firebase/database';
import type { UserProfileData } from '@/lib/badges';

/* ------------------------------------------------------------------------ */
/* ACCOUNT RENAME                                                            */
/* A username is baked into a lot of RTDB paths, so a rename writes one     */
/* single multi-path update that moves every reference at once: profile,    */
/* password, messages, read receipts, reactions, replies, group memberships, */
/* presence, typing flags and pinned-message records. Nothing is left       */
/* pointing at the old name.                                                 */
/* Used by:                                                                  */
/*  - UserProfileModal (founder renaming their own account)                 */
/*  - SecretChat Administration panel (founder renaming any user)           */
/* ------------------------------------------------------------------------ */

/** Realtime Database keys cannot contain . # $ [ ] / — these are the safe
    characters a username may use. */
export const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,20}$/;

export interface RenameAccountOptions {
  /** Password to store on the new account record. Defaults to the existing one. */
  password?: string;
  /** Replaces the profile payload on the new account record (own-profile save).
      When omitted, the existing profile is carried over unchanged. */
  profile?: UserProfileData;
}

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null;

export function isValidUsername(name: string): boolean {
  return USERNAME_PATTERN.test(name);
}

/** Rename `from` -> `to` everywhere in the database. Throws if either account
    is missing or the target name is already taken. */
export async function renameAccount(
  from: string,
  to: string,
  options: RenameAccountOptions = {}
): Promise<void> {
  if (!from || !to || from === to) {
    throw new Error('Invalid rename target.');
  }
  if (!USERNAME_PATTERN.test(to)) {
    throw new Error('Usernames can use letters, numbers, "_" and "-" (3–20 characters).');
  }

  const sourceSnap = await get(ref(database, `users/${from}`));
  if (!sourceSnap.exists()) {
    throw new Error(`Account @${from} no longer exists.`);
  }
  const sourceValue = (sourceSnap.val() ?? {}) as UnknownRecord;
  const existingPassword = typeof sourceValue.password === 'string' ? sourceValue.password : '';
  const existingProfile: UserProfileData = isRecord(sourceValue.profile)
    ? (sourceValue.profile as UserProfileData)
    : {};

  const targetSnap = await get(ref(database, `users/${to}`));
  if (targetSnap.exists()) {
    throw new Error(`The username "${to}" is already taken.`);
  }

  const updates: Record<string, unknown> = {};

  updates[`users/${to}`] = {
    password: options.password !== undefined ? options.password : existingPassword,
    profile: options.profile !== undefined ? options.profile : existingProfile,
  };
  updates[`users/${from}`] = null;
  updates[`presence/${from}`] = null;
  updates[`presence/${to}`] = true;

  // messages: sender, receiver, read receipts, reactions and reply quotes
  const messagesSnap = await get(ref(database, 'messages'));
  const messages = messagesSnap.val() as UnknownRecord | null;
  if (messages) {
    Object.entries(messages).forEach(([id, rawMsg]) => {
      if (!isRecord(rawMsg)) return;

      if (rawMsg.sender === from) updates[`messages/${id}/sender`] = to;
      if (rawMsg.receiver === from) updates[`messages/${id}/receiver`] = to;

      if (isRecord(rawMsg.readBy) && rawMsg.readBy[from]) {
        updates[`messages/${id}/readBy/${from}`] = null;
        updates[`messages/${id}/readBy/${to}`] = true;
      }

      if (isRecord(rawMsg.reactions)) {
        Object.entries(rawMsg.reactions).forEach(([emoji, rawUsers]) => {
          if (isRecord(rawUsers) && rawUsers[from]) {
            updates[`messages/${id}/reactions/${emoji}/${from}`] = null;
            updates[`messages/${id}/reactions/${emoji}/${to}`] = true;
          }
        });
      }

      if (isRecord(rawMsg.replyTo) && rawMsg.replyTo.sender === from) {
        updates[`messages/${id}/replyTo/sender`] = to;
      }
    });
  }

  // group memberships + group creator
  const groupsSnap = await get(ref(database, 'groups'));
  const groups = groupsSnap.val() as UnknownRecord | null;
  if (groups) {
    Object.entries(groups).forEach(([id, rawGroup]) => {
      if (!isRecord(rawGroup)) return;
      if (isRecord(rawGroup.members) && rawGroup.members[from]) {
        updates[`groups/${id}/members/${from}`] = null;
        updates[`groups/${id}/members/${to}`] = true;
      }
      if (rawGroup.createdBy === from) updates[`groups/${id}/createdBy`] = to;
    });
  }

  // drop any stale "typing" flag left under the old name
  const typingSnap = await get(ref(database, 'typing'));
  const typing = typingSnap.val() as UnknownRecord | null;
  if (typing) {
    Object.entries(typing).forEach(([channel, rawUsers]) => {
      if (isRecord(rawUsers) && rawUsers[from]) updates[`typing/${channel}/${from}`] = null;
    });
  }

  // pinned-message banners store the sender and who pinned them
  const pinsSnap = await get(ref(database, 'pinnedMessages'));
  const pins = pinsSnap.val() as UnknownRecord | null;
  if (pins) {
    Object.entries(pins).forEach(([scope, rawPin]) => {
      if (!isRecord(rawPin)) return;
      if (rawPin.sender === from) updates[`pinnedMessages/${scope}/sender`] = to;
      if (rawPin.pinnedBy === from) updates[`pinnedMessages/${scope}/pinnedBy`] = to;
    });
  }

  // Remember the rename so the renamed user's open session can follow it
  // (their old key disappears, which would otherwise look like deletion).
  updates[`accountRenames/${to}`] = { from, to, at: Date.now() };

  await update(ref(database), updates);
}
