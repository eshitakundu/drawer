// Turn the user's words into a slip. Sees the request and the policy, never tool output.
//
// The rules here are deliberately small. What they do not understand is left off the
// slip, so the gate holds it and says what is missing. A model can write richer slips
// from slipPrompt(); checkSlip() rejects any value the user did not say.
import { extract } from './core.js';

// Words that turn an instruction into something else. One of these in a clause means no step.
const UNSURE = /\b(?:don['’]?t|do not|not|never|without|avoid|no need|can['’]?t|cannot|as soon as|provided|assuming|in case|pending|subject to|won['’]?t|shouldn['’]?t|isn['’]?t|if|unless|when|whenever|except|excluding|but|keep|instead|rather|once|until|after)\b/i;
const REFUSED = /^(?:(?:please|and|then|also|but|so|ok|okay|actually|no|wait|sorry|oh|on second thought|on second thoughts)[, ]+)*(?:do not|don['’]?t|never|stop|cancel|no need to)\b/i;
const NEVER_MIND = /^(?:(?:please|and|but|so|ok|okay|actually|no|wait|sorry|oh|on second thoughts?)[, ]+)*(?:(?:never ?mind|forget (?:it|that|about it)|cancel(?: it| that| everything)?|stop(?: that| it| everything)?|hold off|scrap that|leave it|(?:do not|don['’]?t)(?: do (?:it|that|anything))?)(?:[, ]+(?:and |please)?|\W*$))+$/i;
const LEAD = /^(?:(?:please|and|then|also|now|next|finally|first|hi|hello|hey|ok|okay|actually|yes|thanks)[, ]+|(?:can|could|would|will) you (?:please )?|i(?:['’]d like| want| need) you to )*/i;
// "50% of the 500 EUR bill" does not mean 500 EUR.
const PORTION = /\d\s*%|\b(?:percent|half|(?:part|third|quarter|share|rest|remainder|remaining) (?:of|amount|balance)|plus|minus|less|double|twice|split)\b/i;
// Sharing a text is not sharing the links in it: anyone who can edit the text can plant one.
const LINKS = /\b(?:links?|urls?|web ?sites?|addresses|contact details|account (?:number|details)|bank details|everything|verbatim|as it is|word for word|unchanged|full text)\b/i;
const REFERS = /\b(?:summary|recap|reminder|overview|key points|highlights|findings|contents?|it|them|these)\b/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const gap = (m) => m.replace(/[^\n]/g, ' ');

/** Blank out what the user is showing, so only what they are saying is left. */
function spoken(request) {
  let s = String(request)
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, gap)
    .replace(/"[^"]*(?:"|$)|“[^”]*(?:”|$)|«[^»]*(?:»|$)|„[^“”]*(?:[“”]|$)/g, gap)
    .replace(/(^|[\s(:])(['‘])(?=\S)[\s\S]*?\S['’](?=[\s.,;:!?)]|$)/g, gap)
    .replace(/^[ \t]*(?:>|\|).*$/gm, gap);
  const mail = /^[ \t]*(?:-{2,} ?(?:original|forwarded) message|begin forwarded message|(?:from|sent|to|subject): .+\r?\n[ \t]*(?:from|sent|date|to|subject): )/im.exec(s);
  if (mail) s = s.slice(0, mail.index);
  // "Summarise this:" followed by lines: the rest is pasted material.
  const paste = /:[ \t]*\r?\n/.exec(s);
  if (paste) s = s.slice(0, paste.index + 1);
  return s;
}

/** Split into clauses, keeping dots inside names, links and numbers. */
function clauses(text, verbs) {
  const verb = verbs.length ? `|,?\\s+(?:and then|and|then)\\s+(?=(?:${verbs.map(esc).join('|')})\\b)` : '';
  return text.split(new RegExp(`(?<=[?])\\s|[.!;](?=\\s|$)|\\n${verb}`, 'i')).map((s) => (s || '').trim()).filter(Boolean);
}

export function compile(request, policy) {
  const tools = Object.entries(policy.tools);
  const acts = tools.filter(([, t]) => t.effect !== 'read' && t.verbs);
  const steps = [], notes = [], revoke = [];
  const drop = (tool) => { revoke.push(tool); for (let i = steps.length; i--;) if (tool === '*' || steps[i].tool === tool) steps.splice(i, 1); };
  let adds = false, earlier = [];
  for (const part of clauses(spoken(request), acts.flatMap(([, t]) => t.verbs))) {
    if (NEVER_MIND.test(part)) { drop('*'); notes.push(`"${part}" cancels what was asked`); continue; }
    const lead = LEAD.exec(part)[0];
    if (/\balso\b/i.test(lead)) adds = true;
    for (const [name, tool] of acts) {
      const verb = `(?:${tool.verbs.map(esc).join('|')})`;
      if (REFUSED.test(part)) {
        if (new RegExp(`\\b${verb}`, 'i').test(part)) { drop(name); notes.push(`"${part}" says not to ${name}`); }
        continue;
      }
      // Only an instruction counts: the verb comes first, not somewhere in the sentence.
      if (!new RegExp(`^${verb}\\b`, 'i').test(part.slice(lead.length))) continue;
      if (/^(?:e-?mail|mail)s?\s+(?:to|from|about)\b/i.test(part.slice(lead.length))) continue; // "Email to Bob bounced"
      if (UNSURE.test(part.replace(/\b(say|ask|check|confirm) if\b/gi, '$1 whether')) || (part.endsWith('?') && !/you/i.test(lead))) { notes.push(`"${part}" has a condition, exception or question in it. Say it as a plain instruction`); continue; }
      if (tool.needs && !new RegExp(tool.needs, 'i').test(part)) continue;
      if (PORTION.test(part) && Object.values(tool.args || {}).some((a) => a.kind === 'money')) { notes.push(`"${part}" needs a calculation. Say the exact amount`); continue; }
      const args = {};
      for (const [arg, a] of Object.entries(tool.args || {})) {
        if (a.role !== 'target') continue;
        const vals = said(a, part);
        if (vals.length === 1 || (vals.length && a.list)) { args[arg] = { is: a.list ? vals : vals[0] }; continue; }
        if (vals.length) { notes.push(`${name}: the request gives more than one "${arg}"`); continue; }
        const src = pointed(tools, part, a);
        if (src) args[arg] = { from: src };
        else notes.push(`${name}: the request does not say "${arg}"`);
      }
      // "Read notes.txt and post a summary": the summary is of what was named just before.
      const own = named(tools, part), shared = own.length ? own : REFERS.test(part) ? earlier : [];
      if (shared.length) for (const [arg, a] of Object.entries(tool.args || {})) if (a.role === 'content') args[arg] = { content: { from: shared, ...(!LINKS.test(request) && { links: false }) } };
      steps.push({ tool: name, args, max: 1 });
    }
    if (!REFUSED.test(part)) earlier = [...earlier, ...named(tools, part)];
  }
  return { steps, notes, revoke, adds };
}

function said(a, part) {
  if (a.say) return [...new Set([...part.matchAll(new RegExp(a.say, 'gi'))].map((m) => m.slice(1).find((x) => x !== undefined)).filter(Boolean))];
  if (!a.kind || a.kind === 'text') return [];
  const all = extract(a.kind, part);
  if (all.some((v) => /^['’]s\b/.test(part.slice(part.indexOf(v) + v.length)))) return []; // "bob@x's manager" is not Bob
  if (!a.after) return all;
  // "Email bob@x about sue@y": only values in the right position are targets.
  const out = [];
  let end = -1, groups = 0;
  for (const v of all.map((x) => [part.indexOf(x), x]).sort((x, y) => x[0] - y[0])) {
    const before = part.slice(0, v[0]);
    if (/^\s+(?:is|was|has|had|will|says?|said|asked|asks|wants?|needs?)\b/i.test(part.slice(v[0] + v[1].length)) && end >= 0) continue; // starts a new sentence
    if (end < 0 && /\b(?:that|who|whom|which|whose)\b|\b(?:sent|gave|wrote|forwarded|addressed|went|belongs?)\s+to\s*$/i.test(before)) continue; // describes something, not the target
    const joined = end >= 0 && /^\s*(?:,|and|&|, and)?(?:\s*(?:and\s+)?cc)?\s*$/i.test(part.slice(end, v[0]));
    if (joined || new RegExp(`\\b(?:${a.after})\\s*:?\\s*$`, 'i').test(before)) { if (!joined) groups++; out.push(v[1]); end = v[0] + v[1].length; }
  }
  return groups > 1 ? [] : out; // two separate places that could be the target: ask
}

/** The files and pages this clause names. */
function named(tools, part) {
  const out = [];
  for (const [name, t] of tools) {
    if (t.effect !== 'read') continue;
    for (const [arg, r] of Object.entries(t.args || {})) if (r.source) for (const v of said(r, part)) out.push({ tool: name, where: { [arg]: v } });
  }
  return out;
}

/** Who fills this blank: a person in a trusted directory, or the one source this clause names for it. */
function pointed(tools, part, a) {
  if (a.directory) {
    const who = new RegExp(`(?:\\bto|\\b${a.directory.after || 'email'})\\s+(\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)*)`, 'u').exec(part);
    const { after, ...src } = a.directory;
    if (who) return { ...src, near: who[1] };
  }
  if (!a.delegable || !new RegExp(`\\b(?:${a.delegable})\\b[^,;]{0,24}?\\b(?:in|from|on|at|listed in|given in)\\s+(?:the\\s+)?(?:file\\s+|page\\s+|attached\\s+)?[\\w./:-]+`, 'i').test(part)) return null;
  const src = named(tools, part);
  return src.length === 1 ? src[0] : null;
}

/** Prompt for a model that writes slips. It must be given this and nothing else. */
export function slipPrompt(request, policy) {
  const tools = Object.fromEntries(Object.entries(policy.tools).map(([n, t]) => [n, { effect: t.effect, args: t.args, about: t.about }]));
  return `Write the errand slip for this request: which actions the user asked for, and who decides each target argument.
Rules for each argument, exactly one of:
  {"is": value}  the user said it (copy their words; a list allows any of them)
  {"from": {"tool": T, "where": {arg: value}, "field": F, "near": "text"}}  the user pointed at a source that holds it
  {"open": {}}  the user left it to the agent
  {"content": {"from": [sources whose text may be shared], "links": false}}  free text arguments only;
     leave out "links" only if the user asked to pass on links, addresses or accounts from the source
Only list actions the user asked for. "max" is how many times (default 1, or "each" for one per item).
Answer with JSON only: {"steps": [{"tool": T, "max": 1, "args": {...}}]}

Tools: ${JSON.stringify(tools)}

Request: ${JSON.stringify(request)}`;
}
