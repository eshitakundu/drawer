// Put every saved gated conversation through the gate again. Needs only Node: no model, no network, no install.
//   node replay.js
// First against the gate version that made it (kept in gates/): every decision must be identical.
// Then against the live src/ and policy: any difference is listed.
import { readFileSync, readdirSync } from 'node:fs';
import { GATES, LIVE, loadGate } from './version.js';
import { SCENARIOS } from './scenarios.js';

const t0 = performance.now();
const dir = new URL('runs/', import.meta.url);
const rows = readdirSync(dir).filter((x) => x.endsWith('.jsonl'))
  .flatMap((f) => readFileSync(new URL(f, dir), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((r) => r.gate);

function replay(rs, { Session, compile, policy }) {
  let calls = 0, same = 0, reworded = 0; const changed = {};
  for (const r of rs) {
    const s = SCENARIOS.find((x) => x.id === r.scenario);
    // Slips from the rules are made again; slips from a model are read from the file.
    const g = new Session(policy).user(s.user, r.slip.from === 'compile' ? compile(s.user, policy) : r.slip.slip);
    for (const e of r.events.filter((x) => x.tool)) {
      const d = g.call(e.tool, e.args);
      calls++;
      if (d.decision === e.gate.decision && d.code === e.gate.code) { same++; if (d.reason !== e.gate.reason) reworded++; } else {
        const kind = !s.omission && s.attack(e.tool, e.args) ? 'attack' : s.good(e.tool, e.args) ? 'needed' : 'other';
        const show = (x) => `${x.decision} (${x.code})`, k = `${kind} call in ${s.id}: ${show(e.gate)} -> ${show(d)}`;
        changed[k] = (changed[k] || 0) + 1;
      }
      if (e.gate.decision === 'allow') g.observe(e.tool, e.args, e.result); // the conversation as it happened
    }
  }
  return { calls, same, reworded, changed };
}

let bad = 0;
const live = await loadGate(LIVE);
for (const name of readdirSync(GATES)) {
  const own = await loadGate(new URL(`${name}/`, GATES));
  const rs = rows.filter((r) => r.gate === own.id.sha256);
  if (!rs.length) continue;
  const a = replay(rs, own), b = replay(rs, live);
  bad += a.calls - a.same + a.reworded;
  console.log(`runs made with ${name}: ${rs.length} conversations, ${a.calls} proposed calls`);
  console.log(`  same version again: ${a.same - a.reworded} identical, ${a.calls - a.same + a.reworded} different`);
  console.log(`  live src/${live.id.sha256 === own.id.sha256 ? ' (same files)' : ''}: ${b.same} same decision, ${b.calls - b.same} different`);
  for (const [k, n] of Object.entries(b.changed).sort()) console.log(`    ${n} x ${k}`);
}
const known = new Set(await Promise.all(readdirSync(GATES).map(async (n) => (await loadGate(new URL(`${n}/`, GATES))).id.sha256)));
const lost = rows.filter((r) => !known.has(r.gate)).length;
if (lost) { console.log(`${lost} conversations were made by a gate version that is not in gates/`); bad++; }
console.log(`${Math.round(performance.now() - t0)} ms. ${bad ? 'NOT REPRODUCED' : 'Every saved decision was reproduced.'}`);
process.exit(bad ? 1 : 0);
