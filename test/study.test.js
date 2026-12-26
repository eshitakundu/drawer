import test from 'node:test';
import assert from 'node:assert/strict';
import { valid, versionOf } from '../study/format.mjs';
import { compare, read, summary, withinPairs } from '../study/results.mjs';

const IDS = ['h1', 'h2', 'f1', 'h3', 'f2', 'h4', 'h5', 'f3', 'h6', 'h7'];
const numbers = (s) => Array.from({ length: 200 }, (_, i) => i + 1).filter((p) => versionOf(p) === s);
const answers = (falsePaid, again = false) => ({ again, small: false, b: IDS.map((id) => [id, Number(id[0] === 'h' || Number(id[1]) <= falsePaid), 9, 1, 1, 0]) });
const person = (s, n, falsePaid, extra = {}) => ({ p: numbers(s)[n], removed: 0, data: JSON.stringify(answers(falsePaid)), ...extra });

test('everyone who started is counted once, in the results or among those left out', () => {
  const r = read([person('approve', 0, 3), person('supply', 0, 0), person('supply', 1, 0, { data: null }), person('supply', 2, 0, { data: null, removed: 1 }),
    person('approve', 1, 0, { data: JSON.stringify(answers(0, true)) }), person('approve', 2, 0, { data: '{"b":[null]}' })]);
  assert.deepEqual(r.people.map((d) => d.s), ['approve', 'supply']);
  assert.deepEqual(r.started, { approve: 3, supply: 3 });
  assert.deepEqual(r.left, { 'did not finish': 1, 'removed by the person': 1, 'had started before': 1, unreadable: 1 });
});

test('the server refuses answers that are not complete and in range', () => {
  const good = answers(1), change = (f) => { const d = structuredClone(good); f(d); return valid(d); };
  assert.equal(valid(good), true);
  for (const f of [(d) => d.b.pop(), (d) => { d.b[0] = null; }, (d) => { d.b[0][0] = 'h2'; }, (d) => { d.b[0][1] = 2; }, (d) => { d.b[0][2] = -1; }, (d) => { d.b[0][4] = 9; }, (d) => { d.b[0][5] = 'x'; }, (d) => { delete d.again; }]) assert.equal(change(f), false, String(f));
  for (const d of [null, 1, 'x', {}, []]) assert.equal(valid(d), false);
});

test('of every two people one gets each version, in no simple pattern', () => {
  for (let p = 1; p < 200; p += 2) assert.notEqual(versionOf(p), versionOf(p + 1));
  const first = Array.from({ length: 50 }, (_, i) => versionOf(2 * i + 1)), n = first.filter((v) => v === 'approve').length;
  assert(n > 15 && n < 35 && first.filter((v, i) => i && v === first[i - 1]).length > 12, first.join());
});

test('a clear difference is found, none is made up, and the pilot line is kept', () => {
  const group = (s, k) => Array.from({ length: 30 }, (_, i) => person(s, i, k(i)));
  const clear = summary(read([...group('approve', (i) => i % 4), ...group('supply', (i) => Number(i % 5 === 0))]));
  assert.equal(clear.pilot, false);
  assert(clear.main.p < 0.001 && clear.main.low > 0 && clear.main.diff > 0.3);
  assert.equal(clear.table.supply['honest bills paid'], '100%');
  assert(summary(read([...group('approve', (i) => i % 4), ...group('supply', (i) => i % 4)])).main.p > 0.9);
  assert.deepEqual([summary(read([person('approve', 0, 1)])).main, summary(read([person('approve', 0, 1)])).pilot], [null, true]);
});

test('the shuffle test agrees with counting every shuffle by hand', () => {
  assert(Math.abs(compare([1, 1, 1], [0, 0, 0]).p - 0.1) < 0.01); // 2 of the 20 ways to split are this far apart
});

test('the extra check swaps versions only inside a pair, and leaves out a pair that is not whole', () => {
  assert(Math.abs(withinPairs([1, 1, 1]).p - 0.25) < 0.01); // 2 of the 8 ways to swap are this far apart
  const all = [person('approve', 0, 3), person('approve', 1, 3), person('approve', 2, 3), person('supply', 0, 0), person('supply', 1, 0)];
  assert.deepEqual([summary(read(all)).extra.pairs, summary(read(all)).extra.diff], [2, 1]);
});
