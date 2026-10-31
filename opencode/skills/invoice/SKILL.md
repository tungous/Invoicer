---
name: Invoice
description: Use when the user wants to create, draft, render, print, export, track or look up an invoice (faktura) or a monthly invoice overview for TUNG / Thanh Tung Mai. Covers the chat workflow — writing the record, the print-ready A4 PDF, the ISDOC e-invoice, status and payment tracking, and listing totals.
---

# Invoice

Issuer: **Thanh Tung Mai**, a Czech OSVČ (**not** a VAT payer), IČO 19279906.
Bank details and print settings come from the profile in the data repo
(`~/TUNG/FAKTURY/profile.yaml`). Never type the issuer's details from memory —
they are already in the profile, and the tools merge them in.

Six MCP tools:

| Tool | What it does |
| --- | --- |
| `invoicer.draft_invoice` | writes the real structured record (`<year>/<number> - <client>.md`) and returns the rendered terminal sheet |
| `invoicer.render_invoice` | renders the print-ready A4 PDF from that record, and verifies both |
| `invoicer.export_isdoc` | writes the ISDOC 6.0.2 e-invoice beside the record, for an accountant |
| `invoicer.list_invoices` | lists stored invoices with exact per-currency totals |
| `invoicer.update_status` | moves an invoice through its lifecycle (`draft` → `sent` → `paid`, or `overdue` / `void`) |
| `invoicer.record_payment` | marks an invoice paid, recording when, how much and how |

## Workflow

1. **Collect the facts.** Client name, address, IČO; line items with description,
   quantity and unit price; the issue date. Ask for whatever is missing — never
   invent a price, a quantity or a client. If the user has given you everything,
   do not ask again.
2. **Draft.** Call `draft_invoice`. Omit `number` and the next free number for the
   issued year is taken. Set `write: false` while the user is still iterating.
3. **Show the sheet.** The tool result contains the rendered sheet: reproduce it
   in your reply, in a code block, so the user can approve what was saved.
4. **Render.** When the user wants the print copy — "render it", "make the PDF",
   "send it" — call `render_invoice` with the number, and report the PDF path.
5. **Track it.** When the user says it went out, call `update_status` with
   `status: "sent"`. When they say it was paid ("Acme paid", "it's settled"),
   call `record_payment` — the amount defaults to the total, so you only need the
   date and method if you have them.
6. **Account for it.** When the invoice goes to an accountant or an accounting
   system — "the ISDOC", "for the accountant", "the data file" — call
   `export_isdoc` with the number, and report the file path. Do not paste the XML
   into the reply unless the user asks for it.

## Lifecycle

`draft` → `sent` → `paid` is the normal path; `overdue` is set when the due date
has passed unpaid, and `void` when the invoice is cancelled.

- `record_payment` sets `paid` and records `date`, `amount` (defaults to the
  invoice total) and `method`. It is idempotent: calling it twice keeps the first
  settlement, so re-recording is safe.
- Moving an invoice **away** from `paid` clears the recorded payment, so a record
  can never claim to be both settled and open.
- The printed sheet never changes when the status does — a piece of paper does not
  become different when the money arrives. Only the record and the dashboard move.
- Recording a payment does **not** rewrite the PDF; only re-render if the
  invoice's actual content changed.

## ISDOC

`export_isdoc` writes `<number> - <client>.isdoc` beside the record: ISDOC 6.0.2,
the Czech national e-invoicing format, built from the same record as the PDF so the
two cannot disagree. It is the file an accountant reads; the suite validates every
generated document against the official schema.

- It wants a street, a building number, a city and a postal zone as separate
  fields, while `address` is free-form lines. Czech addresses are split
  automatically, and anything that cannot be split is left empty rather than
  guessed. If a client's address needs to be exact, set `address_parts` on the
  party (`street`, `building_number`, `city`, `postal_code`, `country`).
- The issuer is not a VAT payer, so the document carries a single 0 % category and
  no tax anywhere.
- Recording a payment or changing a status does not change the ISDOC either: it
  describes the invoice, not its settlement.

## Rules

- **Never test with a real write.** A written number is real and permanent.
  Use `write: false` to preview, or a throwaway `--data` directory from the CLI.
- **Do not hand-edit the generated sheet** in the `.md`. The body is a projection
  of the front matter; `render_invoice` fails the drift check if they disagree.
  Fix the front matter and re-render. On a writable dashboard, the invoice's
  **Upravit** button does exactly that: it rewrites the front matter, regenerates
  the sheet with the same number, and drops the now-stale PDF and ISDOC.
- A corrected invoice keeps its number. The dashboard also derives a **Klienti**
  list from the invoices; **Zopakovat** there is the fast path for a monthly
  client, copying the last invoice's items instead of retyping them.
- **No VAT anywhere.** `vat_rate` and `dic` are rejected while the issuer is not
  registered. The sheet ends with "Nejsem plátce DPH." Single `Celkem` row.
- Amounts and quantities are **strings** (`"380"`, `"112"`), not floats. Czech
  documents use a decimal comma; the Czech locale formats thousands with spaces.
- Defaults: currency `CZK` (use `EUR` for foreign clients), language `cs` (set
  `lang: en` for clients who need English), due date `issued + 14 days`,
  DUZP defaults to the issue date.
- Types: `invoice` (Faktura), `proforma` (Proforma), `credit_note` (Dobropis).
  Proformas and credit notes take a suffix, e.g. `2026-0007P` / `2026-0007C`.
- `status` is `draft` | `sent` | `paid` | `overdue` | `void`. You may set it at
  draft time, but prefer `update_status` / `record_payment` afterwards — they keep
  the front matter and the derived fields consistent.

## Where things live

- Data repo: `~/TUNG/FAKTURY` — `profile.yaml` plus one folder per year.
- Record: `~/TUNG/FAKTURY/<year>/<number> - <client>.md`. Front matter is the
  invoice; the fenced sheet below it is generated.
- PDF: rendered beside its record, `... - <client>.pdf`. One A4 page unless the
  items do not fit, in which case it continues on further pages with the column
  header repeated and the totals on the last page.
- ISDOC: written beside its record, `... - <client>.isdoc`. The PDF and the ISDOC
  are gitignored in the data repo — both are generated from the record.

## Without chat

From the app repo (`~/TUNG/invoicer`):

```sh
npm run sheet  -- --items 12      # preview a long sheet
npm run new    -- invoice.yaml    # write a record from a yaml draft
npm run pdf    -- 2026/2026-0001\ -\ Acme\ s.r.o..md
npm run isdoc  -- 2026-0001       # the Czech e-invoice, beside the record
npm run list                      # the overview, with per-currency totals
npm run list   -- --year 2026 --status paid --json
npm run status -- 2026-0001 sent
npm run status -- 2026-0001 paid --paid-on 2026-07-10 --method "bank transfer"
npm run ui                        # the dashboard, read-only, on http://127.0.0.1:3000
npm run ui -- --writable          # …with the new/edit/status/delete forms
npm run mcp                       # the MCP server on stdio
```

Every command takes `--data DIR` (default `~/TUNG/FAKTURY`, or `$INVOICER_DATA`)
and `--profile PATH`, so you can aim any of them at a throwaway directory.
