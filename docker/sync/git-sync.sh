#!/bin/sh
# Keep the FAKTURY clone on this host level with its git remote.
#
# The Mac is where invoices are written; this host only reads them. So the sync is
# strictly fast-forward: it never merges, never rebases and never throws work away.
# If the tree is dirty, something wrote here that should not have, and refusing is
# the honest response — a backup and a human should look before anything is lost.
#
# Started by the NAS bare repo's post-receive hook
# (docker/omv/faktury-post-receive) the moment the Mac pushes, with
# docker/omv/invoicer-sync.timer as the hourly net underneath in case that hook
# ever stops running — those units hold this host's exact paths. Or run it by hand
# with the same environment:
#
#   INVOICER_DATA_DIR=<the clone> docker/sync/git-sync.sh

set -eu

DIR="${INVOICER_DATA_DIR:-/srv/faktury}"
BRANCH="${INVOICER_BRANCH:-main}"

if [ ! -d "$DIR/.git" ]; then
  echo "git-sync: $DIR is not a git clone; clone it first" >&2
  exit 1
fi

cd "$DIR"

if [ -n "$(git status --porcelain)" ]; then
  echo "git-sync: refusing to sync, $DIR has local changes:" >&2
  git status --short >&2
  exit 1
fi

before=$(git rev-parse --short HEAD)

git fetch --quiet --prune origin "$BRANCH"
git merge --quiet --ff-only "origin/$BRANCH"

after=$(git rev-parse --short HEAD)

if [ "$before" = "$after" ]; then
  echo "git-sync: up to date at $after"
else
  echo "git-sync: $before -> $after"
  git log --oneline "$before..$after"
fi
