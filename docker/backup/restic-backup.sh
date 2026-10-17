#!/bin/sh
# Back up the FAKTURY data repo with restic.
#
# The repo is small and it is the only irreplaceable thing here: the app can be
# rebuilt from git, but an invoice number, once written, is part of the books. So
# every PDF is kept too, even though it can be regenerated — the point of a backup
# is not to be clever about what can be recreated.
#
# Credentials come from the environment (see docker/omv/backup.env.example):
#
#   RESTIC_REPOSITORY   where the snapshots go (local, sftp, s3, b2, ...)
#   RESTIC_PASSWORD_FILE
#
# Drive it with docker/omv/invoicer-backup.timer — that unit holds this host's
# exact paths and environment — or run it by hand with the same environment:
#
#   sudo -E INVOICER_DATA_DIR=<the clone> RESTIC_REPOSITORY=<repo> \
#     docker/backup/restic-backup.sh

set -eu

DIR="${INVOICER_DATA_DIR:-/srv/faktury}"
TAG="${INVOICER_BACKUP_TAG:-invoicer}"

: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY (see docker/omv/backup.env.example)}"
export RESTIC_PASSWORD_FILE="${RESTIC_PASSWORD_FILE:-/etc/invoicer/restic-password}"

if [ ! -f "$RESTIC_PASSWORD_FILE" ]; then
  echo "restic-backup: no password file at $RESTIC_PASSWORD_FILE" >&2
  exit 1
fi

# Initialise the repository the first time, so a fresh host needs only the .env.
# --latest 1 rather than the old --last: restic deprecated --last and prints a
# warning about it, and a warning on every run is how a real one gets ignored.
if ! restic snapshots --latest 1 >/dev/null 2>&1; then
  echo "restic-backup: initialising $RESTIC_REPOSITORY"
  restic init
fi

# Re-read before a snapshot: a backup of a half-pulled tree is worse than none
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --quiet --prune origin || echo "restic-backup: warning: fetch failed" >&2
fi

echo "restic-backup: backing up $DIR"
restic backup --tag "$TAG" "$DIR"

# Sixty monthlies: five years, which is how long the documents have to stay
# producible. The cadence is monthly (see docker/omv/invoicer-backup.timer), so
# daily and weekly counts would only describe snapshots that never happen — not a
# tighter net, just a longer list of things that do not exist. Five years costs
# almost nothing at this size either way: restic stores each snapshot as a delta
# against the last.
echo "restic-backup: applying the retention policy"
restic forget \
  --tag "$TAG" \
  --keep-monthly 60 \
  --prune

echo "restic-backup: done"
restic snapshots --latest 1 --tag "$TAG"
