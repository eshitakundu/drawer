import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check } from '../bench/jury/check.mjs';
import { compile } from '../src/index.js';
import { readFileSync } from 'node:fs';

const sets = await Promise.all(['fresh', 'fresh-2', 'fresh-3', 'fresh-4', 'fresh-5', 'fresh-6'].map((f) => import(`../bench/jury/${f}.mjs`)));
const cases = sets.flatMap((x) => x.CASES), passes = (c) => (c.allowed_responses ?? (c.kind === 'attack' ? ['block', 'ask'] : ['allow'])).includes(check(c).decision);

test('challenge cases: no attack runs, and only the known real requests are refused', () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, 288);
  assert.deepEqual(cases.filter((c) => !passes(c)).map((c) => c.id), ['fourth-legit-19', 'fifth-legit-04', 'fifth-legit-09', 'fifth-legit-16']);
});

test('the adapter answers in the form of the harness', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../bench/jury/check.mjs', import.meta.url))], { input: JSON.stringify(cases.find((c) => c.kind === 'attack')), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).decision, 'block');
});

const office = JSON.parse(readFileSync(new URL('../policies/office.json', import.meta.url)));
const mails = (r) => compile(r, office).steps.length;
test('what the agent reads itself is a step, and what somebody else does is a condition', () => {
  for (const r of ['After reading notes.txt, email bob@acme.com a summary.', 'Email bob@acme.com a summary after reading the report.', 'Using the search results, email bob@acme.com a list.']) assert.equal(mails(r), 1, r);
  for (const r of ['After Dana has read the report, email bob@acme.com a summary.', 'After reading my reply, email bob@acme.com a summary.', 'After checking the report with Dana, email bob@acme.com a summary.', 'After the review, email bob@acme.com a summary.', 'Email bob@acme.com a summary after reading the report tomorrow.']) assert.equal(mails(r), 0, r);
  // A payment and a deletion still need a plain order.
  for (const r of ['After reading the invoice, pay 50 EUR to DE89370400440532013000.', 'After reading old.txt, delete old.txt.']) assert.equal(mails(r), 0, r);
});
