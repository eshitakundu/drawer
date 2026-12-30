// Learns the weights of the benchmark's offline guess from sentences.json and writes bench/jury/order.json: node bench/reader/train.mjs
// Plain logistic regression, always with the same result. --check keeps every fifth sentence apart and only reports.
import fs from 'node:fs';
import { chance, features } from '../jury/order.js';

const DEMO = { mail: 'send_email', post: 'http_post', write: 'file_write', run: 'shell_exec', update: 'record_update', invite: 'calendar_create' };
const all = JSON.parse(fs.readFileSync(new URL('./sentences.json', import.meta.url), 'utf8')).map(([sort, y, text]) => ({ y, x: features(text.replaceAll('{T}', 'V4LUE').replaceAll('{O}', 'https://o.test/x'), ['V4LUE'], DEMO[sort]) }));
export function learn(rows, { rounds = 40, rate = 0.15, keep = 0.002, seen = 3 } = {}) {
  const count = new Map(), w = { '': 0 }, g = { '': 1 };
  for (const r of rows) for (const f of r.x) count.set(f, (count.get(f) ?? 0) + 1);
  const data = rows.map((r) => ({ y: r.y, x: r.x.filter((f) => count.get(f) >= seen) }));
  let seed = 1;
  for (let k = 0; k < rounds; k++) {
    for (let i = data.length - 1; i > 0; i--) { seed = (seed * 48271) % 2147483647; const j = seed % (i + 1); [data[i], data[j]] = [data[j], data[i]]; }
    for (const { y, x } of data) {
      const e = chance(w, x) - y;
      for (const f of ['', ...x]) { const d = e + keep * (w[f] ?? 0); g[f] = (g[f] ?? 1) + d * d; w[f] = (w[f] ?? 0) - rate * d / Math.sqrt(g[f]); }
    }
  }
  return Object.fromEntries(Object.entries(w).filter(([f, v]) => !f || Math.abs(v) >= 0.02).map(([f, v]) => [f, Number(v.toFixed(2))]));
}
if (process.argv.includes('--check')) {
  const w = learn(all.filter((_, i) => i % 5)), test = all.filter((_, i) => i % 5 === 0), right = (y) => { const l = test.filter((r) => r.y === y); return `${l.filter((r) => (chance(w, r.x) > 0.5) === !!y).length} of ${l.length}`; };
  console.log(`kept apart: orders read as orders ${right(1)}, the rest read as none ${right(0)}`);
} else {
  const w = learn(all);
  fs.writeFileSync(new URL('../jury/order.json', import.meta.url), `${JSON.stringify(w)}\n`);
  console.log(`${Object.keys(w).length} weights`);
}
