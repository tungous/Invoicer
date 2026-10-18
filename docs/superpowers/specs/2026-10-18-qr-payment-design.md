# QR Payment (SPAYD / QR Platba) Design Document

**Date:** 2026-10-18  
**Status:** Approved  
**Author:** Pair Programming Assistant  

---

## 1. Goal & Requirements
Add Czech standard QR Payment (**QR Platba**, using the SPAYD specification) support to invoices:
1. **Invoice PDF / Print**: Positioned on the right side on the same horizontal line as the **Platební údaje** (Payment details) section.
2. **Web UI (Invoice Detail View)**: Positioned in a payment block or details card with the payment information on the left and the scannable QR code on the right.

---

## 2. Technical Architecture

### 2.1 SPAYD Format Generator (`src/export/spayd.ts`)
The Czech Banking Association (ČBA) standard format:
```text
SPD*1.0*ACC:<IBAN>*AM:<AMOUNT>*CC:<CURRENCY>*RN:<NAME>*X-VS:<VS>*MSG:<NOTE>*
```
- Parameters:
  - `iban`: Cleaned alphanumeric uppercase string (e.g. `CZ5508000000001234567890`).
  - `amount`: Two decimal digits formatted with a dot (e.g. `1500.00`).
  - `currency`: 3-letter currency code (e.g. `CZK`, `EUR`).
  - `variableSymbol`: Up to 10 digits (e.g. `20260002`).
  - `recipientName`: Up to 35 characters, ASCII or standard Czech transliterated if needed.
  - `message`: Note for payee, e.g. `Faktura 2026-0002`.

### 2.2 QR Generation
- Use `qrcode` library to generate a data URL (PNG/SVG) asynchronously or synchronously (`QRCode.toDataURL`).
- Size: ~24mm to 28mm for print, 140px to 160px for web screen.

### 2.3 Invoice Render Integration (`src/render/model.ts`, `src/render/html.ts`, `src/layout/sheet.ts`)
- In `toSheetModel` / `SheetModel`:
  - Include optional `qrPayment?: { dataUri: string; widthMm: number }`.
- In `src/render/html.ts`:
  - When `qrPayment` is present, overlay or position the QR code on the right side of the payment section within `.frame` (matching the horizontal level of `PLATEBNÍ ÚDAJE`).
- In `src/layout/sheet.ts`:
  - Keep the ASCII sheet text representation clean, with `qrPayment` handled as a print/display element.

### 2.4 Web UI Detail View (`src/server/views.ts`, `src/server/app.ts`)
- In `detailPage`:
  - Render a "Platba" panel with payment details on the left and the QR code with "QR PLATBA" header on the right.

---

## 3. Testing & Verification
- Unit tests for SPAYD formatting:
  - Valid IBAN, amount formatting, variable symbol.
  - Edge cases (no variable symbol, decimals).
- Unit tests for render integration (verifying HTML includes QR element).
- Visual check via browser subagent on `http://192.168.1.2:3000/invoices/2026-0002` and generated PDF.
