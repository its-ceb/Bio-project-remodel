# bio-project-work

find the hidden thing

## Saving changes

- `npm run save` — typecheck, commit as the next `testNN` (e.g. `test33`) and push the current branch.
- `npm run promote` — fast-forward `main` to the current branch (or open a PR if `main` has moved).

See [docs/TEST_WORKFLOW.md](docs/TEST_WORKFLOW.md) for details.

## 17th-of-the-month heart theme

SecretChat switches to a pink / black / creme theme on the **17th of every month only**, with heart ornaments hanging from the top edge (gently swaying) and hearts falling down the right side of the window. It is a separate layer:

- `src/lib/heartDay.ts` — `isHeartThemeDay()` (17th check, local time) and the accent palette.
- `src/heart-theme.css` — the theme itself, scoped under `.chat-heart-day`; inert on every other day.
- `src/components/HeartDayOverlay.tsx` — the hanging heart ornaments and falling hearts (decorative; still and static under reduced-motion).
- `src/components/MusicPlayer.tsx` + `src/lib/music.ts` — sidebar YouTube music search/player shown above Channels on the day (searches via the Cloudflare Worker `music` action, with public Invidious/Piped mirrors as a keyless fallback; plays audio through YouTube's IFrame Player API).

Preview it any day by adding `?heartday=1` to the site URL (`?heartday=0` forces it off).

## Message deletion (soft delete + founder reviewer)

- Deleting a message (your own, or any message as the founder) no longer removes it from Firebase. The record stays under `messages/{id}` with `deleted: true` and a `deletedAt` timestamp, and every normal chat view skips records where `deleted === true` (message list, unread counts, DM list, read receipts, popups). New messages are written with `deleted: false`.
- Deleting several messages at once works like WhatsApp: open the **3-dot menu** on any message → **Select**, tick messages (or **Select all**), then **Delete selected**. Selected messages get the same soft delete (`deleted: true` + `deletedAt`) in one atomic update. Same permission as single delete (your own messages, or any message as the founder). `Esc` or the X cancels selection.
- Founder-only: typing `808` into the secret box at the bottom of **Edit Profile** replaces the chat with the **Deleted messages** page (`src/components/DeletedMessagesReviewer.tsx`) — a separate full-screen page with a **Back** button top-left and a scrollable list of framed cards showing, top to bottom: sender with avatar, `to @recipient`, the message text, and the date & time. Only `deleted: true` messages are listed. Each card has a checkbox and its own **Delete** button; the toolbar's **Select all** / **Delete selected** permanently removes every ticked record in one atomic update (pins pointing at any of them are cleared too). Each card also has a **Restore** button that sets `deleted: false` (removing `deletedAt`) so the message comes back in the normal chat, and the toolbar has **Restore selected** to bring back every ticked message at once.
