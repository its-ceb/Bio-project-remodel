#!/usr/bin/env bash
# Save current changes as the next sequential "testNN" commit and push it.
#
# Usage:
#   ./scripts/save.sh                # typecheck, commit as testNN, push
#   ./scripts/save.sh "some note"    # same, with extra text in the commit body
#   ./scripts/save.sh --skip-checks  # skip typecheck
#
# The numbers continue across ALL branches/history (last was test32 -> next is test33).
set -euo pipefail
cd "$(dirname "$0")/.."

SKIP_CHECKS=0
NOTE=""
for arg in "$@"; do
  case "$arg" in
    --skip-checks) SKIP_CHECKS=1 ;;
    *) NOTE="$arg" ;;
  esac
done

if [ -n "$(git status --porcelain)" ] && [ "$SKIP_CHECKS" -eq 0 ] && [ -d node_modules ]; then
  echo "==> Running typecheck..."
  if ! npm run typecheck; then
    echo "Typecheck failed. Fix the errors, or run: ./scripts/save.sh --skip-checks" >&2
    exit 1
  fi
fi

if [ -z "$(git status --porcelain)" ]; then
  echo "Nothing to save (working tree is clean)."
  exit 0
fi

LAST=$(git log --all --pretty=format:%s | grep -E '^test[0-9]+$' | sed 's/^test//' | sort -n | tail -1 || true)
LAST=${LAST:-0}
NEXT=$((LAST + 1))
SUBJECT="test${NEXT}"

git add -A
if [ -n "$NOTE" ]; then
  git commit -m "$SUBJECT" -m "$NOTE"
else
  git commit -m "$SUBJECT"
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" = "HEAD" ]; then
  echo "Refusing to push: not on a branch." >&2
  exit 1
fi

echo "==> Pushing $SUBJECT to origin/$BRANCH"
git push -u origin "$BRANCH"
echo "Saved as $SUBJECT and pushed to origin/$BRANCH"
