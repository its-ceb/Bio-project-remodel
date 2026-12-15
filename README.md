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
