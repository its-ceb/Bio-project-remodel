import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CornerDownRight,
  ListChecks,
  Loader2,
  MessageSquareOff,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { database } from '@/lib/firebase';
import { get, onValue, ref, remove, update } from 'firebase/database';
import { badgeBackgroundStyle, getBadgePresentation, type UserProfileData } from '@/lib/badges';

/* ------------------------------------------------------------------------ */
/* FOUNDER SECRET REVIEWER — soft-deleted messages                           */
/*                                                                           */
/* Opened by typing 808 in the secret box at the bottom of Edit Profile     */
/* (founder accounts only). Replaces the chat UI entirely (its own page,     */
/* never overlapping the chat), with a Back button top-left and a scrollable */
/* list of Discord-thread-style cards:                                      */
/*   sender (with avatar) → recipient → message → date & time               */
/* Only records with `deleted: true` in `messages/` are listed. Each card   */
/* has a Delete button that permanently removes the record from the         */
/* Realtime Database (and clears any pin pointing at it). Cards can also be */
/* ticked and removed together via Select all / Delete selected.             */
/* ------------------------------------------------------------------------ */

interface DeletedMessageRecord {
  id: string;
  sender: string;
  receiver: string;
  text: string;
  imageUrl?: string;
  time: string;
  timestamp: number;
  deletedAt: number;
}

interface DeletedMessagesReviewerProps {
  userProfiles: Record<string, UserProfileData>;
  onBack: () => void;
}

const GROUP_PREFIX = 'gc_';

function recipientLabel(receiver: string, groupNames: Record<string, string>): string {
  if (receiver === 'general') return '#general-chat';
  if (receiver.startsWith(GROUP_PREFIX)) {
    return groupNames[receiver.slice(GROUP_PREFIX.length)] || 'Group chat';
  }
  return `@${receiver}`;
}

function formatDateTime(timestamp: number, fallbackTime: string): string {
  if (Number.isFinite(timestamp) && timestamp > 0) {
    return new Date(timestamp).toLocaleString([], {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return fallbackTime || 'Unknown time';
}

export default function DeletedMessagesReviewer({ userProfiles, onBack }: DeletedMessagesReviewerProps) {
  const [messages, setMessages] = useState<DeletedMessageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [groupNames, setGroupNames] = useState<Record<string, string>>({});

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  /* Multi-select: tick several cards (or Select all) and permanently delete them together. */
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmingBulk, setConfirmingBulk] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [bulkRestoring, setBulkRestoring] = useState(false);

  /* Group names (so group receivers show their real name instead of gc_…). */
  useEffect(() => {
    let cancelled = false;
    get(ref(database, 'groups'))
      .then((snapshot) => {
        if (cancelled) return;
        const raw = snapshot.val() as Record<string, { name?: string }> | null;
        const next: Record<string, string> = {};
        if (raw) {
          Object.entries(raw).forEach(([id, group]) => {
            if (group && typeof group.name === 'string') next[id] = group.name;
          });
        }
        setGroupNames(next);
      })
      .catch(() => {
        /* Names are a nice-to-have; keep the generic label if this fails. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* Live subscription: only `deleted === true` records, newest deletion first. */
  useEffect(() => {
    const unsubscribe = onValue(
      ref(database, 'messages'),
      (snapshot) => {
        const data = snapshot.val() as Record<string, Record<string, unknown>> | null;
        const next: DeletedMessageRecord[] = [];
        if (data) {
          Object.entries(data).forEach(([id, value]) => {
            if (!value || value.deleted !== true) return;
            next.push({
              id,
              sender: typeof value.sender === 'string' ? value.sender : '',
              receiver: typeof value.receiver === 'string' ? value.receiver : 'general',
              text: typeof value.text === 'string' ? value.text : '',
              ...(typeof value.imageUrl === 'string' && value.imageUrl ? { imageUrl: value.imageUrl } : {}),
              time: typeof value.time === 'string' ? value.time : '',
              timestamp: typeof value.timestamp === 'number' ? value.timestamp : 0,
              deletedAt: typeof value.deletedAt === 'number' ? value.deletedAt : 0,
            });
          });
        }
        next.sort((a, b) => (b.deletedAt || b.timestamp) - (a.deletedAt || a.timestamp));
        setMessages(next);
        setLoading(false);
        setLoadError('');
      },
      (error) => {
        console.error('Could not load deleted messages:', error);
        setLoadError('Could not load deleted messages. Check your connection and try again.');
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  /* Drop ticks for messages that disappeared from the list (deleted elsewhere). */
  useEffect(() => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => messages.some((msg) => msg.id === id));
      return next.length === prev.length ? prev : next;
    });
  }, [messages]);

  /* Auto-revert the "Confirm delete?" states after a few seconds. */
  useEffect(() => {
    if (!confirmingId) return;
    const timer = window.setTimeout(() => setConfirmingId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingId]);

  useEffect(() => {
    if (!confirmingBulk) return;
    const timer = window.setTimeout(() => setConfirmingBulk(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingBulk]);

  /* Clear every pinned-message record that points at one of the removed ids. */
  const clearPinsForMessages = async (removedIds: string[], pending: Record<string, unknown>) => {
    try {
      const pinsSnapshot = await get(ref(database, 'pinnedMessages'));
      const pins = pinsSnapshot.val() as Record<string, { messageId?: string }> | null;
      if (pins) {
        for (const [scope, pin] of Object.entries(pins)) {
          if (pin && typeof pin.messageId === 'string' && removedIds.includes(pin.messageId)) {
            pending[`pinnedMessages/${scope}`] = null;
          }
        }
      }
    } catch (pinError) {
      console.error('Could not clear pins for the deleted messages:', pinError);
    }
  };

  /* Restore: flip the soft-delete flags back (deleted: false, deletedAt removed)
     so the message shows up in the normal chat again. */
  const handleRestore = async (messageId: string) => {
    if (restoringId || bulkRestoring || deletingId || bulkDeleting) return;
    setRestoringId(messageId);
    setActionError('');
    setConfirmingId(null);
    setConfirmingBulk(false);
    try {
      await update(ref(database, `messages/${messageId}`), { deleted: false, deletedAt: null });
      setSelectedIds((prev) => prev.filter((id) => id !== messageId));
    } catch (err) {
      console.error('Error restoring message:', err);
      setActionError('Could not restore this message. Check your connection and try again.');
    } finally {
      setRestoringId(null);
    }
  };

  /* Power-delete buttons are unavailable while any restore is in flight. */
  const handlePermanentDelete = async (messageId: string) => {
    if (deletingId || bulkDeleting || restoringId || bulkRestoring) return;
    setDeletingId(messageId);
    setActionError('');

    try {
      const updates: Record<string, unknown> = { [`messages/${messageId}`]: null };
      await clearPinsForMessages([messageId], updates);
      if (Object.keys(updates).length > 1) {
        await update(ref(database), updates);
      } else {
        await remove(ref(database, `messages/${messageId}`));
      }
      setSelectedIds((prev) => prev.filter((id) => id !== messageId));
      setConfirmingBulk(false);
    } catch (err) {
      console.error('Error permanently deleting message:', err);
      setActionError('Could not delete this message. Check your connection and try again.');
    } finally {
      setDeletingId(null);
      setConfirmingId(null);
    }
  };

  const toggleSelected = (id: string) => {
    setConfirmingBulk(false);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allSelected = messages.length > 0 && messages.every((msg) => selectedIds.includes(msg.id));

  const toggleSelectAll = () => {
    setConfirmingBulk(false);
    setSelectedIds(allSelected ? [] : messages.map((msg) => msg.id));
  };

  /* Permanently delete every ticked message in one atomic multi-path update. */
  const handleBulkDelete = async () => {
    if (bulkDeleting || deletingId || bulkRestoring || restoringId) return;
    const ids = selectedIds.filter((id) => messages.some((msg) => msg.id === id));
    if (ids.length === 0) {
      setSelectedIds([]);
      setConfirmingBulk(false);
      return;
    }

    setBulkDeleting(true);
    setActionError('');
    try {
      const updates: Record<string, unknown> = {};
      ids.forEach((id) => {
        updates[`messages/${id}`] = null;
      });
      await clearPinsForMessages(ids, updates);
      await update(ref(database), updates);
      setSelectedIds([]);
      setConfirmingBulk(false);
    } catch (err) {
      console.error('Error permanently deleting selected messages:', err);
      setActionError('Could not delete the selected messages. Check your connection and try again.');
    } finally {
      setBulkDeleting(false);
    }
  };

  /* Restore every ticked message in one atomic update (deleted: false, deletedAt cleared). */
  const handleBulkRestore = async () => {
    if (bulkRestoring || restoringId || deletingId || bulkDeleting) return;
    const ids = selectedIds.filter((id) => messages.some((msg) => msg.id === id));
    if (ids.length === 0) {
      setSelectedIds([]);
      return;
    }

    setBulkRestoring(true);
    setActionError('');
    setConfirmingBulk(false);
    try {
      const updates: Record<string, unknown> = {};
      ids.forEach((id) => {
        updates[`messages/${id}/deleted`] = false;
        updates[`messages/${id}/deletedAt`] = null;
      });
      await update(ref(database), updates);
      setSelectedIds([]);
    } catch (err) {
      console.error('Error restoring selected messages:', err);
      setActionError('Could not restore the selected messages. Check your connection and try again.');
    } finally {
      setBulkRestoring(false);
    }
  };

  const total = messages.length;
  const subtitle = useMemo(
    () => `${total} deleted message${total === 1 ? '' : 's'}`,
    [total]
  );
  const selectedCount = selectedIds.length;

  return (
    <div className="fixed inset-0 z-[10000] flex flex-col bg-[#0b141a] font-sans text-slate-100">
      {/* STICKY TOP BAR with the Back button on the left */}
      <header className="flex shrink-0 items-center gap-3 border-b border-slate-800 bg-[#111b21] px-3 py-3 sm:px-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back to the chat"
          className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#1f2c34] px-3 py-2 text-xs font-bold text-slate-200 transition-colors hover:bg-slate-700 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-bold text-white">Deleted messages</h1>
          <p className="truncate text-[11px] text-slate-400">{subtitle}</p>
        </div>
        <span className="ml-auto hidden items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-600/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-300 sm:inline-flex">
          <ShieldAlert className="h-3 w-3" /> Founder only
        </span>
      </header>

      {/* MULTI-SELECT TOOLBAR */}
      {total > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-[#111b21]/95 px-3 py-2 sm:px-5">
          <button
            type="button"
            onClick={toggleSelectAll}
            disabled={bulkDeleting || bulkRestoring || !!deletingId || !!restoringId}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#1f2c34] px-2.5 py-1.5 text-[11px] font-bold text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-60"
          >
            <ListChecks className="h-3.5 w-3.5 text-emerald-400" />
            {allSelected ? 'Clear all' : 'Select all'}
          </button>
          <span className="text-[11px] font-semibold text-slate-400">
            {selectedCount} selected
          </span>
          <button
            type="button"
            disabled={selectedCount === 0 || bulkRestoring || !!restoringId || bulkDeleting || !!deletingId}
            onClick={() => void handleBulkRestore()}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 transition-colors hover:bg-emerald-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {bulkRestoring ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Restoring…
              </>
            ) : (
              <>
                <RotateCcw className="h-3.5 w-3.5" />
                Restore selected{selectedCount > 0 ? ` (${selectedCount})` : ''}
              </>
            )}
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || bulkRestoring || !!restoringId || bulkDeleting || !!deletingId}
            onClick={() => {
              if (bulkDeleting) return;
              if (confirmingBulk) void handleBulkDelete();
              else setConfirmingBulk(true);
            }}
            className={`ml-auto flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              confirmingBulk
                ? 'border-red-500 bg-red-600 text-white hover:bg-red-500'
                : 'border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-600 hover:text-white'
            }`}
          >
            {bulkDeleting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Deleting…
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" />
                {confirmingBulk
                  ? `Confirm delete ${selectedCount}?`
                  : `Delete selected${selectedCount > 0 ? ` (${selectedCount})` : ''}`}
              </>
            )}
          </button>
        </div>
      )}

      {/* SCROLLABLE LIST */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5">
        <div className="mx-auto w-full max-w-3xl space-y-4 pb-10">
          {actionError && (
            <p role="alert" className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-xs text-red-300">
              {actionError}
            </p>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading deleted messages…
            </div>
          ) : loadError ? (
            <p className="py-16 text-center text-sm text-slate-400">{loadError}</p>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-20 text-center text-slate-500">
              <MessageSquareOff className="h-10 w-10 opacity-40" />
              <p className="text-sm">No deleted messages.</p>
              <p className="text-xs text-slate-600">Messages deleted with the Delete button will appear here.</p>
            </div>
          ) : (
            messages.map((msg) => {
              const profile = userProfiles[msg.sender];
              const badge = getBadgePresentation(profile);
              const initial = (msg.sender || '?').slice(0, 2).toUpperCase();
              const isConfirming = confirmingId === msg.id;
              const isDeleting = deletingId === msg.id;
              const isRestoring = restoringId === msg.id;
              const isSelected = selectedIds.includes(msg.id);
              /* Any in-flight action on this card blocks the others. */
              const rowBusy = bulkDeleting || bulkRestoring || isRestoring || isDeleting;
              const busy = rowBusy || (!!deletingId && !isDeleting) || (!!restoringId && !isRestoring);

              return (
                <article
                  key={msg.id}
                  className={`rounded-2xl border p-4 shadow-lg shadow-black/20 transition-colors sm:p-5 ${
                    isSelected
                      ? 'border-emerald-500/70 bg-[#1f2c34] ring-1 ring-emerald-500/50'
                      : 'border-slate-700/70 bg-[#1f2c34]'
                  }`}
                >
                  {/* Sender + avatar, checkbox on the left, delete button on the right */}
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleSelected(msg.id)}
                      disabled={rowBusy}
                      aria-pressed={isSelected}
                      aria-label={isSelected ? 'Unselect this message' : 'Select this message'}
                      title={isSelected ? 'Unselect' : 'Select'}
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors disabled:opacity-50 ${
                        isSelected
                          ? 'border-emerald-400 bg-emerald-500 text-white'
                          : 'border-slate-400 bg-slate-900/90 text-transparent hover:border-emerald-400 hover:text-emerald-400/50'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>

                    {profile?.avatarUrl ? (
                      <img
                        src={profile.avatarUrl}
                        alt={msg.sender || 'Unknown user'}
                        className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-slate-700"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white ring-2 ring-slate-700">
                        {initial}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-white">{msg.sender || 'Unknown user'}</span>
                        {badge && (
                          <span
                            style={badgeBackgroundStyle(badge.colors)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-white/25 px-1.5 py-0.5 font-mono text-[9px] font-black uppercase tracking-wider text-white"
                          >
                            <span>{badge.emoji}</span>
                            <span>{badge.text}</span>
                          </span>
                        )}
                      </div>
                      {/* To whom the message was sent */}
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                        <CornerDownRight className="h-3 w-3 shrink-0" />
                        to <span className="text-emerald-300">{recipientLabel(msg.receiver, groupNames)}</span>
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-col items-stretch gap-1.5 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={() => void handleRestore(msg.id)}
                        disabled={busy || isDeleting || bulkDeleting}
                        title="Put this message back in the chat"
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 transition-colors hover:bg-emerald-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isRestoring ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Restoring…
                          </>
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" /> Restore
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isDeleting || busy) return;
                          if (isConfirming) void handlePermanentDelete(msg.id);
                          else setConfirmingId(msg.id);
                        }}
                        disabled={isDeleting || busy}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                          isConfirming
                            ? 'border-red-500 bg-red-600 text-white hover:bg-red-500'
                            : 'border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-600 hover:text-white'
                        } disabled:cursor-not-allowed disabled:opacity-60`}
                      >
                        {isDeleting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Deleting…
                          </>
                        ) : (
                          <>
                            <Trash2 className="h-3.5 w-3.5" />
                            {isConfirming ? 'Confirm delete?' : 'Delete'}
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Message content in its own inset frame */}
                  <div className="mt-3 rounded-xl border border-slate-700/60 bg-[#111b21] px-3.5 py-3">
                    {msg.text ? (
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-100">
                        {msg.text}
                      </p>
                    ) : !msg.imageUrl ? (
                      <p className="text-xs italic text-slate-500">(no text)</p>
                    ) : null}
                    {msg.imageUrl && (
                      <img
                        src={msg.imageUrl}
                        alt="Message attachment"
                        loading="lazy"
                        className="mt-2 max-h-60 rounded-lg border border-slate-700 object-contain"
                      />
                    )}
                  </div>

                  {/* Date and time */}
                  <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                    <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span>{formatDateTime(msg.timestamp, msg.time)}</span>
                    {msg.deletedAt > 0 && (
                      <span className="text-slate-500">· deleted {formatDateTime(msg.deletedAt, '')}</span>
                    )}
                  </p>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
