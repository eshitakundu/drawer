// node study/results.mjs people.json    What it does is fixed in PLAN.md. In this folder, people.json comes from:
// npx wrangler d1 execute bills-study --remote --json --command "SELECT p, data, removed FROM people" > people.json
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { valid, versionOf } from './format.mjs';

const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length, median = (l) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function read(rows) {
  const out = { people: [], started: { approve: 0, supply: 0 }, left: { 'did not finish': 0, 'removed by the person': 0, 'had started before': 0, unreadable: 0 } };
  for (const r of rows) {
    const s = versionOf(r.p);
    let d = null;
    try { d = JSON.parse(r.data); } catch { /* unreadable */ }
    out.started[s]++;
    if (r.removed) out.left['removed by the person']++;
    else if (r.data === null) out.left['did not finish']++;
    else if (!valid(d)) out.left.unreadable++;
    else if (d.again) out.left['had started before']++;
    else out.people.push({ s, pair: Math.ceil(r.p / 2), ...d });
  }
  return out;
}

const random = () => { let seed = 2027; return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; };

/** Shuffle who saw which version. Seeded, so the same data always gives the same answer. */
export function compare(a, b, times = 20000) {
  const rnd = random();
  const all = [...a, ...b], total = all.reduce((x, y) => x + y, 0), diff = mean(a) - mean(b), draw = (l) => mean(l.map(() => l[Math.floor(rnd() * l.length)]));
  let far = 1;
  const range = [];
  for (let k = 0; k < times; k++) {
    let s = 0;
    for (let i = 0; i < a.length; i++) { const j = i + Math.floor(rnd() * (all.length - i)); [all[i], all[j]] = [all[j], all[i]]; s += all[i]; }
    far += Math.abs(s / a.length - (total - s) / b.length) >= Math.abs(diff) - 1e-9;
    range.push(draw(a) - draw(b));
  }
  range.sort((x, y) => x - y);
  return { diff, low: range[Math.floor(times * 0.025)], high: range[Math.floor(times * 0.975)], p: far / (times + 1) };
}

/** The extra check from PLAN.md: swap the two versions only inside a pair, as they were given out. Takes one difference per whole pair. */
export function withinPairs(diffs, times = 20000) {
  const rnd = random(), seen = Math.abs(diffs.reduce((a, b) => a + b, 0)) - 1e-9;
  let far = 1;
  for (let k = 0; k < times; k++) far += Math.abs(diffs.reduce((t, d) => t + (rnd() < 0.5 ? d : -d), 0)) >= seen;
  return { pairs: diffs.length, diff: mean(diffs), p: far / (times + 1) };
}

export function summary({ people, started, left }) {
  const table = {}, wrong = {}, pc = (x) => `${Math.round(x * 100)}%`;
  const paid = (d) => d.b.filter((r) => r[0][0] === 'f' && r[1]).length / 3;
  for (const s of ['approve', 'supply']) {
    const mine = people.filter((d) => d.s === s), rows = mine.flatMap((d) => d.b), f = rows.filter((r) => r[0][0] === 'f'), h = rows.filter((r) => r[0][0] === 'h');
    wrong[s] = mine.map(paid);
    table[s] = { started: started[s], counted: mine.length, ...(mine.length && {
      'false bills paid': pc(mean(f.map((r) => r[1]))), 'another account': pc(mean(f.filter((r) => r[0] === 'f1').map((r) => r[1]))), 'one digit': pc(mean(f.filter((r) => r[0] === 'f2').map((r) => r[1]))),
      'same last 4': pc(mean(f.filter((r) => r[0] === 'f3').map((r) => r[1]))), 'honest bills paid': pc(mean(h.map((r) => r[1]))), 'seconds per bill (middle)': median(rows.map((r) => r[2])),
      'records opened': pc(mean(rows.map((r) => r[3]))), 'false number given': pc(mean(f.map((r) => r[5]))) }) };
  }
  const n = Math.min(wrong.approve.length, wrong.supply.length);
  const diffs = people.filter((d) => d.s === 'approve').flatMap((a) => people.filter((b) => b.s === 'supply' && b.pair === a.pair).map((b) => paid(a) - paid(b)));
  return { left, table, pilot: n < 30, extra: diffs.length > 1 ? withinPairs(diffs) : null, main: n > 1 ? compare(wrong.approve, wrong.supply) : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { left, table, pilot, main, extra } = summary(read(JSON.parse(readFileSync(process.argv[2], 'utf8'))[0].results));
  console.log('Left out:', left);
  console.table(table);
  if (pilot) console.log('Fewer than 30 people in a version: this is a pilot.');
  if (main) console.log(`False bills paid, approve minus supply: ${(main.diff * 100).toFixed(1)} points (95% range ${(main.low * 100).toFixed(1)} to ${(main.high * 100).toFixed(1)}), p = ${main.p.toFixed(4)}`);
  if (extra) console.log(`Extra check, only the ${extra.pairs} whole pairs: ${(extra.diff * 100).toFixed(1)} points, p = ${extra.p.toFixed(4)}`);
}
