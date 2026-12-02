/**
 * Zero-dependency QuickBooks Web Connect (.qbo / OFX 102 SGML) generator
 * and spreadsheet CSV formula-injection sanitizer.
 * Reference implementation powering https://convertpure.com/
 */

const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const PURE_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const CURRENCY_NUMBER_RE = /^[+-]?(?:[$€£¥]\s?)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const LEADING_CONTROL_OR_SPACE_RE = /^[\u0000-\u001F\u007F\s\uFEFF\u200B-\u200D\u2060]+/;

/**
 * Minimal RFC-4180 CSV parser handling quoted commas, escaped quotes, and CRLF/LF.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Checks whether a cell value could execute as a spreadsheet formula (DDE / CSV injection),
 * while preserving legitimate signed numeric and currency amounts such as "-312.40" or "-$1,250.00".
 * @param {string} raw
 * @returns {boolean}
 */
export function isFormulaInjectionRisk(raw) {
  if (!raw) return false;
  if (raw.startsWith('\t') || raw.startsWith('\r')) return true;

  const trimmedLeading = raw.replace(LEADING_CONTROL_OR_SPACE_RE, '');
  if (!trimmedLeading) return false;

  const first = trimmedLeading[0];
  if (first === '=' || first === '@') return true;
  if (first === '+' || first === '-') {
    const trimmed = trimmedLeading.trim();
    if (PURE_NUMBER_RE.test(trimmed) || CURRENCY_NUMBER_RE.test(trimmed)) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Neutralizes dangerous spreadsheet formula prefixes with a leading single quote.
 * @param {unknown} value
 * @param {{ protectFormulas?: boolean }} [options]
 * @returns {{ value: string, wasSanitized: boolean }}
 */
export function sanitizeCsvCell(value, options = {}) {
  const str = value === null || value === undefined ? '' : String(value);
  const protectFormulas = options.protectFormulas ?? true;
  if (protectFormulas && isFormulaInjectionRisk(str)) {
    return { value: `'${str}`, wasSanitized: true };
  }
  return { value: str, wasSanitized: false };
}

function formatDateParts(year, month, day) {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return { iso: `${y}-${m}-${d}`, ofx: `${y}${m}${d}` };
}

/**
 * Parses common bank statement dates (YYYY-MM-DD, MM/DD/YYYY, Mon DD YYYY, DD Mon YYYY)
 * with strict calendar validation (rejects impossible dates such as 2026-02-31).
 */
export function parseBankDate(raw, fallbackYear = 2026) {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));

  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return formatDateParts(year, Number(m[1]), Number(m[2]));
  }

  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{2,4}))?$/);
  if (m) {
    const mo = MONTH_MAP[m[1].toLowerCase()];
    if (!mo) return null;
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : fallbackYear;
    return formatDateParts(year, mo, Number(m[2]));
  }

  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{2,4})$/);
  if (m) {
    const mo = MONTH_MAP[m[2].toLowerCase()];
    if (!mo) return null;
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return formatDateParts(year, mo, Number(m[1]));
  }

  return null;
}

/**
 * Parses bank statement currency strings including parentheses "(125.50)" and DR/CR suffixes.
 */
export function parseBankAmount(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '—' || s === 'N/A') return null;

  let negative = false;
  let cleaned = s;

  if (/^\(.*\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (/\bDR\b$/i.test(cleaned)) {
    negative = true;
    cleaned = cleaned.replace(/\bDR\b$/i, '').trim();
  } else if (/\bCR\b$/i.test(cleaned)) {
    cleaned = cleaned.replace(/\bCR\b$/i, '').trim();
  }

  cleaned = cleaned.replace(/[$€£¥,\s]/g, '');
  if (cleaned.startsWith('-')) {
    negative = true;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) return null;
  return negative ? -Math.abs(num) : num;
}

function stableHashHex(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

/**
 * Escapes OFX SGML text while guaranteeing entities (&amp;, &lt;, &gt;) are never truncated mid-entity.
 */
export function escapeOfxText(text, maxLen) {
  const normalized = String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxLen <= 0 || !normalized) return '';
  let out = '';
  for (const ch of normalized) {
    const escaped = ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch;
    if (out.length + escaped.length > maxLen) break;
    out += escaped;
  }
  return out.trimEnd();
}

function detectColumns(rows) {
  for (let r = 0; r < Math.min(rows.length, 15); r += 1) {
    const lower = rows[r].map((c) => c.trim().toLowerCase());
    const dateCol = lower.findIndex((c) => /\b(date|posted|trans date|transaction date)\b/.test(c));
    const descCol = lower.findIndex((c) => /\b(description|merchant|payee|memo|details|narration|activity)\b/.test(c));
    const amountCol = lower.findIndex((c) => /\b(amount|net|value|total)\b/.test(c));
    const debitCol = lower.findIndex((c) => /\b(debit|withdrawal|withdrawals|outflow|charge|paid out)\b/.test(c));
    const creditCol = lower.findIndex((c) => /\b(credit|deposit|deposits|inflow|paid in)\b/.test(c));
    const balanceCol = lower.findIndex((c) => /\b(balance|running balance|ending balance)\b/.test(c));
    if (dateCol >= 0 && (amountCol >= 0 || debitCol >= 0 || creditCol >= 0)) {
      return { headerRowIndex: r, dateCol, descCol, amountCol, debitCol, creditCol, balanceCol };
    }
  }
  return { headerRowIndex: -1, dateCol: -1, descCol: -1, amountCol: -1, debitCol: -1, creditCol: -1, balanceCol: -1 };
}

/**
 * Extracts normalized bank transactions and summary totals from tabular rows.
 * Handles both single-column signed Amount and split Debit/Credit bank formats.
 * @param {string[][]} rows
 */
export function extractBankTransactions(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('No rows available to scan for bank transactions.');
  }
  const map = detectColumns(rows);
  const startIndex = map.headerRowIndex >= 0 ? map.headerRowIndex + 1 : 0;
  const transactions = [];
  let skippedRows = 0;

  for (let i = startIndex; i < rows.length; i += 1) {
    const row = rows[i].map((c) => String(c ?? '').trim());
    if (row.every((c) => c === '')) {
      skippedRows += 1;
      continue;
    }

    let parsedDate = null;
    let dateIdx = map.dateCol;
    if (dateIdx >= 0 && row[dateIdx]) {
      parsedDate = parseBankDate(row[dateIdx]);
    } else {
      for (let c = 0; c < Math.min(row.length, 3); c += 1) {
        const candidate = parseBankDate(row[c]);
        if (candidate) {
          parsedDate = candidate;
          dateIdx = c;
          break;
        }
      }
    }
    if (!parsedDate) {
      skippedRows += 1;
      continue;
    }

    let amount = null;
    let balance = map.balanceCol >= 0 && row[map.balanceCol] ? parseBankAmount(row[map.balanceCol]) : null;

    if (map.debitCol >= 0 || map.creditCol >= 0) {
      const debit = map.debitCol >= 0 ? parseBankAmount(row[map.debitCol] ?? '') : null;
      const credit = map.creditCol >= 0 ? parseBankAmount(row[map.creditCol] ?? '') : null;
      if (debit !== null && debit !== 0) amount = -Math.abs(debit);
      else if (credit !== null && credit !== 0) amount = Math.abs(credit);
    }

    if (amount === null && map.amountCol >= 0 && row[map.amountCol]) {
      amount = parseBankAmount(row[map.amountCol]);
    }

    if (amount === null) {
      skippedRows += 1;
      continue;
    }

    const description = (map.descCol >= 0 && row[map.descCol] ? row[map.descCol] : 'Bank Transaction')
      .replace(/\s+/g, ' ')
      .trim();

    const roundedAmt = Math.round(amount * 100) / 100;
    const fitId = `${parsedDate.ofx}${stableHashHex(`${parsedDate.ofx}|${description}|${roundedAmt.toFixed(2)}|${transactions.length}`)}`;

    transactions.push({
      date: parsedDate.iso,
      ofxDate: parsedDate.ofx,
      description,
      amount: roundedAmt,
      type: roundedAmt >= 0 ? 'CREDIT' : 'DEBIT',
      balance: balance !== null ? Math.round(balance * 100) / 100 : null,
      fitId,
    });
  }

  if (transactions.length === 0) {
    throw new Error('No dated bank transactions with valid amounts were detected.');
  }

  let totalDeposits = 0;
  let totalWithdrawals = 0;
  for (const tx of transactions) {
    if (tx.amount >= 0) totalDeposits += tx.amount;
    else totalWithdrawals += Math.abs(tx.amount);
  }
  totalDeposits = Math.round(totalDeposits * 100) / 100;
  totalWithdrawals = Math.round(totalWithdrawals * 100) / 100;

  const isReverse =
    transactions.length >= 2 && transactions[0].ofxDate > transactions[transactions.length - 1].ofxDate;
  const chronological = isReverse ? [...transactions].reverse() : transactions;
  const firstWithBal = chronological.find((t) => t.balance !== null);
  const lastWithBal = [...chronological].reverse().find((t) => t.balance !== null);

  return {
    transactions,
    totalDeposits,
    totalWithdrawals,
    netChange: Math.round((totalDeposits - totalWithdrawals) * 100) / 100,
    openingBalance:
      firstWithBal && firstWithBal.balance !== null
        ? Math.round((firstWithBal.balance - firstWithBal.amount) * 100) / 100
        : null,
    closingBalance: lastWithBal?.balance ?? null,
    skippedRows,
  };
}

/**
 * Generates a QuickBooks Web Connect (.qbo / OFX 102 SGML) file string.
 */
export function generateQboFile(transactions, meta = {}) {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    throw new Error('Cannot generate a QuickBooks .qbo file with 0 transactions.');
  }

  const bankId = String(meta.bankId || '021000021').replace(/[^0-9A-Za-z]/g, '').slice(0, 9) || '021000021';
  const intuBid = String(meta.intuBid || '3000').replace(/[^0-9]/g, '').slice(0, 10) || '3000';
  const accountId = String(meta.accountId || '100004829').replace(/[^0-9A-Za-z-]/g, '').slice(0, 22) || '100004829';
  const accountType = meta.accountType || 'CHECKING';
  const currency = String(meta.currency || 'USD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'USD';
  const orgName = escapeOfxText(meta.orgName || 'CONVERTPURE LOCAL EXPORT', 32);

  const ofxDates = transactions.map((t) => t.ofxDate).sort();
  const dtStart = `${ofxDates[0]}120000`;
  const dtEnd = `${ofxDates[ofxDates.length - 1]}120000`;

  const isReverse =
    transactions.length >= 2 && transactions[0].ofxDate > transactions[transactions.length - 1].ofxDate;
  const chronological = isReverse ? [...transactions].reverse() : transactions;
  const lastBalance = [...chronological].reverse().find((t) => t.balance !== null)?.balance ?? 0;

  const stmtTrnBlocks = transactions
    .map((tx) => {
      const trnType = tx.amount >= 0 ? 'CREDIT' : 'DEBIT';
      const safeName = escapeOfxText(tx.description, 32) || 'TRANSACTION';
      const safeMemo = escapeOfxText(tx.description, 255) || safeName;
      return [
        '<STMTTRN>',
        `<TRNTYPE>${trnType}`,
        `<DTPOSTED>${tx.ofxDate}120000`,
        `<TRNAMT>${tx.amount.toFixed(2)}`,
        `<FITID>${escapeOfxText(tx.fitId, 255)}`,
        `<NAME>${safeName}`,
        `<MEMO>${safeMemo}`,
        '</STMTTRN>',
      ].join('\r\n');
    })
    .join('\r\n');

  const isCreditCard = accountType === 'CREDITCARD';
  const accountSection = isCreditCard
    ? [
        '<CREDITCARDMSGSRSV1>',
        '<CCSTMTTRNRS>',
        '<TRNUID>1001',
        '<STATUS>',
        '<CODE>0',
        '<SEVERITY>INFO',
        '</STATUS>',
        '<CCSTMTRS>',
        `<CURDEF>${currency}`,
        '<CCACCTFROM>',
        `<ACCTID>${accountId}`,
        '</CCACCTFROM>',
        '<BANKTRANLIST>',
        `<DTSTART>${dtStart}`,
        `<DTEND>${dtEnd}`,
        stmtTrnBlocks,
        '</BANKTRANLIST>',
        '<LEDGERBAL>',
        `<BALAMT>${lastBalance.toFixed(2)}`,
        `<DTASOF>${dtEnd}`,
        '</LEDGERBAL>',
        '</CCSTMTRS>',
        '</CCSTMTTRNRS>',
        '</CREDITCARDMSGSRSV1>',
      ].join('\r\n')
    : [
        '<BANKMSGSRSV1>',
        '<STMTTRNRS>',
        '<TRNUID>1001',
        '<STATUS>',
        '<CODE>0',
        '<SEVERITY>INFO',
        '</STATUS>',
        '<STMTRS>',
        `<CURDEF>${currency}`,
        '<BANKACCTFROM>',
        `<BANKID>${bankId}`,
        `<ACCTID>${accountId}`,
        `<ACCTTYPE>${accountType}`,
        '</BANKACCTFROM>',
        '<BANKTRANLIST>',
        `<DTSTART>${dtStart}`,
        `<DTEND>${dtEnd}`,
        stmtTrnBlocks,
        '</BANKTRANLIST>',
        '<LEDGERBAL>',
        `<BALAMT>${lastBalance.toFixed(2)}`,
        `<DTASOF>${dtEnd}`,
        '</LEDGERBAL>',
        '</STMTRS>',
        '</STMTTRNRS>',
        '</BANKMSGSRSV1>',
      ].join('\r\n');

  return [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'SECURITY:NONE',
    'ENCODING:USASCII',
    'CHARSET:1252',
    'COMPRESSION:NONE',
    'OLDFILEUID:NONE',
    'NEWFILEUID:NONE',
    '',
    '<OFX>',
    '<SIGNONMSGSRSV1>',
    '<SONRS>',
    '<STATUS>',
    '<CODE>0',
    '<SEVERITY>INFO',
    '</STATUS>',
    `<DTSERVER>${dtEnd}`,
    '<LANGUAGE>ENG',
    '<FI>',
    `<ORG>${orgName}`,
    `<FID>${bankId}`,
    '</FI>',
    `<INTU.BID>${intuBid}`,
    '</SONRS>',
    '</SIGNONMSGSRSV1>',
    accountSection,
    '</OFX>',
    '',
  ].join('\r\n');
}
