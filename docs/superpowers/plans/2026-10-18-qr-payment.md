# QR Payment (SPAYD / QR Platba) Implementation Plan

> **Goal:** Generate Czech standard QR Payment (SPAYD format) and display it both on the PDF invoice (right side on the same line as the Platební údaje section) and on the web UI invoice detail page.

---

### Proposed Changes

#### 1. SPAYD Generator (`src/export/spayd.ts` & `src/export/spayd.test.ts`)
- Implement `buildSpaydString(opts: SpaydOptions): string`
  - Encodes `ACC` (IBAN), `AM` (amount with dot and 2 decimals), `CC` (currency), `RN` (recipient name), `X-VS` (variable symbol), `MSG` (message).
  - Validates and sanitizes parameters (removes spaces from IBAN, strips asterisk characters which are SPAYD delimiters).
- Implement `renderQrDataUri(spaydText: string): Promise<string>` using `qrcode` library (data URI with small quiet margin).

#### 2. Invoice Render Model Integration (`src/render/model.ts`, `src/render/html.ts`, `src/layout/sheet.ts`)
- In `SheetModel`:
  - Add optional `qrPayment?: { dataUri: string; widthMm: number }`.
- In `toSheetModel`:
  - If payment info contains an IBAN, generate the SPAYD payload and pass it to the sheet model.
- In `src/render/html.ts`:
  - Position the QR code on the right side of the payment section on page 1 (or last page) inside `.frame`.
  - Add CSS `.qr-payment` positioned to match the vertical line of `PLATEBNÍ ÚDAJE`, on the right edge of the content frame.
  - Include `"QR PLATBA"` text above or below the QR code.

#### 3. Web UI Integration (`src/server/views.ts`)
- In `detailPage(view: DetailView)`:
  - Add a dedicated **Platba** panel under or beside **Údaje**:
    - Left side: Beneficiary, Bank / Account, IBAN, Variable symbol, Total amount.
    - Right side: Scannable QR code image with "QR PLATBA" header.

#### 4. Verification & Testing
- Unit tests for SPAYD formatting: `src/export/spayd.test.ts`.
- Verify existing 287 vitest tests pass.
- Browser subagent verification of both the web UI and invoice PDF.
- Commit, push to NAS, trigger NAS docker update, and verify live on `http://192.168.1.2:3000`.

---

### Step-by-Step Tasks

- [ ] **Task 1**: Implement SPAYD format generator and tests (`src/export/spayd.ts`, `src/export/spayd.test.ts`).
- [ ] **Task 2**: Add QR code generation helper and integrate with `toSheetModel` and `src/render/html.ts`.
- [ ] **Task 3**: Update Web UI (`src/server/views.ts`) to render the payment details & QR Platba on the invoice detail page.
- [ ] **Task 4**: Verify all unit tests pass, commit and deploy to NAS.
- [ ] **Task 5**: Verify visually in the browser and PDF download.
