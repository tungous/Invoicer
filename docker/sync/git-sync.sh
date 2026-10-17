#!/bin/sh
# Bring the FAKTURY clone on this host level with the bare repo it came from.
#
# NOT the normal path any more. The writer moved to this host: the dashboard in
# the container creates invoices and docker/sync/git-publish.sh publishes them, so
# the clone is the origin of what is in the bare repo rather than a copy of it.
# Nothing schedules this script.
#
# It is kept because it is the way back. Should a record ever be written from the
# Mac again, this is what receives it:
#
#   (on the Mac)  commit and push the books
#   (on this host) sudo systemctl start invoicer-sync.service
#
# Strictly fast-forward: it never merges, never rebases and never throws work away.
# If the tree is dirty it **refuses** and says so. Since the container writes here,
# a dirty tree is now ordinary for the few minutes between a write and the publish
# job committing it — so the honest reading is "wait, or look if it stays dirty",
# not "something is wrong".
#
#   INVOICER_DATA_DIR=<the clone> docker/sync/git-sync.sh

set -eu

DIR="${INVOICER_DATA_DIR:-/srv/faktury}"
BRANCH="${INVOICER_BRANCH:-main}"

if [ ! -d "$DIR/.git" ]; then
  echo "git-sync: $DIR is not a git clone; clone it first" >&2
  exit 1
fi

# The clone belongs to the account the container runs as (uid 1001) and this runs
# as root, so git has to be told the path is trusted. Named per command rather
# than set in root's config, where it would quietly apply to everything else root
# ever does with git.
git_sync() {
  git -c safe.directory="$DIR" "$@"
}

cd "$DIR"

# The exit code is read before the output is: a git that cannot read the
# repository prints nothing to stdout, and reading that as "clean" would walk on
# to the fetch and report the wrong problem.
if ! status=$(git_sync status --porcelain); then
  echo "git-sync: git could not read $DIR" >&2
  exit 1
fi

if [ -n "$status" ]; then
  echo "git-sync: refusing to sync, $DIR has local changes:" >&2
  printf '%s\n' "$status" >&2
  exit 1
fi

before=$(git_sync rev-parse --short HEAD)

git_sync fetch --quiet --prune origin "$BRANCH"
git_sync merge --quiet --ff-only "origin/$BRANCH"

after=$(git_sync rev-parse --short HEAD)

if [ "$before" = "$after" ]; then
  echo "git-sync: up to date at $after"
else
  echo "git-sync: $before -> $after"
  git_sync log --oneline "$before..$after"
fi
