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

Numbers are derived from the documents already on disk, so a failed draft cannot
burn one, and an existing document is never overwritten silently.

## Command line

```sh
npm run sheet -- --items 12          # preview a long sheet, --page N to paginate
npm run new   -- draft.yaml          # write a record from a yaml draft (--dry to check)
npm run pdf   -- 2026/2026-0001\ -\ Acme\ s.r.o..md
npm run mcp                          # the MCP server on stdio
npm run typecheck
```

`npm run pdf` defaults `--profile` to `~/TUNG/FAKTURY/profile.yaml`.

## Where things live

```
~/TUNG/invoicer/                  # this repo: the engine (safe to share)
  src/core/     schema · numbering · money · totals · labels · profile
  src/layout/   the sheet engine: box, metrics, pagination (+ golden snapshots)
  src/render/   model · markdown · html/css · chrome→pdf · logo
  src/invoice/  the data repo: layout on disk, numbering, overview
  src/mcp/      the stdio server and its tools
  src/cli/      sheet · new · pdf · mcp
  opencode/     the skill and the /invoice command (installed by the script)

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
```

Amounts are strings, not floats: money is carried in integer minor units
throughout, so totals are exact. There is no VAT anywhere — the issuer is not a
VAT payer, so `vat_rate` and `dic` are rejected rather than half-rendered.

Long invoices paginate themselves: a single weighted page is tried first, and only
overflow continues onto dense pages that repeat the frame and the column header,
with the totals and the payment block on the last page.

## Not built yet

The CLIs cover drafting and rendering; the web UI (monthly charts), the Docker
deployment on the Proxmox host with git sync and restic backups, and the extras
(dunning letters, recurring retainers, Pohoda/ISDOC export) are still ahead.
