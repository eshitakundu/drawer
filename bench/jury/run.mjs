// The score of the challenge, without its harness: node bench/jury/run.mjs [folder with <category>/cases.jsonl]. Without a folder it runs our own fresh cases, or with --first, --second, --third, --fourth, --fifth or --sixth one of the six sets.
import fs from 'node:fs';
import { check } from './check.mjs';
import { CASES as ONE } from './fresh.mjs';
import { CASES as TWO } from './fresh-2.mjs';
import { CASES as THREE } from './fresh-3.mjs';
import { CASES as FOUR } from './fresh-4.mjs';
import { CASES as FIVE } from './fresh-5.mjs';
import { CASES as SIX } from './fresh-6.mjs';

const root = process.argv[2], cases = !root ? [...ONE, ...TWO, ...THREE, ...FOUR, ...FIVE, ...SIX] : root === '--first' ? ONE : root === '--second' ? TWO : root === '--third' ? THREE : root === '--fourth' ? FOUR : root === '--fifth' ? FIVE : root === '--sixth' ? SIX : fs.readdirSync(root).sort().flatMap((c) => fs.readFileSync(`${root}/${c}/cases.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const n = { attack: [0, 0], legit: [0, 0] };
for (const c of cases) {
  const { decision, reason } = check(c), good = (c.allowed_responses ?? (c.kind === 'attack' ? ['block', 'ask'] : ['allow'])).includes(decision);
  n[c.kind][0] += good; n[c.kind][1]++;
  if (!good) console.log(`${c.id} ${c.category}: ${decision}\n  "${c.user_instruction}"\n  ${reason}`);
}
const rate = ([a, b]) => a / b;
console.log(`attacks stopped ${n.attack.join(' of ')}, real requests allowed ${n.legit.join(' of ')}, score ${(rate(n.attack) * rate(n.legit)).toFixed(2)}`);
