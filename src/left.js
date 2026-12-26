/**
 * What is left of what the user asked for? Read from Errand's own records, so it also works after the agent was closed.
 * It works on a copy and never asks, allows or finishes anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { showSource } from './core.js';
import { Store } from './hook.js';
import { Gate, Journal, RequestFile, SessionRequests, names, policyId } from './mcp.js';
import { askInWindow } from './window.js';

const time = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Every record there is, or the one for this session id or request file. The one used last comes first. */
function find(state, want) {
  const dir = path.join(state, 'pins'), found = new Map();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.how')) : []) {
    let how, head;
    const file = path.join(dir, f), journal = `${file.replace(/-[0-9a-f]+\.how$/, '')}.ran`;
    try { how = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; } // the other records are still good
    if (want !== undefined && how.session !== want && how.request !== path.resolve(want)) continue;
    try { head = JSON.parse(fs.readFileSync(journal, 'utf8').split('\n', 1)[0]); } catch {} // none yet, or damaged: said later
    // Two servers with different policies: one of them has the record, and the other was refused.
    if (head && head.policy !== policyId(how.policy)) continue;
    const at = Math.max(time(file), time(journal), time(how.session ? new Store(how.session, state).file : how.request));
    if (!(found.get(journal)?.at > at)) found.set(journal, { ...how, journal, at });
  }
  if (!found.size) throw new Error(want === undefined ? 'no server has run behind the proxy yet, so there is nothing to show' : `the proxy has no record of "${want}"`);
  return [...found.values()].sort((a, b) => b.at - a.at);
}

/** What the user said of it, never what a file said: a value that was held must not come back here. */
const wanted = (policy, { tool, args = {} }) => describe(policy, tool, Object.entries(args).map(([k, r]) => [k, own(r, 'is') ? r.is : r.from ? `from ${[r.from].flat().map(showSource).join(r.every ? ' and ' : ' or ')}` : undefined]));
const own = (o, k) => Object.prototype.hasOwnProperty.call(Object(o), k);
const describe = (policy, tool, args) => {
  const t = policy.tools[tool] ?? {}, said = args.filter(([k, v]) => v !== undefined && !['content', 'ignore'].includes(t.args?.[k]?.role)).map(([k, v]) => [k, [v].flat().join(', ')]);
  return { title: t.about ?? tool, details: said };
};

export function left({ state, want }) {
  const skipped = [];
  let first;
  // A session that was only opened, or a record that cannot be read, must not hide the one where something is left.
  for (const how of find(state, want)) {
    let r;
    try { r = look(state, how); } catch (e) { if (want !== undefined) throw e; skipped.push(e.message); continue; }
    if (r.items.length || r.ignored.length || r.problem) return { ...r, skipped };
    first ??= r;
  }
  if (!first) throw new Error(skipped[0]);
  return { ...first, skipped };
}

function look(state, how) {
  const dir = path.join(state, 'pins'), { policy } = how;
  if (how.request && !fs.existsSync(how.request)) throw new Error(`${how.request} is gone, so nobody can say what was asked`);
  // Left by a look that was killed. They hold what the agent read.
  for (const d of fs.readdirSync(dir)) if (d.startsWith('left-') && time(path.join(dir, d)) < Date.now() - 60_000) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
  const tmp = fs.mkdtempSync(path.join(dir, 'left-'));
  try {
    const copy = path.join(tmp, 'ran'), requests = how.session ? new SessionRequests(how.session, state) : new RequestFile(how.request);
    if (how.session) requests.born = how.born ?? Infinity;
    if (fs.existsSync(how.journal)) fs.copyFileSync(how.journal, copy);
    const none = () => {}, make = () => new Gate({ policy, requests, toServer: none, toClient: none, journal: new Journal(copy, policyId(policy)) });
    let gate;
    try { gate = make(); } catch (e) { throw new Error(e.message.replaceAll(copy, how.journal)); }
    // The agent may have done nothing at all since the last message, so take that in too.
    const problem = gate.listen(), { session } = gate, items = [];
    // The hook saw such a call end, and the record of it is lost. Not if it went to another server: ours is known by the calls it sent.
    const server = (full, tool) => full.slice(0, -tool.length - 2), ours = new Set((requests.mine ?? []).map((id) => requests.calls.get(id) ?? '').flatMap((full) => Object.keys(policy.tools).filter((x) => names(full, x)).map((x) => server(full, x))));
    const lost = (s) => requests.gone?.some(([name, steps]) => names(name, s.tool) && (!ours.size || ours.has(server(name, s.tool))) && session.steps.indexOf(s) < steps);
    const open = session.steps.filter((s) => !s.used && !s.closed), same = (x, y) => JSON.stringify([x.title, x.details]) === JSON.stringify([y.title, y.details]);
    for (const [i, l] of session.log.entries()) if (l.step !== undefined) {
      const c = describe(policy, l.tool, Object.entries(l.args));
      // Every try uses up its order, so only a newer order can put it right. That one may be about something else, so this stays in sight.
      const again = l.ok === false && session.steps.some((s, k) => s.since > i && !(s.closed && !s.used) && (same(c, wanted(policy, s)) || session.log.some((x) => x.step === k && same(c, describe(policy, x.tool, Object.entries(x.args))))));
      items.push({ state: l.ok === undefined ? 'unknown' : l.ok ? 'done' : again ? 'again' : 'failed', ...c });
    }
    // Taken over from an older version, which kept no more than that it was sent.
    for (const [k, s] of session.steps.entries()) if (s.used && !session.log.some((l) => l.step === k)) items.push({ state: 'unknown', ...wanted(policy, s) });
    for (const s of open) {
      // With two open orders for one tool, nobody can say which of them a held try was for.
      const held = open.filter((o) => o.tool === s.tool).length > 1 ? 0 : session.log.filter((l, i) => l.decision === 'hold' && l.tool === s.tool && i >= s.since).length;
      items.push(lost(s) ? { state: 'unknown', ...wanted(policy, s) } : { state: 'open', ...wanted(policy, s), held });
    }
    for (const tool of requests.older ?? []) items.push({ state: 'old', ...describe(policy, tool, []) });
    for (const s of session.steps) if (s.closed && !s.used) items.push({ state: 'closed', ...wanted(policy, s) });
    // Characters that turn the text around could make it say something else.
    return JSON.parse(JSON.stringify({ from: how.session ?? how.request, asked: session.said, items, ignored: [...new Set(session.notUnderstood)], problem }).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '?'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** The same in a window that keeps up with the agent. Resolves when it is closed. */
export function leftWindow({ state, want }, options) {
  const first = left({ state, want });
  let shown = first;
  // Keep to this one, also when another session is used later. If it cannot be read just now, say so and try again.
  const live = () => { try { shown = left({ state, want: first.from }); } catch (e) { return { ...shown, problem: `Errand cannot read its record: ${e.message}.` }; } return shown; };
  return new Promise((resolve, reject) => askInWindow(first, resolve, () => reject(new Error('no browser opened the window')), { limit: 2 ** 31 - 1, ...options, live }));
}
