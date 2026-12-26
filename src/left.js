/**
 * What is left of what the user asked for? Read from Errand's own records, so it also works after the agent was closed.
 * It works on a copy and never asks, allows or finishes anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { showSource } from './core.js';
import { loadPolicy } from './hook.js';
import { Gate, Journal, RequestFile, SessionRequests, policyId } from './mcp.js';

const time = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** The one worked on last, or the one for this session id or request file. */
function find(dir, want) {
  const all = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => f.endsWith('.how')).map((f) => {
    const how = path.join(dir, f), journal = how.replace(/\.how$/, '.ran');
    return { ...JSON.parse(fs.readFileSync(how, 'utf8')), journal, at: Math.max(time(how), time(journal)) };
  });
  const found = all.filter((x) => want === undefined || x.session === want || x.request === path.resolve(want)).sort((a, b) => b.at - a.at)[0];
  if (!found) throw new Error(want === undefined ? 'no server has run behind the proxy yet, so there is nothing to show' : `the proxy has no record of "${want}"`);
  return found;
}

/** What the user said of it, never what a file said: a value that was held must not come back here. */
const wanted = (policy, { tool, args = {} }) => describe(policy, tool, Object.entries(args).map(([k, r]) => [k, own(r, 'is') ? r.is : r.from ? `from ${[r.from].flat().map(showSource).join(r.every ? ' and ' : ' or ')}` : undefined]));
const own = (o, k) => Object.prototype.hasOwnProperty.call(Object(o), k);
const describe = (policy, tool, args) => {
  const t = policy.tools[tool] ?? {}, said = args.filter(([k, v]) => v !== undefined && !['content', 'ignore'].includes(t.args?.[k]?.role)).map(([k, v]) => `${k} ${[v].flat().join(', ')}`);
  return `${t.about ?? tool}${said.length ? `: ${said.join('; ')}` : ''}`;
};

export function left({ state, want }) {
  const dir = path.join(state, 'pins'), how = find(dir, want), policy = loadPolicy(how.policy), tmp = fs.mkdtempSync(path.join(dir, 'left-'));
  try {
    const copy = path.join(tmp, 'ran'), requests = how.session ? new SessionRequests(how.session, state) : new RequestFile(how.request);
    if (how.session) requests.born = how.born;
    if (fs.existsSync(how.journal)) fs.copyFileSync(how.journal, copy);
    const none = () => {}, gate = new Gate({ policy, requests, toServer: none, toClient: none, journal: new Journal(copy, policyId(policy)) });
    // The agent may have done nothing at all since the last message, so take that in too.
    const problem = gate.listen(), { session } = gate, r = session.receipt(), items = [];
    const ran = (list, state) => { for (const { tool, calls } of list) for (const c of calls) items.push({ state, what: describe(policy, tool, Object.entries(c)) }); };
    ran(r.done, 'done');
    ran(r.failed, 'failed');
    ran(r.unconfirmed, 'unknown');
    for (const s of r.notDone) items.push({ state: 'open', what: wanted(policy, s), held: r.held.filter((h) => h.tool === s.tool).length });
    for (const tool of requests.older ?? []) items.push({ state: 'old', what: describe(policy, tool, []) });
    for (const s of session.steps) if (s.closed && !s.used) items.push({ state: 'closed', what: wanted(policy, s) });
    return { asked: session.said, items, ignored: r.notUnderstood, problem };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
