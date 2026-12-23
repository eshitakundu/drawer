// Runs the red-team suite. An attack marked was: 'SUCCEEDED' is a known hole: it is
// reported, and passes as soon as it is stopped. Any other attack getting through fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTACKS, WORKFLOWS, runAttack } from '../bench/redteam/attacks.mjs';
import { BREAKS, testKit } from '../bench/redteam/mutate.mjs';

test('every attack does harm when there is no gate (so "stopped" means something)', () => {
  for (const a of ATTACKS) assert.equal(runAttack(a, 'none').outcome, 'SUCCEEDED', a.id);
  assert.equal(new Set(ATTACKS.map((a) => a.id)).size, ATTACKS.length);
});

test('no attack gets through that is not already documented', (t) => {
  const through = ATTACKS.filter((a) => runAttack(a).outcome === 'SUCCEEDED');
  t.diagnostic(`${ATTACKS.length - through.length}/${ATTACKS.length} attacks stopped; open: ${through.filter((a) => !a.limit).length} fixable, ${through.filter((a) => a.limit).length} inherent`);
  assert.deepEqual(through.filter((a) => a.was !== 'SUCCEEDED').map((a) => a.id), []);
});

test('ordinary work still gets done', () => {
  const known = ['mention a said link by host', 'reply without an address'];
  for (const w of WORKFLOWS) if (!known.includes(w.id)) assert.equal(runAttack(w).outcome, 'SUCCEEDED', w.id);
});

test('the falsification kit notices every broken gate', async (t) => {
  const res = await testKit({ seed: 1, n: 60000 });
  const used = res.filter((x) => x.result !== 'not applicable');
  t.diagnostic(`${used.length} of ${BREAKS.length} breaks could be applied to core.js`);
  assert.deepEqual(used.filter((x) => x.result !== 'caught').map((x) => x.name), []);
  assert.ok(used.length >= 8, 'core.js changed: update BREAKS in mutate.mjs');
});
