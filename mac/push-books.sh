#!/bin/sh
# Commit and push the books, so the dashboard on the NAS is never quietly stale.
#
# Not on a timer: launchd runs this when the books change (WatchPaths in
# com.tung.invoicer-push.plist). That costs nothing while nothing is happening,
# and publishes within a second of a write — whether that write creates a record,
# rewrites one (a status change, a recorded payment), or edits profile.yaml.
#
# Why this commits rather than only pushing: nothing in the app touches git. The
# write path is a plain file write, deliberately — a store that stages and commits
# its own output is a store you cannot call from a test. So the history of the
# books is made here instead, and because this only commits when the tree has
# actually changed, the log ends up with roughly one commit per drafting session
# rather than one per tick.
#
# Install (once):
#
#   mkdir -p ~/Library/LaunchAgents
#   cp ~/TUNG/invoicer/mac/com.tung.invoicer-push.plist ~/Library/LaunchAgents/
#   launchctl bootout gui/"$(id -u)"/com.tung.invoicer-push 2>/dev/null
#   launchctl bootstrap gui/"$(id -u)" ~/Library/LaunchAgents/com.tung.invoicer-push.plist
#
# Check it:
#
#   launchctl print gui/"$(id -u)"/com.tung.invoicer-push | grep -iE 'watch|last exit'
#   launchctl kickstart -k gui/"$(id -u)"/com.tung.invoicer-push   # run it now
#   tail ~/Library/Logs/invoicer-push.log
#
# Uninstall:
#
#   launchctl bootout gui/"$(id -u)"/com.tung.invoicer-push

set -u

REPO="${INVOICER_BOOKS:-$HOME/TUNG/FAKTURY}"
BRANCH="${INVOICER_BRANCH:-main}"

# Seconds to wait before each push attempt. Configurable mainly so the failure
# path below can be exercised without waiting two minutes for it.
#
# These exist because the trigger is now an event rather than a clock: there is no
# next tick to quietly finish the job. On the first real run the NAS refused every
# client's key for about 58 seconds, and a five-minute timer is what covered that
# at the time. The delays straddle that kind of blip without making a permanent
# failure (a rotated key, a wrong remote) sit here for long.
RETRY_DELAYS="${INVOICER_PUSH_RETRY_DELAYS:-0 15 30 60}"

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

# Nothing to send: stay quiet. A job that writes to a log every time it runs is a
# log nobody reads. If the ref is missing entirely, treat that as something to
# push rather than as nothing to do.
ahead=$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 1)
if [ "$ahead" = "0" ]; then
  exit 0
fi

# Fail fast, and never prompt. Under launchd there is no terminal, so a password
# prompt is not a chance to type something — it is just a slow failure.
# -c sets core.sshCommand on the command line, which outranks anything in the
# repo's own config.
attempt=0
for delay in $RETRY_DELAYS; do
  if [ "$delay" -gt 0 ]; then
    echo "push-books: retrying in ${delay}s" >&2
    sleep "$delay"
  fi

  attempt=$((attempt + 1))
  if git -c core.sshCommand="ssh -o BatchMode=yes -o ConnectTimeout=10" push -q origin "$BRANCH"; then
    echo "push-books: pushed $(git rev-parse --short HEAD) to origin/$BRANCH"
    exit 0
  fi
  echo "push-books: push attempt $attempt failed" >&2
done

echo "push-books: push failed after $attempt attempts. The commit is safe locally." >&2
echo "push-books: nothing retries it until the books change again, so if this repeats, fix it" >&2
echo "push-books: check that ssh to the NAS works without a password prompt." >&2
exit 1
