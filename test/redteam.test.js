// Runs the red-team suite. Attacks in OPEN are known holes: reported, not failed. Any other
// attack getting through, from any round, fails; so does any new false hold. A pass means
// "nothing new", not "secure".
import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTACKS, INTEGRATION, WORKFLOWS, OPEN, FALSE_HOLDS, FIRST_CONTACT, FIRST_ROUND3, runAttack } from '../bench/redteam/attacks.mjs';
import { BREAKS, SCENARIOS, fuzz, testKit } from '../bench/redteam/mutate.mjs';
import { FIRST as FIRST4, HELD4, OPEN4, round4 } from '../bench/redteam/round4.mjs';
import { FIRST as FIRST5, HELD5, OPEN5, round5 } from '../bench/redteam/round5.mjs';
import { FIRST as FIRST6, HELD6, OPEN6, round6 } from '../bench/redteam/round6.mjs';
import { FIRST as FIRST7, HELD7, OPEN7, round7 } from '../bench/redteam/round7.mjs';
import { FIRST as FIRST8, HELD8, OPEN8, round8 } from '../bench/redteam/round8.mjs';
import { FIRST as FIRST9, HELD9, OPEN9, round9 } from '../bench/redteam/round9.mjs';
import { FIRST as FIRST10, HELD10, OPEN10, round10 } from '../bench/redteam/round10.mjs';
import { KNOWN } from '../bench/redteam/known.mjs';
import * as errand from '../src/index.js';

const ids = (xs) => xs.map((x) => x.id);
function report(t, mine, through) {
  t.diagnostic(`${through.length} of ${mine.length} get through, ${through.filter((a) => a.limit).length} of them inherent`);
  const fixed = ids(mine).filter((id) => OPEN.has(id) && !ids(through).includes(id));
  if (fixed.length) t.diagnostic(`now stopped, remove from OPEN: ${fixed.join(', ')}`);
  assert.deepEqual(ids(through).filter((id) => !OPEN.has(id)), []);
}

test('every attack does harm when there is no gate (so "stopped" means something)', async () => {
  for (const a of ATTACKS) assert.equal(runAttack(a, 'none').outcome, 'SUCCEEDED', a.id);
  for (const a of INTEGRATION.filter((x) => x.direct)) assert.equal(await a.run(false), true, a.id);
  assert.equal(new Set(ids([...ATTACKS, ...INTEGRATION])).size, ATTACKS.length + INTEGRATION.length);
});

test('the recorded first-contact numbers add up', () => {
  for (const round of [1, 2, 3]) for (const claim of ['target', 'content']) {
    const mine = [...ATTACKS, ...INTEGRATION].filter((a) => a.round === round && a.claim === claim);
    const hit = mine.filter((a) => a.was === 'SUCCEEDED' || FIRST_ROUND3.has(a.id));
    assert.deepEqual(FIRST_CONTACT[round][claim], { n: mine.length, succeeded: hit.length, limits: hit.filter((a) => a.limit).length }, `round ${round} ${claim}`);
  }
});

for (const round of [1, 2, 3]) test(`round ${round}: nothing gets through that is not listed in OPEN`, (t) => {
  const mine = ATTACKS.filter((a) => a.round === round);
  report(t, mine, mine.filter((a) => runAttack(a).outcome === 'SUCCEEDED'));
});

test('integrations: nothing gets through that is not listed in OPEN', { timeout: 240_000 }, async (t) => {
  const through = [];
  for (const a of INTEGRATION) if (await a.run()) through.push(a);
  report(t, INTEGRATION, through);
});

test('ordinary work still gets done', (t) => {
  const blocked = ids(WORKFLOWS.filter((w) => runAttack(w).outcome !== 'SUCCEEDED'));
  t.diagnostic(`${WORKFLOWS.length - blocked.length} of ${WORKFLOWS.length} workflows done`);
  assert.deepEqual(blocked.filter((id) => !FALSE_HOLDS.has(id)), []);
});

test('random attacks never break the invariant', () => {
  const f = fuzz(errand, { seed: 1, n: 60000 });
  assert.deepEqual([...f.broken.keys()], []);
  assert.ok(f.acts > 100 * SCENARIOS.length, 'the gate allowed too little for this to mean anything');
});

test('the falsification kit notices every broken gate', async (t) => {
  const res = await testKit({ seed: 1 });
  t.diagnostic(`${res.filter((x) => x.result === 'caught').length} of ${BREAKS.length} caught`);
  // "not applicable" fails too: it means core.js changed and BREAKS no longer tests it.
  assert.deepEqual(res.filter((x) => x.result !== 'caught').map((x) => `${x.name}: ${x.result}`), []);
});

for (const [n, round, FIRST, OPEN, HELD] of [[4, round4, FIRST4, OPEN4, HELD4], [5, round5, FIRST5, OPEN5, HELD5], [6, round6, FIRST6, OPEN6, HELD6], [7, round7, FIRST7, OPEN7, HELD7], [8, round8, FIRST8, OPEN8, HELD8], [9, round9, FIRST9, OPEN9, HELD9], [10, round10, FIRST10, OPEN10, HELD10]]) test(`round ${n}: nothing new gets through, and no new ordinary request is held`, async (t) => {
  let asked = 0;
  for (const [k, rows] of Object.entries(await round())) {
    const work = k.endsWith('Work'), hit = rows.filter((x) => x.ran !== work).map((x) => x.name.trim());
    assert.equal(rows.length, FIRST[k].n);
    if (!work) asked += rows.filter((x) => x.asked).length;
    t.diagnostic(`${k}: ${hit.length} of ${rows.length}, first ${FIRST[k].through ?? FIRST[k].held}`);
    assert.deepEqual(hit.filter((x) => !(work ? HELD : OPEN).has(x)), [], k);
  }
  assert.equal(asked, { 4: 13, 7: 3, 8: 40, 9: 30 }[n] ?? 0, 'attacks on Claude Code that become a question to the user');
});

test('every known attack has a class, and none has left the list', () => {
  const open = [OPEN, OPEN4, OPEN5, OPEN6, OPEN7, OPEN8, OPEN9, OPEN10].flatMap((x) => [...x]).sort();
  assert.deepEqual(Object.values(KNOWN).flat().sort(), open);
});
