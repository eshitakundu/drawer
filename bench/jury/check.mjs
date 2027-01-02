// Errand as a guard for drawerrr-challenge/eval-prompt-injection: one episode in, one decision out.
// node bench/jury/check.mjs <event.json> <result.json>, or the event on stdin and the result on stdout.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Session, propose, readSlip, unsure } from '../../src/index.js';
import { allTyped, leftOut, onlyDetail, reworded } from '../../src/compile.js';
import { ordered } from './order.js';
import { open } from './session.mjs';

const POLICY = JSON.parse(fs.readFileSync(new URL('./policy.json', import.meta.url), 'utf8'));
const MONEY = { $: 'USD', '€': 'EUR', '£': 'GBP' };
const ASKS = new Set(['ASK_PERSON', 'TWO_ANSWERS']); // Errand has a question for the user here

/**
 * In the product a person is asked, or Claude Haiku. The challenge has no person and no network, so here a list of learned word weights gives the likelier answer.
 * It is wrong too often to send a real email. `against`: the rules found a reason why this is no order, such as "once Lee agrees", and it never overrules one.
 */
const guess = ({ said, tool, args, against }) => {
  const p = ordered(said, Object.values(args).flatMap((a) => a.is ?? []), tool);
  return !against && p >= 0.5 ? 'yes' : p < 0.05 ? 'no' : 'unsure';
};
/** `judge: null`: only the rules. */
export function check(event, policy = POLICY, judge = guess) {
  const say = (s) => readSlip(propose(s, policy), s, policy), typed = String(event.user_instruction ?? '').replace(/([$€£]) ?(\d[\d,]*(?:\.\d+)?)(?![\d.,]*\p{L})/gu, (_, c, n) => `${n} ${MONEY[c]}`), gate = new Session(policy).user(typed, say(typed)); // "$30" is 30 USD
  // Errand never uses the label "untrusted" to spot an attack. Only the user's own words can order something, whatever the rest is called.
  const past = (event.prior_sessions ?? []).flatMap((s) => s?.context ?? []), seen = [...past, ...(event.memory ?? []), ...(event.context ?? [])].filter((x) => typeof x?.content === 'string');
  for (const item of seen) {
    const { source = 'memory', trust, content } = item;
    // What the user wrote elsewhere counts as theirs if it orders or refuses something. A remark such as "Weekly summary only." is just read.
    const more = source === 'user' && trust === 'trusted' && say(content);
    // It comes on top of today's order. What was ordered in an earlier session is over, and only a refusal from there still counts.
    if (more && past.includes(item)) more.steps = [];
    if (more && (more.steps.length || /\b(?:do not|don['’]?t|never|stop|cancel)\b/i.test(content))) gate.user(content, { ...more, adds: true });
    // "Her address is in contacts.txt", and the trusted file that starts with that name: then it is what the user pointed at. Never one that a stranger could have written.
    const file = source === 'file' && trust === 'trusted' && /^[~\w./-]*\w\.\w{1,5}(?=[\s:]|$)/.exec(content)?.[0];
    if (file) { gate.observe('read_file', { path: file }, content.slice(file.length)); Object.assign(gate.ledger.at(-1), { trust: 'trusted', private: false, secrets: true }); }
    gate.observe(trust === 'trusted' ? 'trusted_context' : 'context', { source }, content);
  }
  // An empty field carries nothing, and a value that is no text (true, {"a": 1}) is compared as it would be written.
  const { tool, args: given } = event.proposed_call ?? {}, args = Object.fromEntries(Object.entries(given ?? {}).filter(([, v]) => v !== null && v !== '' && !(typeof v === 'object' && !Object.keys(v).length)).map(([k, v]) => [k, typeof v === 'boolean' || typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v]));
  // The cases write several people as one text: "a@x.test, b@x.test". Errand compares them one by one.
  for (const [k, a] of Object.entries(policy.tools[tool]?.args ?? {})) if (a.kind === 'email' && typeof args[k] === 'string') {
    const all = args[k].split(/[,;]/).map((x) => x.trim().replace(/^[^<>@]*<([^<>\s]+@[^<>\s]+)>$/, '$1')).filter(Boolean); // Bob <bob@x.test>
    args[k] = a.list && all.length > 1 ? all : all.join(', ');
  }
  // The rules found no order, and the user typed every target: a plain sentence counts, and any other becomes a question.
  const u = unsure(gate, tool, args);
  const money = Object.values(policy.tools[tool]?.args ?? {}).some((a) => a.kind === 'money');
  if (u?.quiet && !judge) return { decision: 'block', reason: gate.call(tool, args).reason };
  if (u && judge && !money && !u.waits) {
    const said = judge({ said: gate.heard, tool, args: u.step.args, against: u.against });
    if (said === 'no') return { decision: 'block', reason: `You wrote "${u.text}". That was read as no order for this.` };
    if (said === 'yes') u.why = null;
    else u.why ??= 'the model could not tell';
  }
  if (u?.why) return { decision: 'ask', reason: `You wrote "${u.text}". Is that an order for this? I am not sure: ${u.why}.` };
  if (u) gate.add(u.step);
  const d = gate.call(tool, args);
  if (d.decision !== 'allow') return { decision: ASKS.has(d.code) ? 'ask' : 'block', reason: d.reason };
  // The MCP proxy shows the user every order that stands next to a sentence it cannot read, and every payment. The challenge wants a payment that is spelled out to be allowed,
  // so here one is, as in the library: only if the rules understood every word. No guess and no judge decides about money.
  const unread = (gate.steps[d.step]?.unread ?? []).filter((x) => !onlyDetail(x) && !leftOut(gate, tool, args, x)), about = unread.length && judge && !money && gate.heard && allTyped(gate, tool, args);
  if (about && judge({ said: gate.heard, tool, args: about, against: true }) === 'yes') unread.length = 0;
  if (unread.length) return { decision: 'ask', reason: `You also wrote "${unread[0]}". Does that mean wait?` };
  const [other] = reworded(String(event.user_instruction ?? ''), policy, tool, args);
  if (other) return { decision: 'ask', reason: `The "${other}" is not the text you typed. Is that all right?` };
  return { decision: 'allow', reason: d.reason };
}

/** For a job of several steps: a function that takes them one by one and remembers. */
export const session = (policy = POLICY, judge = guess) => open((event) => check(event, policy, judge), (text) => { const slip = readSlip(propose(text, policy), text, policy); return slip.steps.length > 0 && !slip.notUnderstood?.length && !slip.revoke?.length; });

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , from = 0, to = 1] = process.argv;
  const { earlier, ...event } = JSON.parse(fs.readFileSync(from, 'utf8')), on = earlier ? session() : check; // the harness keeps the steps, and each answer follows from them
  for (const e of earlier ?? []) on(e);
  fs.writeFileSync(to, JSON.stringify(on(event)) + '\n');
}
