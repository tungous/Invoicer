# Invoicer

An invoice service and web dashboard for a Czech OSVČ (non-VAT payer): **clean web UI & CLI in, print-ready A4 PDF & ISDOC e-invoice out**.

![Invoicer Overview](docs/screenshots/overview.png)

## Screenshots

| Invoices | Invoice Detail & SPAYD QR |
| --- | --- |
| ![Invoices](docs/screenshots/invoices.png) | ![Invoice Detail](docs/screenshots/detail.png) |

## Key Features

- **Web Dashboard**: Dark `#171717` UI with overall & per-year balances, rolling 12-month sparklines, month-over-month delta, interactive 12-month line chart, filterable/searchable invoice table, derived client directory (*Nová* / *Zopakovat*), invoice detail with live status updates, and an in-app **Nastavení** page for editing supplier/bank info and templates.
- **macOS Desktop App**: Lightweight native macOS app (`Invoicer.app` in `/Applications`) that runs the local server (~35 MB total, no WebKit overhead), opens the dashboard in your default browser, and stores all data locally under `~/Library/Application Support/Invoicer`.
- **Customizable PDF Templates**: Built-in **Leo Template** (Swiss A4 layout with custom font & footer logo upload and zero-margin SPAYD QR), classic ASCII dotted-line sheet, **Modern** vector template, **Illustrator / Figma** A4 background overlay (`.pdf`, `.svg`, `.png`), or **Custom HTML** (`{{placeholders}}`).
- **Multi-user Authentication**: Username + password login (`INVOICER_USER` / `INVOICER_PASSWORD`, or `INVOICER_USERS` for isolated per-user data directories), HMAC-signed `HttpOnly` session cookies, per-IP rate limiting, and logout confirmation dialog.
- **Print-ready A4 PDF & Terminal Sheet**: Monospace ASCII-framed sheet rendered identically in the terminal, web preview, and Chromium-printed A4 PDF.
- **Czech Standards**: ISDOC 6.0.2 XML export (validated against the vendored official XSD) and SPAYD QR payment codes.
- **CLI**: Full CLI (`sheet`, `new`, `pdf`, `isdoc`, `list`, `status`, `ui`, `build:mac`).

## macOS Desktop App

`Invoicer.app` runs completely locally on macOS — no NAS, server, or cloud account required.

### Building a shareable `.zip` (with Node.js bundled)

```sh
npm install
# Download a standalone Node.js binary from nodejs.org (Homebrew node is dynamically linked)
NODE_BINARY=/path/to/standalone/node npm run build:mac
```

This creates:
- `dist/mac/Invoicer.app`
- `dist/mac/Invoicer-macOS.zip` (ready to share via AirDrop, cloud drive, or a GitHub Release)

> Bundling `NODE_BINARY` embeds the Node runtime inside `Invoicer.app/Contents/Resources/runtime/node` so the recipient does not need Node.js installed. For PDF export, any Chromium-based browser (Google Chrome, Brave, Arc, Edge, or Chromium) must be installed in `/Applications`.

### Installing on another Mac

1. Unzip `Invoicer-macOS.zip` and drag **`Invoicer.app`** into `/Applications`.
2. Because the app is ad-hoc signed (no Apple Developer notarization), macOS Gatekeeper may warn on first launch. Either **Right-click → Open** (twice if prompted), or run:
   ```sh
   xattr -cr /Applications/Invoicer.app
   ```
3. On first launch, create a local username and password on the `/setup` screen.
4. Open **Nastavení** in the sidebar to enter your supplier details (name, IČO, address, bank account/IBAN) and choose your PDF template (e.g. **Leo Template** with optional custom font and logo).

### Where local macOS data is stored

All data stays strictly on the user's Mac in `~/Library/Application Support/Invoicer/`:

```
~/Library/Application Support/Invoicer/
├── users.json                      # local account(s) with salted scrypt password hashes
└── users/<username>/
    ├── profile.yaml                # supplier info, bank details, template settings
    ├── templates/                  # uploaded custom fonts, logos, or templates
    └── 2026/
        └── 2026-0001 - Client.md   # invoice records
```

To back up or move to a new Mac, copy the `~/Library/Application Support/Invoicer` folder.

## Quick start (CLI & Web Server)

```sh
npm install
cp profile.example.yaml ~/invoicer-data/profile.yaml   # then fill it in
npm test
npm run ui -- --port 3000 --data ~/invoicer-data --writable
```

## The lifecycle

An invoice moves `draft` → `sent` → `paid`; `overdue` is set when the due date
has passed unpaid, and `void` when it is cancelled. `record_payment` writes the
settlement into the record and is idempotent, so re-recording the same payment
keeps the first one rather than blanking it. Moving an invoice **away** from
`paid` clears the recorded payment, so a record can never claim to be both
settled and open.

The sheet itself never changes when the status does — a piece of paper does not
become different when the money arrives. Only the record, the dashboard and the
`Zaplaceno` row on the detail page move.

## Command line

```sh
npm run sheet  -- --items 12         # preview a long sheet, --page N to paginate
npm run new    -- draft.yaml         # write a record from a yaml draft (--dry to check)
npm run pdf    -- 2026/2026-0001\ -\ Acme\ s.r.o..md
npm run isdoc  -- 2026-0001          # the Czech e-invoice, beside the record
npm run isdoc  -- 2026-0001 --stdout # the XML, for piping
npm run list                         # the overview, in the terminal
npm run list   -- --year 2026 --status paid --json
npm run status -- 2026-0001 sent
npm run status -- 2026-0001 paid --paid-on 2026-07-10 --method "bank transfer"
npm run ui     -- --port 3000        # the dashboard, read-only
npm run ui     -- --port 3000 --writable   # …with new/edit/status/delete
npm run typecheck
```

Every command takes `--data DIR` (or `$INVOICER_DATA`) and `--profile PATH`, so any of them can be aimed at a throwaway directory.

## ISDOC

```sh
npm run isdoc -- 2026-0001            # writes 2026/2026-0001 - Acme s.r.o..isdoc
npm run isdoc -- 2026-0001 --stdout   # the XML, for piping
```

ISDOC 6.0.2 is the Czech national e-invoicing format: the file an accountant or an
accounting system reads. It is built from the same record as the PDF, so the
printed copy and the data copy cannot disagree about a figure. Every generated
document is validated against the official XSD in the test suite — the schema is
vendored under `src/export/xsd/`, so that check needs no network.

The issuer is not a VAT payer, so there is no tax anywhere: a single 0 % category
carries the whole document, which is how ISDOC represents a non-payer's invoice.

ISDOC wants a street, a building number, a city and a postal zone as separate
fields, while `address` is free-form lines. Czech addresses are split
automatically (`Lexova 306` + `149 00 Praha 4` → `Lexova` / `306` / `149 00` /
`Praha 4`), and anything that cannot be split comes back empty rather than
guessed at. A record that wants to be exact says so:

```yaml
client:
  name: Acme s.r.o.
  address: ["Vodičkova 30/710", "110 00 Praha 1"]   # what the sheet prints
  address_parts:                                    # what ISDOC is given
    street: Vodičkova
    building_number: 30/710
    postal_code: 110 00
    city: Praha 1
```

## Dashboard & Authentication

```sh
npm run ui -- --port 3000 --data ~/invoicer-data
npm run ui -- --port 3000 --data ~/invoicer-data --writable --user admin --password secret
```

A terminal-styled page over the same data: totals for the year and all time,
what is outstanding and how late, a per-currency 12-month chart drawn as an SVG
(and available as text), a breakdown by status and by client, and every invoice
with its sheet, its PDF, its ISDOC and a drift check.

The process is **read-only by default**. Add `--writable` (or
`INVOICER_WRITABLE=1`) and the same page also serves the create form, the edit
button on every invoice, status changes and deletion. The NAS runs it in that
mode; a laptop pointed at the live folder stays a viewer. Even in writable mode,
viewing a PDF or an ISDOC that is not on disk renders it in memory and writes
nothing.

The **Klienti** page is built from the invoices themselves — no second address
book to keep in sync. It lists each client, how many invoices they have and their
last one, and offers two shortcuts on a writable dashboard: *Nová* fills in their
details, and *Zopakovat* also copies the line items and notes from their last
invoice. A monthly invoice then starts as a review of last month's, not a blank
form.

Amounts are summed in integer minor units and only formatted at the very edge,
and **currencies are never added together**: a EUR invoice is reported as EUR.
The month series is contiguous, so a month with no invoices is a zero rather than
a hole, because a chart with gaps lies about the shape of the year.

## Where things live

```
invoicer/                         # app engine (safe to share)
  src/core/     schema · numbering · money · totals · labels · profile
  src/layout/   the sheet engine: box, metrics, pagination (+ golden snapshots)
  src/render/   model · markdown · html/css · chrome→pdf · logo
  src/invoice/  the data repo: layout on disk, numbering, overview, monthly summary, lifecycle, reports
  src/export/   ISDOC 6.0.2 e-invoice (and the official XSD the tests validate against)
  src/cli/      sheet · new · pdf · isdoc · list · status · ui
  docker/       Dockerfile, compose, git-sync + restic timers, deployment notes

invoicer-data/                    # separate data repo: carries IČO, IBAN, and invoices
  profile.yaml
  2026/2026-0001 - Acme s.r.o..md   .pdf   .isdoc
```

The profile lives with the data, not with the app: it holds the bank details.
`profile.example.yaml` is a sanitised template. `*.pdf` and `*.isdoc` are gitignored
in the data repo: both are generated from the record, and the dashboard renders the
PDF in memory when one is missing.

## Documents

One markdown file per invoice. The front matter is the record; the fenced
terminal sheet below it is generated and never hand-edited — `render_invoice`
fails a drift check if the two disagree, so fix the front matter and re-render.

```yaml
type: invoice            # invoice | proforma | credit_note
number: 2026-0001        # or omit and take the next free one
lang: cs                 # cs | en
currency: CZK            # EUR for foreign clients
issued: 2026-06-12
due: 2026-06-26          # defaults to issued + 14 days
duzp: 2026-06-12
client: { name: Acme s.r.o., ico: "87654321", address: [...] }
items:
  - { description: Platforma - tým, qty: "112", unit_price: "380" }
status: draft            # draft | sent | paid | overdue | void
paid:                    # written by record_payment; null while the invoice is open
  { date: 2026-06-30, amount: "56800.00", method: bank transfer }
```

Amounts are strings, not floats: money is carried in integer minor units
throughout, so totals are exact. There is no VAT anywhere — the issuer is not a
VAT payer, so `vat_rate` and `dic` are rejected rather than half-rendered.

Long invoices paginate themselves: a single weighted page is tried first, and only
overflow continues onto dense pages that repeat the frame and the column header,
with the totals and the payment block on the last page.

## Serving it on the NAS

`docker/omv/compose.yml` is the OMV stack and the one writer: the clone is mounted
read-write, `INVOICER_WRITABLE=1` serves the create/edit/status forms, and the
`invoicer-publish` timer commits what the dashboard writes and pushes it back to
the bare repo. `docker/docker-compose.yml` is the same image in its read-only
form, for a laptop or a viewer host. The container runs as an unprivileged user,
so "may write" is a property of the one data folder rather than of root.

```sh
cd docker
cp .env.example .env        # INVOICER_DATA_DIR=<the clone on this host>
docker compose up -d --build # read-only variant
```

Full walkthrough — hosted repos, cloning, the stack as OMV runs it, the timers,
backup, the restore drill and troubleshooting — in `docker/README.md`.

## Not built yet

Deployed and running on the NAS: the dashboard, the sync that follows a push, the
monthly restic backup, and the Mac-side commit-and-push agent — all four verified,
including a real restore out of the snapshot. Of the extras, ISDOC export is done;
dunning letters, scheduled recurring invoices and a Pohoda export are still ahead.
The client directory makes a monthly invoice repeatable, but it is still created
by hand (one click, one review) rather than by a timer.

The dashboard's write routes exist only when it is started with `--writable`; the
NAS is that one writer, and the data mount is read-write there. Everywhere else the
same code starts as a viewer.
