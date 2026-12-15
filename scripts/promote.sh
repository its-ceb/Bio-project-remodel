#!/usr/bin/env bash
# Make the current branch the new main.
#
# Usage:
#   ./scripts/promote.sh
#
# It fast-forwards origin/main to this branch's HEAD. If main has moved on
# since this branch was cut, it opens a PR from this branch to main instead
# (requires the GitHub CLI, `gh`).
set -euo pipefail
cd "$(dirname "$0")/.."

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" = "HEAD" ] || [ "$BRANCH" = "main" ]; then
  echo "Switch to the branch you want to promote first (not main)." >&2
  exit 1
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree is dirty. Save first with: ./scripts/save.sh" >&2
  exit 1
fi

git fetch origin
git push -u origin "$BRANCH"

if git push origin "HEAD:main"; then
  echo "Promoted: origin/main now points at $BRANCH ($(git rev-parse --short HEAD))."
  exit 0
fi

echo "origin/main has diverged from $BRANCH. Opening a PR instead..."
if command -v gh >/dev/null 2>&1; then
  gh pr create --base main --head "$BRANCH" --title "$(git log -1 --pretty=%s)" --fill || true
  echo "PR opened. Merge it on GitHub (or run: gh pr merge --merge)."
else
  echo "Open a pull request from $BRANCH into main on GitHub, then merge it."
fi
