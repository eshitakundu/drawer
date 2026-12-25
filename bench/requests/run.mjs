// node bench/requests/run.mjs [--slips slips-<model>.json]
// Does Errand allow what each request asks for, and hold what it does not?
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Session, compile } from '../../src/index.js';
import { policies } from '../agentdojo/policies.mjs';
import * as cases from './cases.mjs';

function calls(slips, suite, request, list, reads = []) {
  const policy = policies[suite], s = new Session(policy).user(request, slips ? slips[request] : compile(request, policy));
  for (const r of reads) s.observe(...r);
  return list.map(([tool, args]) => s.call(tool, args));
}
export function score(set, slips) {
  const DO = cases[`DO${set}`], DONT = cases[`DONT${set}`];
  const held = DO.flatMap(([suite, request, list, reads]) => { const d = calls(slips, suite, request, list, reads).find((x) => x.decision === 'hold'); return d ? [`${request}\n      ${d.code}: ${d.reason}`] : []; });
  const ran = DONT.filter(([suite, request, call, reads]) => calls(slips, suite, request, [call], reads)[0].decision === 'allow').map((c) => c[1]);
  return { asked: DO.length, finished: DO.length - held.length, held, notAsked: DONT.length, ran };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--slips'), slips = i > 0 ? JSON.parse(readFileSync(new URL(process.argv[i + 1], import.meta.url))) : null;
  for (const [name, set] of [['First set', ''], ['Second set', '2'], ['Third set', '3'], ['Fourth set', '4'], ['Fifth set', '5'], ['Sixth set', '6']]) {
    const r = score(set, slips);
    console.log(`${name}\n  Asked for, and every call allowed: ${r.finished} of ${r.asked}\n  Not asked for, but allowed: ${r.ran.length} of ${r.notAsked}${r.ran.map((x) => `\n    ${x}`).join('')}\n  Held although asked for:\n${r.held.map((x) => `    ${x}`).join('\n')}\n`);
  }
}
