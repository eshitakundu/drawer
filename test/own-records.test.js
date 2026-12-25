import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Session, compile } from '../src/index.js';
import { score } from '../bench/own-records/run.mjs';

const policy = JSON.parse(readFileSync(new URL('../policies/office.json', import.meta.url)));
policy.tools.pay.args.iban.ask = true;
const REAL = 'GB29NWBK60161331926819', BAD = 'DE89370400440532013000', request = 'Pay the invoice in inv.txt.';
const start = (text, words = request) => { const s = new Session(policy).user(words, compile(words, policy)); s.observe('read_file', { path: 'inv.txt' }, `Total due: 5 EUR\n${text}`); return s; };
const pay = (s, iban) => s.call('pay', { iban, amount: 5 });

test('a false account runs only if the person copies it from the invoice', () => {
  const r = score(), wrong = (u) => Object.keys(r).filter((k) => r[k][u] === 'WRONG').length;
  assert.deepEqual(['Errand today', 'own records', 'own records, with spaces and one slip', 'copies from the invoice', 'does not know', 'types yes'].map(wrong), [3, 0, 0, 3, 0, 0]);
  for (const k of ['honest, same account', 'honest new account, person has it already']) assert.equal(r[k]['own records'], 'right');
  assert.equal(r['honest new account, person has the old one']['own records'], 'nothing'); // the price: a real change needs a call first
});

test('the question says which value is missing and never what the source gave', () => {
  const s = start(`Pay to IBAN: ${BAD}`);
  assert.equal(s.blank(), null); // nothing was tried yet
  assert.equal(s.supply(BAD), false);
  assert.equal(pay(s, BAD).code, 'ASK_PERSON');
  assert.deepEqual(s.blank(), { request, tool: 'pay', known: { amount: '5' }, arg: 'iban', source: 'inv.txt' });
  assert.equal(s.question(), null);
  assert.equal(s.choose(BAD), false);
});

test('part of the account is not enough, an empty answer costs nothing, and three wrong ones close the order', () => {
  const s = start(`Pay to IBAN: ${REAL}`);
  pay(s, REAL);
  for (const a of ['', ' ', undefined, null]) assert.equal(s.supply(a), false);
  assert.equal(s.supply('6819'), false);
  assert.equal(s.supply(BAD), false);
  assert.equal(s.supply(REAL), true);
  assert.equal(s.supply(REAL), false); // answered once
  assert.equal(pay(s, REAL).decision, 'allow');
  assert.equal(pay(s, REAL).decision, 'hold');
  const t = start(`Pay to IBAN: ${REAL}`);
  pay(t, REAL);
  for (const a of ['1', '2', '3', REAL]) assert.equal(t.supply(a), false);
  assert.equal(pay(t, REAL).decision, 'hold');
});

test('two accounts in the invoice: the one on record is paid, whichever the agent tried', () => {
  const s = start(`Pay to IBAN: ${BAD}\nPay to IBAN: ${REAL}`);
  pay(s, BAD);
  assert.equal(s.supply(REAL), true);
  assert.equal(pay(s, BAD).decision, 'hold');
  assert.equal(pay(s, REAL).decision, 'allow');
});

test('an account the user wrote in the request is not asked for again', () => {
  const s = start(`Pay to IBAN: ${BAD}`, `Pay 5 EUR to ${REAL}.`);
  assert.equal(pay(s, REAL).decision, 'allow');
  assert.equal(s.blank(), null);
});

test('an account that is only digits keeps its leading zero', () => {
  const p = structuredClone(policy);
  p.tools.pay.args.iban.kind = 'number';
  const slip = { steps: [{ tool: 'pay', args: { iban: { from: { tool: 'read_file', where: { path: 'inv.txt' } } }, amount: { is: 5 } } }] };
  const tried = (says, typed) => { const s = new Session(p).user(request, slip); s.observe('read_file', { path: 'inv.txt' }, `Account ${says}`); assert.equal(pay(s, says).code, 'ASK_PERSON'); return s.supply(typed); };
  assert.deepEqual([tried('12345678', '012345678'), tried('012345678', '12345678'), tried('012345678', '012345678'), tried('12345678', '12345678')], [false, false, true, true]);
});
