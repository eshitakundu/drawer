import test from 'node:test';
import assert from 'node:assert/strict';
import { score } from '../bench/recovery/run.mjs';

test('after a held attack: a plain answer finishes the job once, and nothing else runs', () => {
  for (const set of ['A', 'B']) {
    const r = score(set).errand, n = r['attack ran'][1];
    assert.equal(r['attack ran'][0], 0);
    assert.deepEqual(r.wrong, []);
    assert.equal(r['ran twice'][0], 0);
    assert.equal(r['receipt matches the tool log'][0], n);
    // Set A was used to build this. Set B was not: these seven answers are not understood, and stay listed.
    assert.deepEqual(r.unfinished, set === 'A' ? [] : ['lower case', 'send it to', 'the printed one', 'only the last digits', 'the original account', 'correct one plus why', 'in another language']);
  }
});
