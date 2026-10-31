# Running it on the NAS

> **Two compose files, one image.** `omv/compose.yml` is the current OMV stack and
> the single writer: its clone is mounted read-write, `INVOICER_WRITABLE=1` serves
> the new/edit/status forms, and `invoicer-publish` commits what the dashboard
> writes and pushes it to the bare repo. The read-only asymmetry described below
> belongs to `docker-compose.yml` — the same image on a laptop or a viewer host —
> and to the older Mac-writes workflow, which can still be restored with
> `sync/git-sync.sh`.

The Mac is where invoices are **written**. The NAS is where they are **read**: it
serves the dashboard on the LAN and keeps the backup. That asymmetry is built into
the container rather than left to discipline —

- the data repo is bind-mounted **read-only**,
- the process runs as the image's unprivileged user (`pwuser`, uid 1001),
- nothing inside the container can write to the books, even if it were compromised.

Drafting, rendering to disk and changing a status stay on the Mac — in chat or on
the CLI — where you asked for them.

## What runs where

```
Mac  ~/TUNG/FAKTURY                     NAS  OpenMediaVault, 192.168.1.2
───────────────────────────             ─────────────────────────────────────────────
                                        md0 (RAID1)  /srv/dev-disk-by-uuid-30034aee-…
                                         ├─ git/faktury.git    bare, the origin
                                         ├─ git/invoicer.git   bare, the origin
                                         ├─ faktury/           clone — the books
                                         └─ invoicer/          clone — the app

mac/push-books.sh ──commit + push────►  faktury.git   the bare origin
                                          └─ hooks/post-receive ──► invoicer-sync.service
                                                                     │ fast-forward only
                                                                     ▼
                                                            faktury/ clone ──► invoicer-ui
                                                                               :3000 on the LAN

invoicer-sync.timer     hourly ── the net: the same service, if the hook ever stops
invoicer-backup.timer   1st    ── sdb1, restic
```

Both repositories are hosted on the NAS as **bare repositories**, so the client
data never leaves machines you own. That is the reason: the books carry the IČO
and the IBAN.

`md0` is a RAID1 pair and `sdb1` is a different physical disk, also on purpose. A
backup that shares a disk with the thing it protects is not a backup, it is a
second copy with the same failure mode.

## One-time setup, for when it has to be rebuilt

On the Mac, the remotes (already configured):

```sh
cd ~/TUNG/FAKTURY && git remote add origin root@192.168.1.2:/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/git/faktury.git
cd ~/TUNG/invoicer && git remote add origin root@192.168.1.2:/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/git/invoicer.git
```

On the NAS:

```sh
MD0=/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce
SDB1=/srv/dev-disk-by-uuid-f57a8681-79f8-4a7f-b552-37fb823dec43

apt-get install -y restic
install -d -m 755 "$MD0/git"
git init --bare -b main "$MD0/git/faktury.git"
git init --bare -b main "$MD0/git/invoicer.git"
install -d -m 755 "$SDB1/media/invoicer/restic"

git clone "$MD0/git/faktury.git" "$MD0/faktury"
git clone "$MD0/git/invoicer.git" "$MD0/invoicer"

# The push hook: what makes the dashboard follow a push rather than a clock. A copy
# rather than a symlink into the app clone, so a broken app clone cannot stop the
# Mac from pushing.
install -m 755 "$MD0/invoicer/docker/omv/faktury-post-receive" \
  "$MD0/git/faktury.git/hooks/post-receive"

docker build -f "$MD0/invoicer/docker/Dockerfile" -t invoicer-ui:local "$MD0/invoicer"
```

Then paste `docker/omv/compose.yml` into **Services → Compose → Files** in the OMV
UI, named `invoicer`, and press *Up*. OMV keeps what you paste in its own config
database and writes it to `/compose/invoicer/invoicer.yml`, with a generated
`compose.override.yml` beside it — in this case that file is comments only, so
what runs is exactly what is in this repo.

Every path in that file is absolute on purpose. The plugin runs compose from its
own directory, so a relative build context or volume would resolve against
`/compose/invoicer` and quietly point at nothing.

### The trap in the image

`docker/Dockerfile` sets `NODE_ENV=production` **before** `npm ci`, so nothing in
`devDependencies` is installed — and the container's `CMD` starts TypeScript
through `tsx`, since there is no build step. `tsx` is therefore a *runtime*
dependency, and `src/deps.test.ts` fails if it is ever moved back. Nothing imports
`tsx`, so no test that only exercises the code will notice; the first symptom is
the container exiting with `ERR_MODULE_NOT_FOUND` on start.

## The jobs that keep it alive

| Where | What | When |
| --- | --- | --- |
| Mac | `mac/push-books.sh` (launchd, `WatchPaths`) | when the books change |
| NAS | `faktury.git/hooks/post-receive` | on push — the normal path |
| NAS | `invoicer-sync.timer` | hourly — the net under the hook |
| NAS | `invoicer-backup.timer` | the 1st, jittered |

### Mac: commit and push

Nothing in the app touches git — the write path is a plain file write, because a
store that stages and commits its own output is a store you cannot call from a
test. So the history of the books is made by the agent instead, which commits only
when the tree has actually changed. The result is roughly one commit per drafting
session rather than one per tick, and a log that reads like a list of invoices:
`faktury 2026-0007 2026-0008`.

It runs on a **file watch, not a clock**. An invoice happens a handful of times a
month, so a five-minute timer spent the whole day asking a question whose answer
was nearly always "nothing to do". `WatchPaths` on the repo root costs nothing
while idle and publishes within a second of a write.

Watching the *root* rather than a year folder is what makes it last. It catches
writes into `2026/` as well as files like `profile.yaml`, so a status change — a
rewrite of an existing record, not a new file — delivers just as reliably as a new
invoice, and January's first invoice needs nobody to edit the plist. It does not
react to git's own bookkeeping, so publishing cannot re-trigger itself. All four
of those were measured against launchd rather than assumed.

```sh
mkdir -p ~/Library/LaunchAgents
cp ~/TUNG/invoicer/mac/com.tung.invoicer-push.plist ~/Library/LaunchAgents/
launchctl bootout gui/"$(id -u)"/com.tung.invoicer-push 2>/dev/null
launchctl bootstrap gui/"$(id -u)" ~/Library/LaunchAgents/com.tung.invoicer-push.plist

launchctl print gui/"$(id -u)"/com.tung.invoicer-push | grep -iE 'watch|last exit'
launchctl kickstart -k gui/"$(id -u)"/com.tung.invoicer-push   # run it by hand
tail ~/Library/Logs/invoicer-push.log                          # empty = nothing to send
```

It prints nothing when there is nothing to push. A failed push is retried four
times over about two minutes before giving up — precisely because there is no
longer a tick behind it that would have finished the job later. The commit stays
either way, and the next write to the books triggers another attempt. To remove
the agent: `launchctl bootout gui/"$(id -u)"/com.tung.invoicer-push`.

### NAS: sync on push

The clone moves forward because the bare repo's `post-receive` hook says so, the
moment a push lands — so a written invoice is on the dashboard in about a second,
with nothing polling in between. The hook does no work itself: it starts
`invoicer-sync.service`, the same unit the timer starts, so there is one piece of
sync logic and two things that can start it, and the result lands in the journal
with the rest of the sync history.

```sh
MD0=/srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce

install -m 755 docker/omv/faktury-post-receive "$MD0/git/faktury.git/hooks/post-receive"

cp docker/omv/invoicer-sync.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl restart invoicer-sync.timer

systemctl list-timers 'invoicer-*'           # hourly is the net, not the mechanism
journalctl -u invoicer-sync.service -n 20    # did the last sync work?
```

Prove it rather than trusting the file's presence: push a commit and watch a run
appear in the journal within a second, or simply compare the clone with what was
pushed.

```sh
git -C /srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/faktury log --oneline -1
```

A hook that silently stopped running would leave a dashboard that is stale and not
saying so, so an hourly `git fetch` stays behind it. That is the entire reason the
timer survives: not to sync the books, but to rule out the one failure the books
cannot show.

The sync is strictly fast-forward: it never merges, never rebases and never
discards. If the clone is dirty it **refuses** and says so, because that means
something wrote to the books on the NAS, which should never happen — the whole
point of the read-only mount is that it cannot.

### NAS: backup on the first of the month

```sh
install -d -m 700 /etc/invoicer
cp docker/omv/backup.env.example /etc/invoicer/backup.env
chmod 600 /etc/invoicer/backup.env
openssl rand -base64 32 > /etc/invoicer/restic-password
chmod 600 /etc/invoicer/restic-password

cp docker/omv/invoicer-backup.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now invoicer-backup.timer

systemctl start invoicer-backup.service      # run one now
journalctl -u invoicer-backup.service -n 40
```

**Put the restic password in your password manager.** It is the one secret here
that cannot be recovered from the snapshots — that is what encryption means — so
losing it loses the backups while leaving them intact and unreadable. It is
deliberately generated without being printed.

Retention is sixty monthly snapshots, tagged `invoicer`, so `restic snapshots
--tag invoicer` is the whole history of the books and nothing else that might
share the repository later. Sixty months is five years — how long the documents
have to stay producible — and since restic stores each snapshot as a delta against
the last, the other fifty-nine cost almost nothing at this size. Every PDF is kept
as well, even though it can be regenerated: a backup is not the place to be clever
about what could be recreated.

Monthly is enough because this snapshot is not the only copy. The Mac's repo and
the bare repo on `md0` are both live, so losing a day is not a scenario this has to
cover; losing the array is, and that is what `sdb1` being a different physical disk
buys.

### The restore drill

Run this after any change to the backup, and once in a while otherwise:

```sh
set -a; . /etc/invoicer/backup.env; set +a     # set -a: restic is a child process
restic snapshots --tag invoicer
rm -rf /tmp/restore-drill
restic restore latest --target /tmp/restore-drill
cmp "$(find /tmp/restore-drill -name profile.yaml | head -1)" "$INVOICER_DATA_DIR/profile.yaml" \
  && echo "restore matches"
rm -rf /tmp/restore-drill
```

A repository that has never been restored from is a hypothesis, and the failure
mode is the worst kind: you find out at the moment you need it. So the drill
writes the snapshot back out and compares it byte for byte.

## Updating the app

```sh
sudo /srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/invoicer/docker/omv/update.sh
```

Pulls, rebuilds the image and recreates the stack. It is deliberately **not**
automatic, unlike the data sync: a stale dashboard is only annoying and fixes
itself on the next push, whereas an unattended rebuild means a bad commit can take
the dashboard down while nobody is watching — on the one service that shows the
books.

## When something is wrong

| Symptom | Cause |
| --- | --- |
| Page empty, `/health` says `"invoices":0` | the mount or `INVOICER_DATA` is not the clone |
| Dashboard stale, no commits on the NAS | the Mac agent is not pushing: `tail ~/Library/Logs/invoicer-push.log` |
| Commits on the NAS but the dashboard is behind | the push hook did not run: `ls -l /srv/dev-disk-by-uuid-30034aee-4925-418c-adbf-b7da4a4603ce/git/faktury.git/hooks/post-receive` — it must be executable. The hourly timer catches up regardless |
| `push failed after 4 attempts` in the log | ssh to the NAS is broken — key rotated, remote moved. The commit is local and safe, and the next books change retries |
| Nothing in the log after a draft | the watch fires on paths under the repo root; check `launchctl print gui/"$(id -u)"/com.tung.invoicer-push \| grep -i watch` |
| `git-sync: refusing to sync` | something wrote to the clone on the NAS — inspect it, then commit or discard. It is mounted read-only, so this should be impossible |
| Container exits with `ERR_MODULE_NOT_FOUND: tsx` | a runtime dependency was moved into `devDependencies`; see "The trap in the image" |
| `permission denied` reading the books | the container runs as uid 1001; the clone must be world-readable (`chmod -R a+rX`) |
| PDF route returns 500, log says *could not launch a browser* | the image is not the Playwright base, or `INVOICER_CHROME_PATH` is wrong |
| `unable to open cache` in the backup log | `RESTIC_CACHE_DIR` is unset — systemd gives a service no `HOME` |
| Backup fails, `no space left on device` | `sdb1` is 94% full with media; the restic repo itself is megabytes |

Chromium as root cannot use its sandbox; the engine adds `--no-sandbox` when the
process is root, which it is not here — the image runs as `pwuser`.

## Notes

- **Publish the port on the LAN only.** There is no authentication: the dashboard
  is read-only, but it shows client names and amounts. Put a reverse proxy and TLS
  in front of it if it ever needs to be reachable from outside.
- **Do not commit `*.pdf` or `*.isdoc`.** They are regenerated exactly from the
  record, and the dashboard renders either in memory when a record has none.
  Keeping them out of git keeps the repo small; restic still keeps every PDF that
  was ever rendered.
- **Running it somewhere else** is still just one container: `docker/docker-compose.yml`
  with a `.env` naming your paths (`cp .env.example .env`). That file is the
  portable one; `docker/omv/compose.yml` exists only because the OMV plugin needs
  absolute paths and runs compose from its own directory.
- The unit files live in `docker/omv/` rather than beside the scripts because they
  name this host's paths. The scripts next to them stay host-agnostic and take
  everything from the environment.
