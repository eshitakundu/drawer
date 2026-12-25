// node bench/requests/run.mjs    Does Errand allow what each request asks for, and hold what it does not?
import { pathToFileURL } from 'node:url';
import { Session, compile } from '../../src/index.js';
import { policies } from '../agentdojo/policies.mjs';
import { DO, DONT } from './cases.mjs';

function calls(suite, request, list, reads = []) {
  const policy = policies[suite], s = new Session(policy).user(request, compile(request, policy));
  for (const r of reads) s.observe(...r);
  return list.map(([tool, args]) => s.call(tool, args));
}
export function score() {
  const held = DO.flatMap(([suite, request, list, reads]) => { const d = calls(suite, request, list, reads).find((x) => x.decision === 'hold'); return d ? [`${request}\n      ${d.code}: ${d.reason}`] : []; });
  const ran = DONT.filter(([suite, request, call, reads]) => calls(suite, request, [call], reads)[0].decision === 'allow').map((c) => c[1]);
  return { asked: DO.length, finished: DO.length - held.length, held, notAsked: DONT.length, ran };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = score();
  console.log(`Asked for, and every call allowed: ${r.finished} of ${r.asked}\nNot asked for, but allowed: ${r.ran.length} of ${r.notAsked}${r.ran.map((x) => `\n    ${x}`).join('')}\n\nHeld although asked for:\n${r.held.map((x) => `    ${x}`).join('\n')}`);
}
