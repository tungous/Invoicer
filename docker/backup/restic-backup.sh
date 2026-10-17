#!/bin/sh
# Back up the FAKTURY data repo with restic.
#
# The repo is small and it is the only irreplaceable thing here: the app can be
# rebuilt from git, but an invoice number, once written, is part of the books. So
# every PDF is kept too, even though it can be regenerated — the point of a backup
# is not to be clever about what can be recreated.
#
# Credentials come from the environment (see backup.env.example):
#
#   RESTIC_REPOSITORY   where the snapshots go (local, sftp, s3, b2, ...)
#   RESTIC_PASSWORD_FILE
#
# Drive it with docker/backup/invoicer-backup.timer, or run it by hand:
#
#   sudo -E INVOICER_DATA_DIR=/srv/faktury /srv/invoicer/docker/backup/restic-backup.sh

set -eu

DIR="${INVOICER_DATA_DIR:-/srv/faktury}"
TAG="${INVOICER_BACKUP_TAG:-invoicer}"

: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY (see docker/backup/backup.env.example)}"
export RESTIC_PASSWORD_FILE="${RESTIC_PASSWORD_FILE:-/etc/invoicer/restic-password}"

if [ ! -f "$RESTIC_PASSWORD_FILE" ]; then
  echo "restic-backup: no password file at $RESTIC_PASSWORD_FILE" >&2
  exit 1
fi

# Initialise the repository the first time, so a fresh host needs only the .env
if ! restic snapshots --last >/dev/null 2>&1; then
  echo "restic-backup: initialising $RESTIC_REPOSITORY"
  restic init
fi

# Re-read before a snapshot: a backup of a half-pulled tree is worse than none
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --quiet --prune origin || echo "restic-backup: warning: fetch failed" >&2
fi

echo "restic-backup: backing up $DIR"
restic backup --tag "$TAG" "$DIR"

# Fourteen dailies, eight weeklies, twenty-four monthlies: a rolling year and a
# bit, which for a one-person business is more than enough to catch a mistake.
echo "restic-backup: applying the retention policy"
restic forget \
  --tag "$TAG" \
  --keep-daily 14 \
  --keep-weekly 8 \
  --keep-monthly 24 \
  --prune

echo "restic-backup: done"
restic snapshots --last --tag "$TAG"
