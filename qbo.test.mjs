import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseCsv,
  parseBankDate,
  parseBankAmount,
  escapeOfxText,
  extractBankTransactions,
  generateQboFile,
  isFormulaInjectionRisk,
  sanitizeCsvCell,
} from './qbo.mjs';

test('parseBankDate validates real calendar dates and rejects impossible ones', () => {
  assert.deepEqual(parseBankDate('2026-10-01'), { iso: '2026-10-01', ofx: '20261001' });
  assert.deepEqual(parseBankDate('10/22/2026'), { iso: '2026-10-22', ofx: '20261022' });
  assert.deepEqual(parseBankDate('Oct 14, 2026'), { iso: '2026-10-14', ofx: '20261014' });
  assert.equal(parseBankDate('2026-02-31'), null);
});

test('parseBankAmount handles signs, currency symbols, parentheses, and DR/CR', () => {
  assert.equal(parseBankAmount('+4,820.00'), 4820);
  assert.equal(parseBankAmount('($312.40)'), -312.4);
  assert.equal(parseBankAmount('144.00 DR'), -144);
  assert.equal(parseBankAmount('6,400.00 CR'), 6400);
});

test('escapeOfxText never slices SGML entities in half at maxLen', () => {
  const escaped = escapeOfxText('FIGMA & LINEAR SUBSCRIPTIONS', 10);
  assert.ok(escaped.length <= 10);
  assert.equal(escaped.includes('&am'), false);
  assert.equal(escapeOfxText('A & B <C>', 32), 'A &amp; B &lt;C&gt;');
});

test('extractBankTransactions + generateQboFile match sample statement', () => {
  const csvText = fs.readFileSync(new URL('./samples/bank-statement-sample.csv', import.meta.url), 'utf8');
  const rows = parseCsv(csvText);
  const parsed = extractBankTransactions(rows);

  assert.equal(parsed.transactions.length, 8);
  assert.equal(parsed.totalDeposits, 14370);
  assert.equal(parsed.totalWithdrawals, 5083.15);
  assert.equal(parsed.openingBalance, 20000);
  assert.equal(parsed.closingBalance, 29286.85);

  const qbo = generateQboFile(parsed.transactions, { orgName: 'FIRST COMMERCIAL BANK' });
  assert.ok(qbo.includes('OFXHEADER:100'));
  assert.ok(qbo.includes('<INTU.BID>3000'));
  assert.ok(qbo.includes('<BALAMT>29286.85'));
  assert.ok(qbo.includes('FIGMA &amp; LINEAR SUBSCRIPTIONS'));
  assert.equal(qbo.match(/<STMTTRN>/g)?.length, 8);
});

test('generateQboFile uses CREDITCARDMSGSRSV1 for credit cards', () => {
  const parsed = extractBankTransactions([
    ['Date', 'Description', 'Amount'],
    ['2026-10-03', 'AWS CLOUD SERVICES', '-312.40'],
  ]);
  const qbo = generateQboFile(parsed.transactions, { accountType: 'CREDITCARD' });
  assert.ok(qbo.includes('<CREDITCARDMSGSRSV1>'));
  assert.ok(qbo.includes('<CCACCTFROM>'));
});

test('CSV formula guard catches attacks while preserving legitimate signed numbers', () => {
  assert.equal(isFormulaInjectionRisk('=SUM(A1:A10)'), true);
  assert.equal(isFormulaInjectionRisk('\u200B=1+1'), true);
  assert.equal(isFormulaInjectionRisk('+cmd|\' /C calc\'!A0'), true);
  assert.equal(isFormulaInjectionRisk('-312.40'), false);
  assert.equal(isFormulaInjectionRisk('-$1,250.50'), false);
  assert.deepEqual(sanitizeCsvCell('=1+1'), { value: "'=1+1", wasSanitized: true });
  assert.deepEqual(sanitizeCsvCell('-312.40'), { value: '-312.40', wasSanitized: false });
});
