#!/bin/sh
# Commit and push the books, so the dashboard on the NAS is never quietly stale.
#
# The Mac is where invoices are written; this carries them across the gap. It
# runs every five minutes and prints nothing when there is nothing to send, so
# its log stays empty until it has something to say.
#
# Why this commits rather than only pushing: nothing in the app touches git. The
# write path is a plain file write, deliberately — a store that stages and
# commits its own output is a store you cannot call from a test. So the history
# of the books is made here instead, and because this only commits when the tree
# has actually changed, the log ends up with roughly one commit per drafting
# session rather than one per five-minute tick.
#
# Install (once):
#
#   mkdir -p ~/Library/LaunchAgents
#   cp ~/TUNG/invoicer/mac/com.tung.invoicer-push.plist ~/Library/LaunchAgents/
#   launchctl bootstrap gui/"$(id -u)" ~/Library/LaunchAgents/com.tung.invoicer-push.plist
#
# Check it:
#
#   launchctl start com.tung.invoicer-push     # run it now instead of waiting
#   launchctl list | grep invoicer-push        # last exit status and pid
#   tail ~/Library/Logs/invoicer-push.log
#
# Uninstall:
#
#   launchctl bootout gui/"$(id -u)"/com.tung.invoicer-push

set -u

REPO="${INVOICER_BOOKS:-$HOME/TUNG/FAKTURY}"
BRANCH="${INVOICER_BRANCH:-main}"

if [ ! -d "$REPO/.git" ]; then
  echo "push-books: no git clone at $REPO" >&2
  exit 1
fi

cd "$REPO" || exit 1

if [ -n "$(git status --porcelain -uall)" ]; then
  # -uall because an untracked *directory* would otherwise be reported as one
  # entry named after the folder. Fixed-width status field, so the path starts at
  # column 4 whatever the state of the file.
  files=$(git status --porcelain -uall | cut -c4-)

  # Records are named <year>/<number> - <client>.md, so the numbers fall out of
  # the paths and the subject reads like a list of invoices rather than a diff.
  numbers=$(printf '%s\n' "$files" | grep -oE '[0-9]{4}-[0-9]{4}' | sort -u | tr '\n' ' ')
  numbers=${numbers% }

  if [ -n "$numbers" ]; then
    subject="faktury $numbers"
  else
    subject="$(printf '%s\n' "$files" | wc -l | tr -d ' ') file(s) changed"
  fi

  git add -A
  git -c user.name="${GIT_AUTHOR_NAME:-invoicer}" \
      -c user.email="${GIT_AUTHOR_EMAIL:-invoicer@local}" \
      commit -q -m "$subject"
  echo "push-books: committed: $subject"
fi

# Quiet when there is nothing to send: a launchd job that writes to a log every
# five minutes is a log nobody reads. If the ref is missing entirely, treat that
# as something to push rather than as nothing to do.
ahead=$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 1)
if [ "$ahead" = "0" ]; then
  exit 0
fi

# Fail fast, and never prompt. Under launchd there is no terminal, so a password
# prompt is not a chance to type something — it is just a slow failure, and the
# retry on the next tick is what actually recovers. `-c` on the command line has
# the highest precedence, so a core.sshCommand in the repo cannot silently
# override this.
#
# This is not hypothetical: on the first real run the NAS refused every client's
# key for about a minute, the push fell through to a password prompt it could
# never answer, and the commit waited for the next tick. That recovery was
# correct, and it should stay the shape of the failure.
if git -c core.sshCommand="ssh -o BatchMode=yes -o ConnectTimeout=10" push -q origin "$BRANCH"; then
  echo "push-books: pushed $(git rev-parse --short HEAD) to origin/$BRANCH"
else
  echo "push-books: push failed. The commit is safe locally and the next tick retries." >&2
  echo "push-books: if this repeats, check that ssh to the NAS works without a password prompt." >&2
  exit 1
fi
