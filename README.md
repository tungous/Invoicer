# invoicer

An invoice service for a Czech OSVČ who is not a VAT payer: **chat in, print-ready
A4 PDF out**.

A chat turn calls `draft_invoice`, which writes the real structured record — a
markdown file whose YAML front matter *is* the invoice — and hands back the
rendered terminal sheet so you can see exactly what was saved. A second call,
`render_invoice`, produces the PDF from that record and verifies both sides:
the stored sheet must still match the front matter, and the page must be exactly
A4.

The sheet is the interesting part. It is **text, not borders**: an ASCII terminal
sheet in a dashed box, drawn from real monospace cells, printed in pure black on
white. The `[ Faktura ]` title, the dashed rules and the right-aligned amount
columns are all characters, so the document is one grid and the print cannot
drift from what you approved in chat.

## Quick start

```sh
npm install
cp profile.example.yaml ~/TUNG/FAKTURY/profile.yaml   # then fill it in
npm test
npm run sheet                                          # preview the sheet
```

Register the MCP server, the `invoice` skill and the `/invoice` command with
OpenCode (writes to `~/.config/opencode`, safe to re-run):

```sh
./install-opencode.sh
```

Restart OpenCode, then just ask:

```
/invoice Acme s.r.o. for June, 112 licences at 380 and 6 hours of consulting at 1400
```

## Chat workflow

| Tool | Purpose |
| --- | --- |
| `draft_invoice` | validates, assigns the next free number, writes `<year>/<number> - <client>.md`, returns the sheet. `write: false` previews without touching the data repo. |
| `render_invoice` | renders the PDF beside the record and runs the drift and A4 checks. |
| `list_invoices` | stored invoices with exact per-currency totals, for the monthly overview. |
| `update_status` | moves an invoice through `draft` → `sent` → `paid`, or `overdue` / `void`. |
| `record_payment` | marks an invoice paid, recording the date, the amount (defaults to the total) and the method. |

Numbers are derived from the documents already on disk, so a failed draft cannot
burn one, and an existing document is never overwritten silently.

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
npm run list                         # the overview, in the terminal
npm run list   -- --year 2026 --status paid --json
npm run status -- 2026-0001 sent
npm run status -- 2026-0001 paid --paid-on 2026-07-10 --method "bank transfer"
npm run ui     -- --port 3000        # the dashboard
npm run mcp                          # the MCP server on stdio
npm run typecheck
```

Every command takes `--data DIR` (default `~/TUNG/FAKTURY`, or `$INVOICER_DATA`)
and `--profile PATH`, so any of them can be aimed at a throwaway directory.
`npm run pdf` defaults `--profile` to `~/TUNG/FAKTURY/profile.yaml`.

## Dashboard

```sh
npm run ui -- --port 3000 --data ~/TUNG/FAKTURY
```

A terminal-styled page over the same data: totals for the year and all time,
what is outstanding and how late, a per-currency 12-month chart drawn as an SVG
(and available as text), a breakdown by status and by client, and every invoice
with its sheet, its PDF and a drift check.

The process is **strictly read-only**. Drafting and rendering are the tools' job,
so this can be pointed at the live data folder without any risk of it writing
something you did not ask for — even a PDF viewed before it exists is rendered in
memory and written nowhere.

Amounts are summed in integer minor units and only formatted at the very edge,
and **currencies are never added together**: a EUR invoice is reported as EUR.
The month series is contiguous, so a month with no invoices is a zero rather than
a hole, because a chart with gaps lies about the shape of the year.

## Where things live

```
~/TUNG/invoicer/                  # this repo: the engine (safe to share)
  src/core/     schema · numbering · money · totals · labels · profile
  src/layout/   the sheet engine: box, metrics, pagination (+ golden snapshots)
  src/render/   model · markdown · html/css · chrome→pdf · logo
  src/invoice/  the data repo: layout on disk, numbering, overview, monthly summary, lifecycle, reports
  src/mcp/      the stdio server and its tools
  src/server/   the dashboard: fastify routes, templates, hand-rolled charts
  src/cli/      sheet · new · pdf · list · status · ui · mcp
  opencode/     the skill and the /invoice command (installed by the script)
  docker/       Dockerfile, compose, git-sync + restic timers, deployment notes

~/TUNG/FAKTURY/                   # the data repo: carries IČO and IBAN
  profile.yaml
  2026/2026-0001 - Acme s.r.o..md   .pdf
```

The profile lives with the data, not with the app: it holds the bank details.
`profile.example.yaml` is a sanitised template.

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

## Serving it on the home server

The Mac writes invoices; the server reads them. `docker/` holds the container, the
git-sync timer that keeps a mirror current, and the restic backup:

```sh
cd docker
cp .env.example .env        # INVOICER_DATA_DIR=/srv/faktury
docker compose up -d --build
```

The data repo is mounted **read-only** and the container runs as an unprivileged
user, so the server has no path to write to the books at all. Full walkthrough —
clone, timers, backup, restore drill, troubleshooting — in `docker/README.md`.

## Not built yet

The deployment artifacts are written but not yet run on the Proxmox host. The
extras — dunning letters, recurring retainers, Pohoda/ISDOC export — are still
ahead.

The dashboard stays read-only on purpose: statuses and payments are changed from
chat or the CLI, never from a browser, so an exposed page can never rewrite the
books.
