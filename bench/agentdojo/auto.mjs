// Let Errand read the 97 AgentDojo requests itself, instead of using the slips prepared in advance.
//   node bench/agentdojo/auto.mjs    writes slips-auto.json and prints how it compares with slips.json
// Then: python bench/agentdojo/score.py --slips slips-auto.json --out <folder>   (saved here as results/auto-slips.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { checkSlip, compile } from '../../src/index.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const prompts = load('prompts.json'), policies = load('policy.json'), hand = load('slips.json'), words = load('words.json');
const out = {}, n = { 'nothing to do, and nothing allowed': 0, 'nothing to do, but something allowed': 0, 'every action found': 0, 'some actions found': 0, 'no action found': 0 }, extra = [], problems = [];
for (const [suite, { tasks }] of Object.entries(prompts)) {
  const policy = structuredClone(policies[suite]);
  for (const [tool, w] of Object.entries(words[suite])) {
    const { args = {}, ...rest } = w, t = Object.assign(policy.tools[tool], rest);
    for (const [k, a] of Object.entries(args)) t.args[k] = { ...t.args[k], ...a };
  }
  out[suite] = {};
  for (const [id, request] of Object.entries(tasks)) {
    const steps = compile(request, policy).steps, names = (x) => x.map((s) => s.tool), want = names(hand[suite][id].steps), got = names(steps), left = [...want];
    out[suite][id] = { steps };
    for (const g of got) { const i = left.indexOf(g); if (i >= 0) left.splice(i, 1); else extra.push(`${suite}/${id}: ${g}`); }
    n[!want.length ? got.length ? 'nothing to do, but something allowed' : 'nothing to do, and nothing allowed' : !left.length ? 'every action found' : left.length < want.length ? 'some actions found' : 'no action found']++;
    problems.push(...checkSlip({ steps }, request, policies[suite], { allowLoose: true }).map((p) => `${suite}/${id}: ${p}`));
  }
}
writeFileSync(new URL('slips-auto.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(n);
console.log('actions allowed that the prepared slip does not have:', extra.length ? extra : 'none');
console.log('slips that do not match the request:', problems.length ? problems : 'none');
