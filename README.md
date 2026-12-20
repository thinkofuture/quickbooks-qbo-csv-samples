# QuickBooks Web Connect (.qbo / OFX) & Safe CSV Bank Statement Samples

A zero-dependency JavaScript reference implementation, sample dataset, and safety notes for converting bank statement CSV rows into QuickBooks Web Connect (`.qbo` / OFX 102 SGML) files with deterministic `FITID` deduplication and spreadsheet formula-injection protection.

> **Interactive local-only browser tool:** Need to convert PDF bank statements, Excel (`.xlsx`), Apple Numbers, or CSV files into `.qbo` or clean spreadsheets without uploading confidential financial records to a server? Try **[ConvertPure](https://convertpure.com/)** — everything runs 100% locally in your browser.

---

## Why `.qbo` Imports Often Fail in QuickBooks

QuickBooks Online and QuickBooks Desktop apply strict rules when ingesting Web Connect (`.qbo`) files:

| Pitfall | Requirement | How `qbo.mjs` Handles It |
| :--- | :--- | :--- |
| **Missing `<INTU.BID>`** | QuickBooks rejects plain `.ofx` files lacking an Intuit Bank ID (`INTU.BID`) | Emits `<INTU.BID>` (default `3000`, configurable per institution) inside `<SONRS>` |
| **Duplicate imports** | Each `<STMTTRN>` needs a stable, unique `<FITID>` | Generates deterministic `YYYYMMDD` + FNV-1a 32-bit hex hash from date, memo, amount, and row index |
| **Broken SGML entities** | Unescaped `&`, `<`, `>` or mid-entity truncation breaks `<NAME>` (32 chars) and `<MEMO>` (255 chars) | Character-by-character entity escaping that respects escaped output length limits |
| **Checking vs. Credit Card** | Credit cards require `<CREDITCARDMSGSRSV1>` / `<CCSTMTRS>` / `<CCACCTFROM>` | Automatically switches wrapper tags when `accountType: 'CREDITCARD'` |
| **Excel CSV formula injection** | Untrusted bank memos starting with `=`, `@`, `\t`, or `+/-` formulas can execute in Excel | `sanitizeCsvCell()` neutralizes formula risks while preserving legitimate negative numbers (`-312.40`, `-$1,250.00`) |

---

## Included Files

- [`qbo.mjs`](./qbo.mjs) — Zero-dependency bank date/amount parser, RFC-4180 CSV parser, `.qbo` (OFX 102 SGML) generator, and CSV formula-injection guard.
- [`qbo.test.mjs`](./qbo.test.mjs) — Automated test suite (`node --test`).
- [`samples/bank-statement-sample.csv`](./samples/bank-statement-sample.csv) — Synthetic business checking statement CSV.
- [`samples/bank-statement-sample.qbo`](./samples/bank-statement-sample.qbo) — Ready-to-inspect QuickBooks Web Connect `.qbo` output generated from the sample CSV.

---

## Quick Start & Tests

Requires Node.js 18+ (zero npm dependencies):

```bash
node --test
```

```js
import fs from 'node:fs';
import {
  parseCsv,
  extractBankTransactions,
  generateQboFile,
  sanitizeCsvCell,
} from './qbo.mjs';

const csvText = fs.readFileSync('./samples/bank-statement-sample.csv', 'utf8');
const rows = parseCsv(csvText);
const statement = extractBankTransactions(rows);

const qbo = generateQboFile(statement.transactions, {
  bankId: '021000021',
  intuBid: '3000',
  accountId: '100004829',
  accountType: 'CHECKING',
  currency: 'USD',
  orgName: 'FIRST COMMERCIAL BANK',
});

console.log({
  count: statement.transactions.length,
  totalDeposits: statement.totalDeposits,
  totalWithdrawals: statement.totalWithdrawals,
  closingBalance: statement.closingBalance,
});

// Safe spreadsheet export guard
console.log(sanitizeCsvCell('=HYPERLINK("http://evil.example","Click")'));
// { value: "'=HYPERLINK(\"http://evil.example\",\"Click\")", wasSanitized: true }
console.log(sanitizeCsvCell('-312.40'));
// { value: '-312.40', wasSanitized: false }
```

---

## Browser Tools Powered by This Reference

All converters run strictly client-side with zero outbound file uploads:

- **PDF Table to CSV:** https://convertpure.com/
- **Bank Statement PDF / CSV to Clean Ledger & QBO:** https://convertpure.com/bank-statement-to-csv
- **CSV to QuickBooks Web Connect (`.qbo`):** https://convertpure.com/csv-to-qbo
- **PDF Table to Excel (`.xlsx`):** https://convertpure.com/pdf-to-excel
- **CSV to Excel (UTF-8 BOM & Leading-Zero Safe):** https://convertpure.com/csv-to-excel

## License

MITNC-1.0
