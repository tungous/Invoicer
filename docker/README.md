# Running it on the NAS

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

mac/push-books.sh ──commit + push────►  invoicer-sync.timer   every 5 min, fast-forward only
                                                              ▼
                                        invoicer-ui  ───────────────►  :3000 on the LAN
                                        invoicer-backup.timer  03:30 ─► sdb1, restic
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
| NAS | `invoicer-sync.timer` | every 5 min |
| NAS | `invoicer-backup.timer` | 03:30, jittered |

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

### NAS: sync every five minutes

```sh
cp docker/omv/invoicer-sync.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now invoicer-sync.timer

systemctl list-timers 'invoicer-*'           # is the next run scheduled?
journalctl -u invoicer-sync.service -n 20    # did the last one work?
```

The sync is strictly fast-forward: it never merges, never rebases and never
discards. If the clone is dirty it **refuses** and says so, because that means
something wrote to the books on the NAS, which should never happen — the whole
point of the read-only mount is that it cannot.

### NAS: backup at 03:30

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

Retention is 14 daily, 8 weekly and 24 monthly, tagged `invoicer`, so
`restic snapshots --tag invoicer` is the whole history of the books and nothing
else that might share the repository later. Every PDF is kept as well, even though
it can be regenerated: a backup is not the place to be clever about what could be
recreated.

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

Pulls, rebuilds the image and recreates the stack. It is deliberately **not** a
timer, unlike the data sync: data changes constantly and a stale dashboard is only
annoying, whereas code changes on purpose and an unattended rebuild means a bad
commit can take the dashboard down while nobody is watching — on the one service
that shows the books.

## When something is wrong

| Symptom | Cause |
| --- | --- |
| Page empty, `/health` says `"invoices":0` | the mount or `INVOICER_DATA` is not the clone |
| Dashboard stale, no commits on the NAS | the Mac agent is not pushing: `tail ~/Library/Logs/invoicer-push.log` |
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
