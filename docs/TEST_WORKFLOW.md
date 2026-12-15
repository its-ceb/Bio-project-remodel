# Save / promote workflow (test33, test34, …)

Each save is a sequentially numbered commit (`testNN`) pushed to the current branch.
That keeps a way to try changes and roll back, while `main` stays stable until you
explicitly promote.

## Save changes

```bash
npm run save            # or: ./scripts/save.sh
npm run save -- "note"  # add a short note in the commit body
```

What it does:

1. Runs `npm run typecheck` (skip with `--skip-checks`).
2. Stages everything (`git add -A`) — includes the rebuilt `dist/` files.
3. Finds the highest existing `test<N>` commit across all history and uses the next number as the commit message.
   History goes up to `test32`, so the next save is `test33`, then `test34`, and so on.
4. Pushes the current branch to `origin`.

## Make it the main file later

```bash
npm run promote         # or: ./scripts/promote.sh
```

- If `origin/main` hasn't moved since this branch was cut, it fast-forwards
  `origin/main` to the branch HEAD (this is the case right now).
- If `origin/main` has diverged, it opens a pull request from the current
  branch into `main` with `gh` (or tells you to open one on GitHub).

## Notes

- Never edit on `main` for experiments; work on a branch and promote when happy.
- To go back to an earlier version at any time:
  `git checkout HEAD~1 -- src/` (or reset the branch to the `testNN` commit you want).
