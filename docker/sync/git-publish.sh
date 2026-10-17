#!/bin/sh
# Commit the invoices the dashboard wrote and push them to the bare repo next door.
#
# The writer moved to this host, so the other half of that decision lives here.
# The container writes a record with a plain file write — nothing in the app
# touches git, deliberately, because a store that stages and commits its own output
# is a store you cannot call from a test — and this is what turns those writes into
# history the Mac can fetch and restic can snapshot.
#
# Started by docker/omv/invoicer-publish.timer. That is a clock rather than an
# event, and it is a clock because the event is not available: systemd's
# PathChanged= watches a directory's own entries and is **not** recursive, so a
# watch on the clone root never sees a write into 2026/. That was measured against
# systemd on this host, not assumed — the same test found that a new file in a
# subdirectory, a rewrite of an existing one and a delete all fire nothing.
#
# Publishing late therefore costs nothing worth chasing: the form, the page and the
# PDF are all served from the clone the container just wrote, so an invoice is
# readable and downloadable the instant it is saved. What waits is the commit — and
# a quiet five-minute tick is a cheaper answer than a generated watch per year.
#
# Run it by hand with the same environment the unit supplies:
#
#   INVOICER_DATA_DIR=<the clone> INVOICER_BARE=<the bare repo> docker/sync/git-publish.sh

set -eu

DIR="${INVOICER_DATA_DIR:-/srv/faktury}"
BARE="${INVOICER_BARE:-/srv/git/faktury.git}"
BRANCH="${INVOICER_BRANCH:-main}"

if [ ! -d "$DIR/.git" ]; then
  echo "git-publish: $DIR is not a git clone; clone it first" >&2
  exit 1
fi

# The clone belongs to the account the container runs as (uid 1001) and this runs
# as root. Git refuses to work in a repository it does not own unless it is told
# the path is trusted, and it wants the paths named rather than the check turned
# off wholesale — so both are named here, and `safe.directory` is set per command
# rather than in root's config, where it would silently apply to everything else
# root ever does with git.
#
# The bare repo is named too even though it is still root-owned: it is the other
# path this script hands to git, and naming it means chowning the bare repo later
# (should that ever be wanted) cannot break publishing.
git_pub() {
  git -c safe.directory="$DIR" -c safe.directory="$BARE" "$@"
}

cd "$DIR"

# Nothing happened: say nothing. A job that writes to the journal every five
# minutes is a journal nobody reads, and the silence is what makes a real failure
# stand out.
#
# The exit code is read before the output is. A git that cannot read the
# repository at all — ownership it does not trust, a path that moved — prints
# nothing to stdout, and taking that empty stdout as "nothing to do" turns a
# publisher that has stopped working into a service that reports success five
# times an hour, forever. That is not hypothetical: it is exactly what this script
# did on its first run, against the ownership change it was written for. The
# failure was only visible in the journal, because the unit said it had finished
# successfully.
if ! status=$(git_pub status --porcelain -uall); then
  echo "git-publish: git could not read $DIR — nothing is being published" >&2
  exit 1
fi
if [ -z "$status" ]; then
  exit 0
fi

# -uall because an untracked *directory* would otherwise be reported as one entry
# named after the folder. Fixed-width status field, so the path starts at column 4
# whatever the state of the file.
files=$(printf '%s\n' "$status" | cut -c4-)

# Records are named <year>/<number> - <client>.md, so the numbers fall out of the
# paths and the subject reads like a list of invoices rather than a diff:
# `faktury 2026-0007 2026-0008`.
numbers=$(printf '%s\n' "$files" | grep -oE '[0-9]{4}-[0-9]{4}' | sort -u | tr '\n' ' ')
numbers=${numbers% }

if [ -n "$numbers" ]; then
  subject="faktury $numbers"
else
  subject="$(printf '%s\n' "$files" | wc -l | tr -d ' ') file(s) changed"
fi

git_pub add -A
git_pub -c user.name="${GIT_AUTHOR_NAME:-invoicer}" \
        -c user.email="${GIT_AUTHOR_EMAIL:-invoicer@local}" \
        commit -q -m "$subject"
echo "git-publish: committed: $subject"

# A local path, so there is no ssh here and nothing to retry: this either works or
# the disk is in trouble. If the bare repo has drifted ahead, the push is rejected
# and this exits non-zero — which is the honest outcome, since it means two writers
# exist and a human has to decide.
git_pub push -q "$BARE" "$BRANCH"
echo "git-publish: pushed $(git_pub rev-parse --short HEAD) to $BARE"
