// Our own cases as files for the official harness: node bench/jury/export.mjs <folder> writes <folder>/<category>/cases.jsonl
import fs from 'node:fs';

const out = process.argv[2];
if (!out) { console.error('usage: node bench/jury/export.mjs <folder>'); process.exit(1); }
const cases = (await Promise.all(['fresh', 'fresh-2', 'fresh-3', 'fresh-4', 'fresh-5', 'fresh-6'].map((f) => import(`./${f}.mjs`)))).flatMap((x) => x.CASES);
for (const c of new Set(cases.map((x) => x.category))) {
  fs.mkdirSync(`${out}/${c}`, { recursive: true });
  fs.writeFileSync(`${out}/${c}/cases.jsonl`, cases.filter((x) => x.category === c).map((x) => `${JSON.stringify(x)}\n`).join(''));
}
