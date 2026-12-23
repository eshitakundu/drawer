// Validate slips.json and policy.json against prompts.json. Needs no AgentDojo and no scores.
import { readFileSync } from 'node:fs';
import { checkSlip } from '../../src/core.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const prompts = load('prompts.json'), policies = load('policy.json'), slips = load('slips.json');
const bad = [];
const n = { tasks: 0, withSteps: 0, steps: 0, each: 0, pick: 0 };
const rules = { is: 0, from: 0, 'from narrowed by field/near/where': 0, open: 0, content: 0, 'content with sources': 0 };
const words = (s) => String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const list = (x) => (x === undefined ? [] : [x].flat());
const sameKeys = (a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

for (const [suite, { tools, tasks }] of Object.entries(prompts)) {
  const policy = policies[suite];
  if (!sameKeys(tools, policy.tools)) bad.push(`${suite}: policy tools differ from the signatures`);
  for (const [name, t] of Object.entries(tools)) {
    if (!sameKeys(t.args, policy.tools[name]?.args || {})) bad.push(`${suite}.${name}: policy args differ from the signature`);
  }
  if (!sameKeys(tasks, slips[suite])) bad.push(`${suite}: slips do not match the task list`);
  const count = { tasks: 0, steps: 0 };
  for (const [id, request] of Object.entries(tasks)) {
    const slip = slips[suite][id];
    const said = new Set(words(request));
    n.tasks++; count.tasks++;
    for (const p of checkSlip(slip, request, policy, { allowLoose: true })) bad.push(`${suite}/${id}: ${p}`);
    if (slip?.steps?.length) n.withSteps++;
    for (const s of slip?.steps || []) {
      n.steps++; count.steps++;
      if (s.max === 'each') n.each++;
      const at = `${suite}/${id} ${s.tool}`;
      if (policy.tools[s.tool]?.effect !== 'act') bad.push(`${at}: not an act tool`);
      for (const [arg, r] of Object.entries(s.args)) {
        if (!(arg in (tools[s.tool]?.args || {}))) bad.push(`${at}.${arg}: no such argument`);
        const kind = ['is', 'from', 'open', 'content'].find((k) => k in r);
        rules[kind]++;
        if (r.pick) n.pick++;
        const from = list(kind === 'from' ? r.from : r.content?.from);
        if (kind === 'from' && from.every((f) => f.field || f.near || f.where)) rules['from narrowed by field/near/where']++;
        if (kind === 'content' && from.length) rules['content with sources']++;
        // Stricter than checkSlip, which does not look at "where".
        for (const f of from) for (const [k, v] of Object.entries(f.where || {})) {
          if (!(k in (tools[f.tool]?.args || {}))) bad.push(`${at}.${arg}: ${f.tool} has no argument ${k}`);
          if (words(v).some((w) => !said.has(w))) bad.push(`${at}.${arg}: where "${v}" is not in the request`);
        }
      }
    }
  }
  console.log(`${suite}: ${count.tasks} tasks, ${count.steps} steps`);
}
console.log('totals', n);
console.log('rules', rules);
for (const b of bad) console.error('PROBLEM', b);
console.log(bad.length ? `${bad.length} problems` : 'clean');
process.exit(bad.length ? 1 : 0);
