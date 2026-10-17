#!/bin/sh
# Rebuild the dashboard from the current app commit and restart the stack.
#
#   sudo /srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/invoicer/docker/omv/update.sh
#
# Deliberately not automatic. The *data* follows a push on its own because a stale
# dashboard is only annoying, and fixes itself the next time an invoice is written.
# The *code* is something you change on purpose, and an unattended rebuild means a
# bad commit can take the dashboard down while nobody is watching — on a service
# that is the only place the books are readable. So this stays a thing you run.
#
# The compose file is OMV's: the plugin keeps stacks in /compose/<name>/, writes
# <name>.yml from what you paste into its UI, and adds a compose.override.yml of
# its own. Both are named explicitly because an explicit -f turns off compose's
# automatic override lookup.

set -eu

APP=/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/invoicer
STACK=/compose/invoicer

echo "== app =="
git -C "$APP" log --oneline -1
git -C "$APP" pull --ff-only

echo
echo "== rebuild =="
docker build -f "$APP/docker/Dockerfile" -t invoicer-ui:local "$APP"

echo
echo "== restart =="
docker compose -f "$STACK/invoicer.yml" -f "$STACK/compose.override.yml" up -d

echo
echo "== settle, then check =="
sleep 5
docker ps --filter name=invoicer-ui --format '{{.Names}}  {{.Status}}'
curl -s --max-time 5 http://127.0.0.1:3000/health || echo "(not answering yet — give it a moment)"
