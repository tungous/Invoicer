#!/bin/sh
# Keep this Mac's copy of the books level with the NAS, which is now the writer.
#
# Invoices are created in the dashboard on the NAS, so this machine is a replica,
# and a replica pulls. Polling is what that means here — the NAS has no way to
# reach into this laptop — so unlike the agent this replaces, it runs on an
# interval rather than on a file watch, and it is silent unless something actually
# arrives.
#
# Strictly fast-forward, and it refuses rather than discards. If this clone has
# local commits or uncommitted edits, something was written here that the NAS does
# not know about, and a human should look before anything is lost. That is not a
# hypothetical: hand-editing a record on this machine is the easy way to create
# two versions of the same invoice.
#
# Install (once):
#
#   mkdir -p ~/Library/LaunchAgents
#   cp ~/TUNG/invoicer/mac/com.tung.invoicer-pull.plist ~/Library/LaunchAgents/
#   launchctl bootout gui/"$(id -u)"/com.tung.invoicer-pull 2>/dev/null
#   launchctl bootstrap gui/"$(id -u)" ~/Library/LaunchAgents/com.tung.invoicer-pull.plist
#
# Check it:
#
#   launchctl print gui/"$(id -u)"/com.tung.invoicer-pull | grep -iE 'interval|last exit'
#   launchctl kickstart -k gui/"$(id -u)"/com.tung.invoicer-pull   # run it now
#   tail ~/Library/Logs/invoicer-pull.log
#
# Uninstall:
#
#   launchctl bootout gui/"$(id -u)"/com.tung.invoicer-pull

set -u

REPO="${INVOICER_BOOKS:-$HOME/TUNG/FAKTURY}"
BRANCH="${INVOICER_BRANCH:-main}"

if [ ! -d "$REPO/.git" ]; then
  echo "pull-books: no git clone at $REPO" >&2
  exit 1
fi

cd "$REPO" || exit 1

# The exit code is read before the output is: a git that cannot read the repo at
# all prints nothing to stdout, and taking that as "clean" would walk on to the
# fetch and report the wrong problem.
if ! status=$(git status --porcelain -uall); then
  echo "pull-books: git could not read $REPO" >&2
  exit 1
fi

if [ -n "$status" ]; then
  echo "pull-books: refusing to pull, $REPO has local changes:" >&2
  printf '%s\n' "$status" >&2
  echo "pull-books: the NAS writes the books now; commit and publish anything real" >&2
  echo "pull-books: before this can fast-forward again." >&2
  exit 1
fi

before=$(git rev-parse --short HEAD)

# Fail fast and never prompt: under launchd there is no terminal, so a password
# prompt is not a chance to type something, it is just a slow failure. No retry
# loop behind this — the next tick is an hour away and costs nothing, which is the
# opposite of the pusher this replaces, whose trigger was an event and therefore
# had no next tick at all.
if ! git -c core.sshCommand="ssh -o BatchMode=yes -o ConnectTimeout=10" \
     fetch --quiet --prune origin "$BRANCH"; then
  echo "pull-books: fetch failed — check that ssh to the NAS works without a password" >&2
  exit 1
fi

after=$(git rev-parse --short "origin/$BRANCH")

# Nothing new: say nothing. A log that grows while nothing happens is a log nobody
# reads, and a quiet one is what makes an arrival worth noticing.
if [ "$before" = "$after" ]; then
  exit 0
fi

if ! git merge --quiet --ff-only "origin/$BRANCH"; then
  echo "pull-books: $BRANCH has diverged from origin/$BRANCH; not merging" >&2
  git log --oneline --left-right "$before...origin/$BRANCH" >&2
  exit 1
fi

echo "pull-books: $before -> $after"
git log --oneline "$before..$after"
