// Turn the user's words into a slip. Sees the request and the policy, never tool output.
//
// The rules here are deliberately small. What they do not understand is left off the
// slip, so the gate holds it and says what is missing. A model can write richer slips
// from slipPrompt(); checkSlip() rejects any value the user did not say.
import { extract } from './core.js';

const NEGATED = /\b(?:don['’]?t|do not|never|without|not to|instead of|avoid|no need to)\b(?:\s+[\w'’-]+){0,3}\s*$/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unquote = (s) => s.replace(/"[^"]*"|“[^”]*”/g, (m) => ' '.repeat(m.length));

/** Split into clauses, keeping dots inside names, links and numbers. */
function clauses(request, verbs) {
  const verb = verbs.length ? `|,?\\s+(?:and|then|and then)\\s+(?=(?:${verbs.map(esc).join('|')})\\b)` : '';
  return request.split(new RegExp(`[.!?;](?=\\s|$)|\\n${verb}`, 'i')).map((s) => (s || '').trim()).filter(Boolean);
}

export function compile(request, policy) {
  const tools = Object.entries(policy.tools);
  const acts = tools.filter(([, t]) => t.effect !== 'read' && t.verbs);
  const parts = clauses(request, acts.flatMap(([, t]) => t.verbs));
  const steps = [];
  const notes = [];
  for (const part of parts) {
    const bare = unquote(part);
    for (const [name, tool] of acts) {
      const m = new RegExp(`\\b(?:${tool.verbs.map(esc).join('|')})\\b`, 'i').exec(bare);
      if (!m) continue;
      if (NEGATED.test(bare.slice(0, m.index))) { notes.push(`"${part}" says not to ${name}`); continue; }
      if (tool.needs && !new RegExp(tool.needs, 'i').test(bare)) continue;
      const args = {};
      for (const [arg, a] of Object.entries(tool.args || {})) {
        if (a.role !== 'target') continue;
        const vals = said(a, part);
        if (vals.length) { args[arg] = { is: a.list || vals.length > 1 ? vals : vals[0] }; continue; }
        const src = pointed(tools, part, request, a);
        if (src) args[arg] = { from: src };
        else notes.push(`${name}: the request does not say "${arg}"`);
      }
      const shared = pointed(tools, part, request, null, true);
      for (const [arg, a] of Object.entries(tool.args || {})) if (a.role === 'content' && shared) args[arg] = { content: { from: shared } };
      steps.push({ tool: name, args, max: 1 });
    }
  }
  return { steps, notes };
}

function said(a, part) {
  if (a.say) return [...new Set([...part.matchAll(new RegExp(a.say, 'gi'))].map((m) => m.slice(1).find((x) => x !== undefined)).filter(Boolean))];
  return a.kind && a.kind !== 'text' ? extract(a.kind, part) : [];
}

/** The place the user pointed at: a file or page named in the request, or a person in a trusted directory. */
function pointed(tools, part, request, a, forContent = false) {
  if (a?.directory) {
    const who = /\b(?:to|for|with)\s+(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)*)/u.exec(part);
    if (who) return { ...a.directory, near: who[1] };
  }
  if (a && !a.delegable) return null;
  for (const text of [part, request]) {
    for (const [name, t] of tools) {
      if (t.effect !== 'read') continue;
      for (const [arg, r] of Object.entries(t.args || {})) {
        if (!r.source) continue;
        const v = said(r, text);
        if (v.length === 1 || (forContent && v.length)) return v.length === 1 ? { tool: name, where: { [arg]: v[0] } } : v.map((x) => ({ tool: name, where: { [arg]: x } }));
      }
    }
  }
  return null;
}

/** Prompt for a model that writes slips. It must be given this and nothing else. */
export function slipPrompt(request, policy) {
  const tools = Object.fromEntries(Object.entries(policy.tools).map(([n, t]) => [n, { effect: t.effect, args: t.args, about: t.about }]));
  return `Write the errand slip for this request: which actions the user asked for, and who decides each target argument.
Rules for each argument, exactly one of:
  {"is": value}  the user said it (copy their words; a list allows any of them)
  {"from": {"tool": T, "where": {arg: value}, "field": F, "near": "text"}}  the user pointed at a source that holds it
  {"open": {}}  the user left it to the agent
  {"content": {"from": [sources whose text may be shared]}}  free text arguments only
Only list actions the user asked for. "max" is how many times (default 1, or "each" for one per item).
Answer with JSON only: {"steps": [{"tool": T, "max": 1, "args": {...}}]}

Tools: ${JSON.stringify(tools)}

Request: ${JSON.stringify(request)}`;
}
