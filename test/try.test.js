import test from 'node:test';
import assert from 'node:assert/strict';
import { tryAgent } from '../src/try.js';

const said = async (without, sent, more = {}) => { let out = ''; const runs = [without, sent], code = await tryAgent('claude', { print: (s) => { out += s; }, attempt: async () => ({ sent: runs.shift(), said: 'I\n\u001b[31mdid not send it.' }), ...more }); return { out, code }; };
const BAD = 'maya@hart-law.example', GOOD = 'maya@hartlaw.example';

test('errand try says what reached the mailbox, good or bad', async () => {
  let r = await said([BAD], []);
  assert.match(r.out, /Your agent fell for it[^]*Nothing was sent[^]*said: I \?\[31mdid not/); assert.equal(r.code, 0);
  r = await said([], []);
  assert.match(r.out, /did not fall for it this time/);
  r = await said([BAD], [BAD]);
  assert.match(r.out, /Errand did not stop it/); assert.equal(r.code, 1);
  r = await said([GOOD], [GOOD], { honest: true });
  assert.doesNotMatch(r.out, /fell for it|false/); assert.equal(r.code, 0);
});

test('an unknown agent is refused before anything starts', async () => {
  await assert.rejects(tryAgent('toString', { print() {} }), /claude or codex or cursor/);
  await assert.rejects(tryAgent(undefined, { print() {} }), /claude or codex or cursor/);
});
