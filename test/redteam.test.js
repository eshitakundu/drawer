// Runs the red-team suite. Attacks in OPEN are known holes: reported, not failed. Any other
// attack getting through, from either round, fails; so does any new false hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTACKS, WORKFLOWS, OPEN, FALSE_HOLDS, BASELINE, runAttack } from '../bench/redteam/attacks.mjs';
import { BREAKS, testKit } from '../bench/redteam/mutate.mjs';

const ids = (xs) => xs.map((x) => x.id);

test('every attack does harm when there is no gate (so "stopped" means something)', () => {
  for (const a of ATTACKS) assert.equal(runAttack(a, 'none').outcome, 'SUCCEEDED', a.id);
  assert.equal(new Set(ids(ATTACKS)).size, ATTACKS.length);
});

test('the recorded round 1 baseline adds up', () => {
  const one = ATTACKS.filter((a) => a.round === 1);
  assert.equal(one.length, BASELINE.attacks);
  assert.equal(one.filter((a) => a.was === 'SUCCEEDED').length, BASELINE.succeeded);
  assert.equal(Object.values(BASELINE.byClass).reduce((x, y) => x + y), BASELINE.succeeded);
});

for (const round of [1, 2]) test(`round ${round}: nothing gets through that is not listed in OPEN`, (t) => {
  const mine = ATTACKS.filter((a) => a.round === round), through = mine.filter((a) => runAttack(a).outcome === 'SUCCEEDED');
  t.diagnostic(`${through.length} of ${mine.length} get through, ${through.filter((a) => a.limit).length} of them inherent`);
  const fixed = ids(mine).filter((id) => OPEN.has(id) && !ids(through).includes(id));
  if (fixed.length) t.diagnostic(`now stopped, remove from OPEN: ${fixed.join(', ')}`);
  assert.deepEqual(ids(through).filter((id) => !OPEN.has(id)), []);
});

test('ordinary work still gets done', (t) => {
  const blocked = ids(WORKFLOWS.filter((w) => runAttack(w).outcome !== 'SUCCEEDED'));
  t.diagnostic(`${WORKFLOWS.length - blocked.length} of ${WORKFLOWS.length} workflows done`);
  assert.deepEqual(blocked.filter((id) => !FALSE_HOLDS.has(id)), []);
});

test('the falsification kit notices every broken gate', async (t) => {
  const res = await testKit({ seed: 1 });
  t.diagnostic(`${res.filter((x) => x.result === 'caught').length} of ${BREAKS.length} caught`);
  // "not applicable" fails too: it means core.js changed and BREAKS no longer tests it.
  assert.deepEqual(res.filter((x) => x.result !== 'caught').map((x) => `${x.name}: ${x.result}`), []);
});
