import React, { useState, useEffect } from 'react';
import {
  X, User, Upload, Loader2, AtSign, KeyRound, ShieldCheck, ShieldAlert, Eye, EyeOff, AlertTriangle, Lock
} from 'lucide-react';
import { database } from '@/lib/firebase';
import { ref, update, get } from 'firebase/database';
import { badgeBackgroundStyle, getBadgePresentation, type UserProfileData } from '@/lib/badges';
import { USERNAME_PATTERN, renameAccount } from '@/lib/accountRename';

export type { UserProfileData } from '@/lib/badges';

interface UserProfileModalProps {
  username: string;
  currentProfile: UserProfileData;
  onClose: () => void;
  onProfileUpdated: () => void;
  /* Called after a successful rename so the parent can point its session at
     the new username (state + localStorage). Optional: without it the modal
     falls back to updating localStorage itself. */
  onUsernameChanged?: (newUsername: string) => void;
  /* Called with (oldUsername, newUsername) just before the rename writes.
     The parent uses it so the moment where the old account key disappears is
     not mistaken for the account being deleted. */
  onUsernameWillChange?: (oldUsername: string, newUsername: string) => void;
  /* Called when a save discovers this account no longer exists in Firebase
     (e.g. the founder deleted it from another device). The parent signs out. */
  onAccountRemoved?: () => void;
  /* Secret founder code typed into the bottom-right box. "808" asks the
     parent to open the deleted-message reviewer page. */
  onOpenDeletedReviewer?: () => void;
}

const IMGBB_API_KEY = '9e341096967527234e9d141032f6a8c5';

const MIN_PASSWORD_LENGTH = 4;

type UsernameStatus = 'idle' | 'invalid' | 'checking' | 'available' | 'taken';

export default function UserProfileModal({
  username,
  currentProfile,
  onClose,
  onProfileUpdated,
  onUsernameChanged,
  onUsernameWillChange,
  onAccountRemoved,
  onOpenDeletedReviewer,
}: UserProfileModalProps) {
  const [bio, setBio] = useState(currentProfile.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(currentProfile.avatarUrl || '');
  const [secretCode, setSecretCode] = useState('');
  /* Typing 808 in the secret box (founder accounts only) opens the deleted
     message reviewer page, which replaces the chat. */
  const handleSecretCodeChange = (value: string) => {
    setSecretCode(value);
    if (value.trim() === '808' && currentProfile.isFounder && onOpenDeletedReviewer) {
      setSecretCode('');
      onOpenDeletedReviewer();
    }
  };
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  // ---- account (username + password) ----
  const [newUsername, setNewUsername] = useState(username);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<UsernameStatus>('idle');

  /* Usernames are locked for everyone except the founder, who can rename
     their own account here (other accounts are renamed from the founder's
     Administration panel). The secret founder code also unlocks it. */
  const isFounderAccount = currentProfile.isFounder === true || secretCode.trim() === '777-founder';
  const canChangeUsername = isFounderAccount;

  const trimmedUsername = newUsername.trim();
  const usernameChanged = canChangeUsername && trimmedUsername !== username;
  const wantsNewPassword = newPassword.length > 0;
  // a username or password change must be authorised with the current password
  const needsCurrentPassword = usernameChanged || wantsNewPassword;

  /* Live availability check, debounced so we don't hit the database on
     every keystroke. */
  useEffect(() => {
    if (!usernameChanged) {
      setUsernameStatus('idle');
      return;
    }
    if (!USERNAME_PATTERN.test(trimmedUsername)) {
      setUsernameStatus('invalid');
      return;
    }

    setUsernameStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const snap = await get(ref(database, `users/${trimmedUsername}`));
        setUsernameStatus(snap.exists() ? 'taken' : 'available');
      } catch (err) {
        console.error('Username availability check failed:', err);
        setUsernameStatus('idle');
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [trimmedUsername, usernameChanged]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingImage(true);

    const formData = new FormData();
    formData.append('image', file);

    try {
      const response = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, {
        method: 'POST',
        body: formData,
      });

      const result = await response.json();

      if (result.success && result.data?.url) {
        setAvatarUrl(result.data.url);
      } else {
        console.error('ImgBB upload error:', result);
      }
    } catch (err) {
      console.error('Failed to upload image to ImgBB:', err);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = () => {
    setAvatarUrl('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountError('');

    /* ---------------- validate the account changes ---------------- */
    if (usernameChanged && !canChangeUsername) {
      setAccountError('Only the founder can change a username.');
      return;
    }
    if (usernameChanged) {
      if (!USERNAME_PATTERN.test(trimmedUsername)) {
        setAccountError('Usernames can use letters, numbers, "_" and "-" (3–20 characters).');
        return;
      }
      if (usernameStatus === 'taken') {
        setAccountError(`"${trimmedUsername}" is already taken. Please pick another one.`);
        return;
      }
    }

    if (wantsNewPassword) {
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        setAccountError(`Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
        return;
      }
      if (newPassword !== confirmPassword) {
        setAccountError('The new passwords do not match.');
        return;
      }
    }

    if (needsCurrentPassword && !currentPassword) {
      setAccountError('Enter your current password to change your username or password.');
      return;
    }

    setSaving(true);

    try {
      /* ------------- confirm the account still exists -------------- */
      const accountSnap = await get(ref(database, `users/${username}`));
      if (!accountSnap.exists()) {
        onAccountRemoved?.();
        return;
      }

      /* ------------- verify the current password -------------- */
      let existingPassword = '';
      if (needsCurrentPassword) {
        const passSnap = await get(ref(database, `users/${username}/password`));
        existingPassword = (passSnap.val() as string) || '';

        if (currentPassword !== existingPassword) {
          setAccountError('Your current password is incorrect.');
          return;
        }

        // re-check availability at save time (someone may have taken it)
        if (usernameChanged) {
          const nameSnap = await get(ref(database, `users/${trimmedUsername}`));
          if (nameSnap.exists()) {
            setAccountError(`"${trimmedUsername}" was just taken. Please pick another one.`);
            return;
          }
        }
      }

      /* ---------------- profile payload ---------------- */
      const isFounderClaim = secretCode.trim() === '777-founder' || currentProfile.isFounder;
      // Retired 400/600 badges resolve to null, so the next profile save
      // cleans their text from that user's profile instead of preserving them.
      const retainedBadge = getBadgePresentation(currentProfile);

      const updatePayload: UserProfileData = {
        bio,
        avatarUrl,
        ...(isFounderClaim
          ? {
              badgeText: 'FOUNDER',
              badgeEmoji: '🐺',
              badgeColors: '',
              isFounder: true,
            }
          : {
              badgeText: retainedBadge?.text || '',
              badgeEmoji: retainedBadge?.emoji || '',
              badgeColors: currentProfile.badgeColors || '',
              isFounder: false,
            }),
      };

      const finalPassword = wantsNewPassword ? newPassword : existingPassword;

      /* ---------------- write ---------------- */
      if (usernameChanged) {
        onUsernameWillChange?.(username, trimmedUsername);
        try {
          await renameAccount(username, trimmedUsername, {
            password: finalPassword,
            profile: updatePayload,
          });
        } catch (renameErr) {
          onUsernameWillChange?.(username, username);
          throw renameErr;
        }
      } else {
        await update(ref(database, `users/${username}/profile`), updatePayload);
        if (wantsNewPassword) {
          await update(ref(database, `users/${username}`), { password: newPassword });
        }
      }

      onProfileUpdated();

      if (usernameChanged) {
        if (onUsernameChanged) {
          onUsernameChanged(trimmedUsername);
        } else {
          // keep the session valid even if the parent doesn't handle renames
          localStorage.setItem('secret_chat_user', trimmedUsername);
        }
      }

      onClose();
    } catch (err) {
      console.error('Error updating profile:', err);
      setAccountError(
        err instanceof Error && err.message
          ? err.message
          : 'Something went wrong while saving. Please check your connection and try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const usernameHint = () => {
    if (!usernameChanged) return null;
    if (usernameStatus === 'invalid') {
      return (
        <p className="mt-1 flex items-center gap-1 text-[10px] text-amber-400">
          <AlertTriangle className="h-3 w-3" /> Letters, numbers, "_" and "-" only (3–20 characters).
        </p>
      );
    }
    if (usernameStatus === 'checking') {
      return (
        <p className="mt-1 flex items-center gap-1 text-[10px] text-slate-400">
          <Loader2 className="h-3 w-3 animate-spin" /> Checking availability…
        </p>
      );
    }
    if (usernameStatus === 'taken') {
      return (
        <p className="mt-1 flex items-center gap-1 text-[10px] text-red-400">
          <ShieldAlert className="h-3 w-3" /> That username is taken.
        </p>
      );
    }
    if (usernameStatus === 'available') {
      return (
        <p className="mt-1 flex items-center gap-1 text-[10px] text-emerald-400">
          <ShieldCheck className="h-3 w-3" /> Available — everything will move across with you.
        </p>
      );
    }
    return null;
  };

  return (
    <div
      onClick={onClose}
      className="profile-editor-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="profile-editor-card w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-800 bg-[#1f2c34] p-5 shadow-2xl relative text-slate-100 sm:p-6"
      >
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full p-2 text-slate-400 hover:bg-slate-700 hover:text-white transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="profile-editor-hero mb-5 flex items-center gap-3 rounded-2xl p-3.5 pr-11">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/20 bg-emerald-400/10 text-emerald-300 shadow-lg shadow-emerald-950/20">
            <User className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-300/85">Identity studio</p>
            <h3 className="mt-0.5 text-lg font-bold text-white">Edit Profile</h3>
            <p className="truncate text-xs text-slate-400">@{username}</p>
          </div>
        </div>

        {/* PREVIEW */}
        <div className="profile-preview-card mb-6 overflow-hidden rounded-2xl border border-slate-800 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
              Live profile preview
            </span>
            <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">VISIBLE TO CHAT</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="profile-avatar-aura profile-avatar-aura-self h-14 w-14 shrink-0">
              {avatarUrl ? (
                <img src={avatarUrl} alt="Avatar" className="relative z-10 h-full w-full rounded-full object-cover" />
              ) : (
                <div className="relative z-10 flex h-full w-full items-center justify-center rounded-full bg-emerald-600 font-bold text-white">
                  {trimmedUsername.slice(0, 2).toUpperCase() || username.slice(0, 2).toUpperCase()}
                </div>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-white">
                  {trimmedUsername || username}
                </span>
                {usernameChanged && trimmedUsername && (
                  <span className="text-[10px] text-slate-500 line-through">@{username}</span>
                )}
                {(() => {
                  const previewBadge = getBadgePresentation({
                    ...currentProfile,
                    isFounder: secretCode.trim() === '777-founder' || currentProfile.isFounder,
                  });
                  if (!previewBadge) return null;

                  return (
                    <span
                      style={badgeBackgroundStyle(previewBadge.colors)}
                      className="inline-flex items-center gap-1 rounded border border-white/25 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wider text-white shadow-sm"
                    >
                      <span>{previewBadge.emoji}</span>
                      <span>{previewBadge.text}</span>
                    </span>
                  );
                })()}
              </div>
              <p className="text-xs text-slate-400 mt-1 italic">{bio || 'No bio set yet'}</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Profile Picture</label>
            <div className="flex items-center gap-2">
              <label className="profile-upload-card flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-[#2a3942] px-3.5 py-2.5 text-xs text-slate-300 transition-colors hover:border-emerald-400 hover:text-white">
                {uploadingImage ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                ) : (
                  <Upload className="h-4 w-4 text-emerald-400" />
                )}
                <span>{uploadingImage ? 'Uploading image...' : 'Upload from device'}</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  disabled={uploadingImage}
                  className="hidden"
                />
              </label>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={handleRemoveImage}
                  disabled={uploadingImage}
                  className="rounded-xl bg-red-600/10 border border-red-500/30 px-3 py-2.5 text-xs font-semibold text-red-400 hover:bg-red-600 hover:text-white"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Bio</label>
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Write something about yourself..."
              className="w-full rounded-xl border border-slate-700 bg-[#2a3942] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none resize-none"
            />
          </div>

          {/* ============================ ACCOUNT ============================ */}
          <div className="profile-account-panel rounded-2xl border border-slate-800 bg-[#111b21] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <AtSign className="h-3.5 w-3.5 text-emerald-400" /> Account
              </span>
              <button
                type="button"
                onClick={() => setShowPasswords((prev) => !prev)}
                title={showPasswords ? 'Hide passwords' : 'Show passwords'}
                className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:bg-slate-700/60 hover:text-white transition-colors"
              >
                {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showPasswords ? 'Hide' : 'Show'}
              </button>
            </div>

            {/* USERNAME — locked for everyone except the founder */}
            <div>
              <label className="flex items-center justify-between text-xs font-semibold text-slate-300 mb-1">
                <span>Username</span>
                {!canChangeUsername && (
                  <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Lock className="h-3 w-3" /> Locked
                  </span>
                )}
              </label>
              {canChangeUsername ? (
                <>
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    maxLength={20}
                    spellCheck={false}
                    autoComplete="off"
                    className="w-full rounded-xl border border-slate-700 bg-[#2a3942] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  {usernameHint()}
                  {usernameChanged && usernameStatus === 'available' && (
                    <p className="mt-1 text-[10px] text-slate-500">
                      Your chats, groups, reactions and read receipts move with you.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div
                    aria-readonly="true"
                    className="flex items-center gap-2 rounded-xl border border-slate-800 bg-[#182229] px-3.5 py-2.5 text-xs text-slate-400"
                  >
                    <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span className="truncate">{username}</span>
                  </div>
                  <p className="mt-1 text-[10px] text-slate-500">
                    Usernames are permanent. Only the founder can change a username.
                  </p>
                </>
              )}
            </div>

            {/* CURRENT PASSWORD */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Current password
                {!needsCurrentPassword && (
                  <span className="text-slate-500 font-normal">
                    {canChangeUsername ? ' (only needed to change username or password)' : ' (only needed to change your password)'}
                  </span>
                )}
              </label>
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-slate-700 bg-[#2a3942] py-2.5 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {/* NEW PASSWORD */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">New password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Leave blank to keep"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-slate-700 bg-[#2a3942] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Confirm new password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat it"
                  autoComplete="new-password"
                  disabled={!wantsNewPassword}
                  className="w-full rounded-xl border border-slate-700 bg-[#2a3942] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-40"
                />
              </div>
            </div>

            {wantsNewPassword && confirmPassword.length > 0 && newPassword !== confirmPassword && (
              <p className="flex items-center gap-1 text-[10px] text-amber-400">
                <AlertTriangle className="h-3 w-3" /> The new passwords do not match.
              </p>
            )}
          </div>

          {accountError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-[11px] font-medium text-red-400">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{accountError}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={onClose}
              className="profile-cancel-button rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingImage || usernameStatus === 'taken' || usernameStatus === 'invalid'}
              className="profile-save-button rounded-xl bg-[#00a884] px-5 py-2 text-xs font-bold text-white hover:bg-[#008f70] disabled:opacity-50 shadow-lg"
            >
              {saving ? 'Saving...' : usernameChanged || wantsNewPassword ? 'Save Changes' : 'Save Profile'}
            </button>
          </div>

          {/* SECRET FOUNDER UNLOCK FIELD */}
          <div className="flex justify-end pt-4">
            <input
              type="password"
              value={secretCode}
              onChange={(e) => handleSecretCodeChange(e.target.value)}
              placeholder="..."
              className="w-16 rounded-md border border-slate-800/60 bg-[#162026] px-2 py-1 text-center font-mono text-[10px] text-slate-600 focus:border-slate-700 focus:text-slate-300 focus:outline-none"
            />
          </div>
        </form>
      </div>
    </div>
  );
}
