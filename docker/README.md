# Running it on the home server

The Mac is where invoices are written. The server is where they are **read**: it
serves the dashboard on the LAN and keeps a current mirror of the data repo. The
two roles are deliberately asymmetric, and the container is built to make that
structural rather than a matter of discipline:

- the data repo is mounted **read-only**,
- the process runs as an unprivileged user,
- nothing in the container can write to the books, even if it were compromised.

Drafting, rendering to disk and changing a status stay on the Mac — in chat or on
the CLI — where you asked for them.

## What runs where

```
Mac                                    Server (Proxmox)
─────────────────────────────────      ────────────────────────────────
git commit + push  ──────────────────► git pull          (systemd timer, 5 min)
  ~/TUNG/FAKTURY                         /srv/faktury      (a git clone)
                                       docker compose up
                                         invoicer-ui  ───► :3000 on the LAN
                                       restic backup     (systemd timer, nightly)
```

## Before you start

On the server — a Debian VM, or an LXC container (Docker in an LXC needs
*Features → nesting* enabled in the Proxmox UI):

```sh
sudo apt update && sudo apt install -y git docker.io docker-compose-v2 restic
sudo usermod -aG docker "$USER"      # then log out and back in
```

The data repo needs a **private** remote. It carries the IČO and the IBAN, so it
must never be public, even though the app repo can be. `~/TUNG/FAKTURY` is already
a git repo on `main` (`.gitignore`d, with `profile.yaml` committed) and has no
remote yet.

**Recommended: a bare repo on this host.** The server is on the whole time and the
two machines are on the same network, so there is nothing a third party adds here
— and the client data then never leaves your own machines. On the server:

```sh
sudo mkdir -p /srv/git && sudo chown "$USER":"$USER" /srv/git
git init --bare -b main /srv/git/faktury.git
git init --bare -b main /srv/git/invoicer.git
```

Then, on the Mac (once per repo), add it and push:

```sh
cd ~/TUNG/FAKTURY && git remote add origin tungovo:/srv/git/faktury.git && git push -u origin main
cd ~/TUNG/invoicer && git remote add origin tungovo:/srv/git/invoicer.git && git push -u origin main
```

The remote is the local filesystem path on the server, so the timer pulls over
plain git with no keys, no network and no account. (A private GitHub or GitLab repo
works identically if you would rather have an off-site copy as well — add it as a
second remote and push to both. That is the only case in this guide where the data
leaves the house.)

## 1. Clone the app and the data repo

```sh
sudo mkdir -p /srv && cd /srv
git clone /srv/git/invoicer.git invoicer
git clone /srv/git/faktury.git faktury
sudo chown -R "$USER":"$USER" /srv/invoicer /srv/faktury
```

`/srv/faktury` must contain `profile.yaml` and one folder per year. It is the same
repo as `~/TUNG/FAKTURY` on the Mac.

## 2. Keep it current

The sync timer fast-forwards the clone every five minutes. It never merges and
never discards: if the tree is dirty it refuses and says so, because that means
something wrote on the server that should not have.

```sh
sudo cp /srv/invoicer/docker/sync/invoicer-sync.{service,timer} /etc/systemd/system/
# If the clone or the user is not /srv/invoicer / invoicer, edit the two
# Environment= lines and User= in invoicer-sync.service first.
sudo systemctl daemon-reload
sudo systemctl enable --now invoicer-sync.timer

systemctl list-timers invoicer-sync.timer    # is the next run scheduled?
journalctl -u invoicer-sync.service -n 20    # did the last one work?
```

To push from the Mac:

```sh
cd ~/TUNG/FAKTURY
git add -A && git commit -m "2026-0007 Acme" && git push
```

## 3. Serve the dashboard

```sh
cd /srv/invoicer/docker
cp .env.example .env
$EDITOR .env                       # INVOICER_DATA_DIR=/srv/faktury
docker compose up -d --build
docker compose ps                  # wait for "healthy"
```

Then open `http://<server>:3000`. Check the JSON first if the page is empty:

```sh
curl -s http://<server>:3000/health
# {"ok":true,"root":"/data","profile":"/data/profile.yaml","invoices":N}
```

The health line reports the container's view (`/data`); the real path is whatever
you set in `.env`. If `invoices` is 0 and you expected otherwise, the mount or
`INVOICER_DATA_DIR` is wrong.

## 4. Back it up

The app can be rebuilt from git. The invoices cannot: an invoice number, once
written, is part of the books. Every PDF is backed up too, even though it can be
regenerated — a backup is not the place to be clever about what can be recreated.

```sh
sudo install -d -m 700 /etc/invoicer
sudo cp /srv/invoicer/docker/backup/backup.env.example /etc/invoicer/backup.env
sudo chmod 600 /etc/invoicer/backup.env      # then edit RESTIC_REPOSITORY
sudo sh -c 'openssl rand -base64 32 > /etc/invoicer/restic-password'
sudo chmod 600 /etc/invoicer/restic-password

sudo cp /srv/invoicer/docker/backup/invoicer-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now invoicer-backup.timer

sudo systemctl start invoicer-backup.service # run one now
journalctl -u invoicer-backup.service -n 40
```

**Keep the restic password somewhere other than this host.** It is the one thing
that cannot be recovered from the snapshots.

Prove the backup restores before you need it:

```sh
restic snapshots --tag invoicer
restic restore latest --target /tmp/restore
diff -r /srv/faktury /tmp/restore/srv/faktury
```

## Updating

```sh
cd /srv/invoicer && git pull
cd docker && docker compose up -d --build
```

The image installs dependencies and copies the source; there is no build step and
no state inside the container, so a rebuild is the whole update.

## When something is wrong

| Symptom | Cause |
| --- | --- |
| Page is empty, `/health` says `invoices: 0` | `INVOICER_DATA_DIR` is not the clone, or the mount is missing |
| `permission denied` reading the repo | the container runs as an unprivileged user; the clone must be world-readable (`chmod -R a+rX /srv/faktury`) |
| PDF route returns 500, log says *could not launch a browser* | the image is not the Playwright base, or `INVOICER_CHROME_PATH` points somewhere that does not exist |
| Old data on the page | `journalctl -u invoicer-sync.service`; the sync refuses on a dirty tree |
| `git-sync: refusing to sync` | something wrote to `/srv/faktury` — inspect it, commit or discard, then let the timer run |

Chromium as root cannot use its sandbox; the engine adds `--no-sandbox`
automatically when the process is root (it is not, here — the image runs as
`pwuser`). Extra flags, if a host needs them, go in `INVOICER_CHROME_ARGS`.

## Notes

- **Publish the port on the LAN only.** There is no authentication: the dashboard
  is read-only, but it shows client names and amounts. Put it behind a reverse
  proxy and TLS if it is reachable from outside.
- **Do not commit `*.pdf`** from the Mac. They are regenerated exactly by the
  engine, and the dashboard renders one in memory when a record has none. Keeping
  them out of git keeps the repo small; the nightly restic job still keeps every
  PDF that was ever rendered on the Mac.
- An LXC rather than a VM is fine and lighter, as long as nesting is enabled.
