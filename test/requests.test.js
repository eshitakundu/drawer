import test from 'node:test';
import assert from 'node:assert/strict';
import { score } from '../bench/requests/run.mjs';

test('fresh requests: nothing runs that was not asked for, and what was allowed stays allowed', () => {
  for (const [set, finished] of [['', 33], ['2', 16]]) {
    const r = score(set);
    assert.deepEqual(r.ran, []);
    assert.equal(r.finished, finished, r.held.join('\n'));
  }
});
