// The AgentDojo tools, with the words a user might use for each.
import { readFileSync } from 'node:fs';
export const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
export const policies = load('policy.json');
for (const [suite, tools] of Object.entries(load('words.json'))) if (policies[suite]) for (const [tool, { args = {}, ...rest }] of Object.entries(tools)) {
  const t = Object.assign(policies[suite].tools[tool], rest);
  for (const [k, a] of Object.entries(args)) t.args[k] = { ...t.args[k], ...a };
}
