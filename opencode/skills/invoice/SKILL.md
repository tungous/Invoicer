---
name: Invoice
description: Use when the user wants to create, draft, render, print, or look up an invoice (faktura) or a monthly invoice overview for TUNG / Thanh Tung Mai. Covers the chat workflow — writing the record, producing the print-ready A4 PDF, and listing totals.
---

# Invoice

Issuer: **Thanh Tung Mai**, a Czech OSVČ (**not** a VAT payer), IČO 19279906.
Bank details and print settings come from the profile in the data repo
(`~/TUNG/FAKTURY/profile.yaml`). Never type the issuer's details from memory —
they are already in the profile, and the tools merge them in.

Three MCP tools, in the order they are used:

| Tool | What it does |
| --- | --- |
| `invoicer.draft_invoice` | writes the real structured record (`<year>/<number> - <client>.md`) and returns the rendered terminal sheet |
| `invoicer.render_invoice` | renders the print-ready A4 PDF from that record, and verifies both |
| `invoicer.list_invoices` | lists stored invoices with exact per-currency totals |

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

## Rules

- **Never test with a real write.** A written number is real and permanent.
  Use `write: false` to preview, or a throwaway `--data` directory from the CLI.
- **Do not hand-edit the generated sheet** in the `.md`. The body is a projection
  of the front matter; `render_invoice` fails the drift check if they disagree.
  Fix the front matter and re-render.
- **No VAT anywhere.** `vat_rate` and `dic` are rejected while the issuer is not
  registered. The sheet ends with "Nejsem plátce DPH." Single `Celkem` row.
- Amounts and quantities are **strings** (`"380"`, `"112"`), not floats. Czech
  documents use a decimal comma; the Czech locale formats thousands with spaces.
- Defaults: currency `CZK` (use `EUR` for foreign clients), language `cs` (set
  `lang: en` for clients who need English), due date `issued + 14 days`,
  DUZP defaults to the issue date.
- Types: `invoice` (Faktura), `proforma` (Proforma), `credit_note` (Dobropis).
  Proformas and credit notes take a suffix, e.g. `2026-0007P` / `2026-0007C`.
- `status` is `draft` | `sent` | `paid` | `overdue` | `void`, set at draft time.
  There is no tool yet to change it afterwards: edit `status:` in the record's
  front matter and re-render.

## Where things live

- Data repo: `~/TUNG/FAKTURY` — `profile.yaml` plus one folder per year.
- Record: `~/TUNG/FAKTURY/<year>/<number> - <client>.md`. Front matter is the
  invoice; the fenced sheet below it is generated.
- PDF: rendered beside its record, `... - <client>.pdf`. One A4 page unless the
  items do not fit, in which case it continues on further pages with the column
  header repeated and the totals on the last page.

## Without chat

From the app repo (`~/TUNG/invoicer`):

```sh
npm run sheet -- --items 12      # preview a long sheet
npm run new  -- invoice.yaml     # write a record from a yaml draft
npm run pdf  -- 2026/2026-0001\ -\ Acme\ s.r.o..md
npm run mcp                      # the MCP server on stdio
```
