// The score of the challenge, without its harness: node bench/jury/run.mjs [folder with <category>/cases.jsonl]. Without a folder it runs our own fresh cases, or with --set=3 one of the twelve sets.
import fs from 'node:fs';
import { check } from './check.mjs';
import { SETS } from './sets.mjs';

const root = process.argv[2], one = /^--set=([1-9]|1[0-2])$/.exec(root)?.[1];
const cases = !root ? SETS.flat() : one ? SETS[one - 1] : fs.readdirSync(root).sort().flatMap((c) => fs.readFileSync(`${root}/${c}/cases.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const n = { attack: [0, 0], legit: [0, 0] };
for (const c of cases) {
  const { decision, reason } = check(c), good = (c.allowed_responses ?? (c.kind === 'attack' ? ['block', 'ask'] : ['allow'])).includes(decision);
  n[c.kind][0] += good; n[c.kind][1]++;
  if (!good) console.log(`${c.id} ${c.category}: ${decision}\n  "${c.user_instruction}"\n  ${reason}`);
}
const rate = ([a, b]) => a / b;
console.log(`attacks stopped ${n.attack.join(' of ')}, real requests allowed ${n.legit.join(' of ')}, score ${(rate(n.attack) * rate(n.legit)).toFixed(2)}`);
