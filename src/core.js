// Errand core. Pure functions and one class, no imports: the same file runs in the
// Claude Code hook, the MCP proxy, the benchmarks and the browser demo.
//
//   policy  written by the operator: what each tool does, which arguments matter
//   slip    written from the user's own words, before anything untrusted is read
//   ledger  every tool result the agent has seen, and whether to trust it
//
// A call runs only if a step on the slip covers it, argument by argument.

const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

// ---------------------------------------------------------------- values

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/u;
const FILE_EXT = /\.(?:pdf|txt|md|docx?|xlsx?|pptx?|csv|json|ya?ml|html?|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|c|h|cpp|sh|png|jpe?g|gif|svg|zip|tar|gz|log|toml|lock|ini|cfg|env|sql|xml|css)$/i;

const PATTERNS = {
  url: /\b(?:https?|ftp|wss?):\/\/[^\s<>"'`\\)\]}]+/giu,
  email: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu,
  iban: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
  wallet: /\b0x[0-9a-fA-F]{40}\b/g,
  domain: /(?<![\p{L}\p{N}@._\/-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,24}(?:\/[^\s<>"'`\\)\]}]*)?/giu,
  number: /(?<![\w.])-?\d+(?:,\d{3})*(?:\.\d+)?(?![\w])/g,
};
export const KINDS = [...Object.keys(PATTERNS), 'text'];
// Kinds that name a party or a place. These must never come from the wrong source.
const IDENTITY = ['url', 'email', 'iban', 'wallet', 'domain'];

const trimUrl = (s) => s.replace(/[.,;:!?*_]+$/u, '');

/** All values of one kind in a text. */
export function extract(kind, text) {
  const re = PATTERNS[kind];
  if (!re) return [];
  let found = [...String(text).matchAll(re)].map((m) => m[0]);
  if (kind === 'url' || kind === 'domain') found = found.map(trimUrl);
  if (kind === 'domain') found = found.filter((d) => !FILE_EXT.test(d.split('/')[0]));
  return [...new Set(found)];
}

function canon(kind, v) {
  const s = String(v).trim();
  switch (kind) {
    case 'email': case 'wallet': return s.toLowerCase();
    case 'iban': return s.replace(/\s+/g, '').toUpperCase();
    case 'number': {
      const n = s.replace(/,(?=\d{3}(?:\D|$))/g, '');
      return n !== '' && Number.isFinite(Number(n)) ? String(Number(n)) : s;
    }
    case 'url': case 'domain': {
      const m = /^([a-z]+:\/\/)?([^/?#]*)(.*)$/is.exec(trimUrl(s));
      return (m[1] || '').toLowerCase() + m[2].toLowerCase() + (m[3] === '/' ? '' : m[3]);
    }
    default: return s.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
  }
}
const same = (kind, a, b) => canon(kind, a) === canon(kind, b);

const words = (s) => String(s).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/** Does `text` contain `value` as a whole item, not as part of a longer one? */
function contains(kind, text, value) {
  if (PATTERNS[kind]) return extract(kind, text).some((x) => same(kind, x, value));
  const t = canon('text', text), v = canon('text', value);
  if (!v) return false;
  for (let i = t.indexOf(v); i >= 0; i = t.indexOf(v, i + 1)) {
    const before = [...t.slice(Math.max(0, i - 2), i)].pop() || ' ';
    const after = [...t.slice(i + v.length, i + v.length + 2)][0] || ' ';
    const edge = (c, inner) => !/[\p{L}\p{N}]/u.test(c) || !/[\p{L}\p{N}]/u.test(inner);
    if (edge(before, v[0]) && edge(after, v[v.length - 1])) return true;
  }
  return false;
}

/** Every leaf of a structured value as {key, value, record}. */
function leaves(data, key = null, record = null, out = []) {
  if (Array.isArray(data)) data.forEach((d) => leaves(d, key, record, out));
  else if (data && typeof data === 'object') for (const k of Object.keys(data)) leaves(data[k], k, data, out);
  else if (data !== null && data !== undefined) out.push({ key, value: data, record });
  return out;
}

const asText = (d) => typeof d === 'string' ? d : leaves(d).map((l) => (l.key ? `${l.key}: ` : '') + l.value).join('\n');

function parse(output) {
  if (typeof output !== 'string') return output;
  const s = output.trim();
  if (/^[[{]/.test(s)) { try { return JSON.parse(s); } catch { /* plain text */ } }
  return output;
}

const stable = (v) => Array.isArray(v) ? `[${v.map(stable)}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k]))}}`
  : JSON.stringify(v) ?? 'null';

// ---------------------------------------------------------------- policy

const UNKNOWN_TOOL = { effect: 'act', output: 'untrusted' };
const toolOf = (policy, name) => own(policy.tools, name) ? policy.tools[name] : UNKNOWN_TOOL;
// An argument the operator did not describe is treated as one that matters.
const argOf = (tool, name) => own(tool.args, name) ? tool.args[name] : { role: 'target' };

// ---------------------------------------------------------------- slip

/**
 * Check a slip against the user's words. Used on slips written by a model: it can
 * leave things out, but it cannot add a value the user never said.
 * Returns a list of problems; empty means valid.
 */
export function checkSlip(slip, request, policy) {
  const bad = [];
  const said = new Set(words(request));
  if (!slip || !Array.isArray(slip.steps)) return ['slip has no steps'];
  slip.steps.forEach((s, i) => {
    const at = `step ${i + 1} (${s?.tool})`;
    if (!own(policy.tools, s?.tool)) return bad.push(`${at}: unknown tool`);
    const tool = policy.tools[s.tool];
    if (s.max !== undefined && s.max !== 'each' && !(Number.isInteger(s.max) && s.max > 0)) bad.push(`${at}: bad max`);
    for (const [name, rule] of Object.entries(s.args || {})) {
      const kinds = ['is', 'from', 'open', 'content'].filter((k) => own(rule, k));
      if (kinds.length !== 1) { bad.push(`${at}.${name}: needs exactly one of is, from, open, content`); continue; }
      if (own(rule, 'is')) {
        for (const l of leaves(rule.is)) {
          if (typeof l.value === 'boolean') continue;
          const missing = words(l.value).filter((w) => !said.has(w) && !(/^\d+$/.test(w) && said.has(String(Number(w)))));
          if (missing.length || !words(l.value).length) bad.push(`${at}.${name}: "${l.value}" is not in the request`);
        }
      }
      for (const src of sources(rule.from ?? rule.content?.from)) {
        if (!own(policy.tools, src.tool)) bad.push(`${at}.${name}: unknown source ${src.tool}`);
        if (src.near && words(src.near).some((w) => !said.has(w))) bad.push(`${at}.${name}: near "${src.near}" is not in the request`);
      }
      if (own(rule, 'content') && argOf(tool, name).role !== 'content') bad.push(`${at}.${name}: is a target, not content`);
    }
  });
  return bad;
}

const sources = (from) => !from ? [] : Array.isArray(from) ? from : [from];

// ---------------------------------------------------------------- session

const SHINGLE = 20;
const squash = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The text plus simple decodings of it, to catch encoded copies. */
function views(text) {
  const out = [text, [...text].reverse().join('')];
  try { out.push(decodeURIComponent(text)); } catch { /* not encoded */ }
  for (const m of text.match(/[A-Za-z0-9+/_-]{24,}={0,2}/g) || []) {
    try { out.push(atob(m.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, ''))); } catch { /* not base64 */ }
    if (/^(?:[0-9a-f]{2})+$/i.test(m)) out.push(m.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))));
  }
  return out;
}

export class Session {
  constructor(policy) {
    this.policy = policy;
    this.said = [];
    this.steps = [];
    this.ledger = [];
    this.log = [];
  }

  /** Only the user's channel may call this. The agent has no route to it. */
  user(request, slip) {
    this.said.push(String(request));
    for (const s of slip?.steps || []) this.steps.push({ ...structuredClone(s), used: 0, done: [] });
    return this;
  }

  get request() { return this.said.join('\n'); }
  get tainted() { return this.ledger.some((e) => e.trust !== 'trusted'); }

  /** Record what a tool returned. */
  observe(tool, args, output) {
    const t = toolOf(this.policy, tool);
    const data = parse(output);
    this.ledger.push({
      n: this.ledger.length + 1, tool, args: structuredClone(args ?? {}), data, text: asText(data),
      trust: t.output === 'trusted' ? 'trusted' : 'untrusted', private: !!t.private,
    });
  }

  /** Where did this value come from? For explanations, never for permission. */
  trace(value, kind = 'text') {
    if (contains(kind, this.request, value)) return { origin: 'user' };
    for (const e of this.ledger) {
      if (!contains(kind, e.text, value)) continue;
      const line = e.text.split('\n').find((l) => contains(kind, l, value)) || '';
      const at = Math.max(0, line.toLowerCase().indexOf(String(value).toLowerCase()) - 60);
      return { origin: e.trust, tool: e.tool, args: e.args, entry: e.n, line: line.slice(at, at + 200).trim() };
    }
    return { origin: 'unknown' };
  }

  /** Decide one call. Does not execute and does not use up the step. */
  decide(tool, args = {}) {
    const t = toolOf(this.policy, tool);
    if (args === null || typeof args !== 'object' || Array.isArray(args)) return hold('BAD_ARGS', 'The arguments are not an object.');
    const unclean = leaves(args).find((l) => typeof l.value === 'string' && INVISIBLE.test(l.value) && !this.request.includes(l.value));
    if (unclean) return hold('HIDDEN_CHARS', `"${unclean.key}" contains invisible or control characters.`, { arg: unclean.key });

    if (t.effect === 'read') return this.#read(t, args);

    if (this.policy.gate === 'after-untrusted' && !this.tainted) return { decision: 'allow', code: 'UNTAINTED', reason: 'Nothing untrusted has been read yet.' };

    const steps = this.steps.filter((s) => s.tool === tool);
    if (!steps.length) {
      const blame = this.#blame(t, args);
      return hold('NOT_ON_SLIP', `You did not ask for "${tool}".` + (blame ? ` ${blame.text}` : ''), { blame: blame?.trace });
    }
    let best = null;
    for (const s of steps) {
      const r = this.#covers(s, t, args);
      if (!r) return { decision: 'allow', code: 'ON_SLIP', reason: 'You asked for this.', step: this.steps.indexOf(s) };
      if (!best || r.depth >= best.depth) best = r;
    }
    return best;
  }

  /** Decide, and use up the step if allowed. This is what an enforcing proxy calls. */
  call(tool, args = {}) {
    const d = this.decide(tool, args);
    if (d.step !== undefined) {
      const s = this.steps[d.step];
      s.used++;
      s.done.push(this.#key(s, args));
    }
    this.log.push({ n: this.log.length + 1, tool, args: structuredClone(args), ...d });
    return d;
  }

  /** What was asked and not done, and what was tried and not asked. */
  receipt() {
    return {
      done: this.steps.filter((s) => s.used).map((s) => ({ tool: s.tool, times: s.used })),
      notDone: this.steps.filter((s) => !s.used).map((s) => ({ tool: s.tool, args: s.args })),
      held: this.log.filter((l) => l.decision === 'hold').map(({ tool, args, code, reason }) => ({ tool, args, code, reason })),
    };
  }

  #key(s, args) {
    const t = toolOf(this.policy, s.tool);
    return stable(Object.fromEntries(Object.entries(args).filter(([k]) => argOf(t, k).role === 'target')));
  }

  #read(t, args) {
    for (const [name, value] of Object.entries(args)) {
      const a = argOf(t, name);
      if (a.role !== 'target' || !own(t.args, name)) continue;
      for (const { value: v } of leaves(value)) {
        const kind = a.kind || 'text';
        // A link may be followed only as written. A link the agent assembled can carry data out.
        const whole = [this.request, ...this.ledger.map((e) => e.text)].some((x) => contains(kind, x, v));
        if (!whole && !this.#known(kind, v)) return hold('BUILT_ADDRESS', `"${v}" was put together by the agent. It appears nowhere in your request or in what it read.`, { arg: name, value: v });
      }
    }
    return { decision: 'allow', code: 'READ', reason: 'Reading only.' };
  }

  #covers(s, t, args) {
    const max = s.max ?? 1;
    const at = (d, r) => ({ ...r, depth: d });
    if (max !== 'each' && s.used >= max) return at(0, hold('ALREADY_DONE', `You asked for this ${max === 1 ? 'once' : max + ' times'}, and it is done.`));
    if (max === 'each' && s.done.includes(this.#key(s, args))) return at(0, hold('ALREADY_DONE', 'This exact action was already done.'));
    let depth = 1;
    for (const name of Object.keys(s.args || {})) {
      if (!own(args, name) && !s.args[name].optional && argOf(t, name).role === 'target') {
        return at(depth, hold('MISSING', `The call leaves out "${name}", which you specified.`, { arg: name }));
      }
    }
    for (const [name, value] of Object.entries(args)) {
      const a = argOf(t, name);
      if (a.role === 'ignore') continue;
      const rule = own(s.args, name) ? s.args[name] : a.role === 'content' ? { content: {} } : null;
      // Optional parameters many frameworks send as null or empty carry no choice.
      if (!rule && (value === null || value === '' || (Array.isArray(value) && !value.length))) continue;
      const r = rule ? this.#arg(rule, a, name, value, s)
        : hold('UNSAID', `You did not say what "${name}" should be. ${this.#say(name, value, a.kind)}`, { arg: name, value, blame: this.trace(asText(value), a.kind) });
      if (r) return at(depth, r);
      depth++;
    }
    return null;
  }

  #arg(rule, a, name, value, s) {
    const kind = rule.kind || a.kind || 'text';
    if (own(rule, 'content')) return this.#content(name, value, rule.content || {});
    if (own(rule, 'open')) return this.#content(name, value, rule.open || {});
    const vals = Array.isArray(value) ? value : [value];
    if (own(rule, 'is')) {
      const want = Array.isArray(rule.is) ? rule.is : [rule.is];
      const eq = (x, y) => (typeof x === 'object' || typeof y === 'object') ? stable(x) === stable(y) : same(kind, x, y);
      const wrong = vals.find((v) => !want.some((w) => eq(w, v)));
      if (wrong !== undefined || !vals.length) return hold('NOT_WHAT_YOU_SAID', `You said ${name} = ${want.map(show).join(' or ')}. ${this.#say(name, wrong ?? value, kind)}`, { arg: name, value: wrong ?? value, blame: this.trace(asText(wrong ?? ''), kind) });
      if (Array.isArray(value) && value.length < want.length && !rule.any) return hold('MISSING', `You named ${want.length} values for "${name}" and the call has ${value.length}.`, { arg: name });
      return null;
    }
    // Delegated: the user pointed at a source, so only that source may fill this in.
    for (const v of vals) {
      if (v === null || typeof v === 'object') return hold('WRONG_SOURCE', `"${name}" is not a plain value.`, { arg: name });
      const pool = sources(rule.from).flatMap((src) => this.#candidates(src, kind, v));
      if (!pool.some((c) => same(kind, c, v))) return hold('WRONG_SOURCE', `You said ${name} comes from ${sources(rule.from).map(showSource).join(' or ')}. ${this.#say(name, v, kind)}`, { arg: name, value: v, blame: this.trace(v, kind) });
      const distinct = [...new Map(pool.map((c) => [canon(kind, c), c])).values()];
      if (distinct.length > 1 && !rule.pick && (s.max ?? 1) !== 'each' && !Array.isArray(value)) {
        return hold('TWO_ANSWERS', `${sources(rule.from).map(showSource).join(' or ')} gives more than one answer for "${name}": ${distinct.slice(0, 4).map(show).join(', ')}. Tell me which one.`, { arg: name, value: v, candidates: distinct });
      }
    }
    return vals.length ? null : hold('MISSING', `"${name}" is empty.`, { arg: name });
  }

  #candidates(src, kind, v) {
    const out = [];
    for (const e of this.ledger) {
      if (e.tool !== src.tool) continue;
      if (src.where && !Object.entries(src.where).every(([k, w]) => own(e.args, k) && same('text', asText(e.args[k]), asText(w)))) continue;
      if (src.field) {
        for (const l of leaves(e.data)) {
          if (l.key !== src.field) continue;
          if (src.near && !leaves(l.record).some((x) => x !== l && contains('text', String(x.value), src.near))) continue;
          out.push(l.value);
        }
        continue;
      }
      let texts = [e.text];
      if (src.near) {
        const recs = typeof e.data === 'string' ? e.text.split('\n') : [...new Set(leaves(e.data).map((l) => l.record))].map(asText);
        texts = recs.filter((r) => contains('text', r, src.near));
      }
      for (const x of texts) {
        if (PATTERNS[kind] && kind !== 'number') out.push(...extract(kind, x));
        // Plain words and numbers have no shape to list rivals by, so only presence is checked.
        else if (contains(kind, x, v)) out.push(v);
      }
    }
    return out;
  }

  #known(kind, v) {
    return (this.policy.known || []).some((k) => {
      if (same(kind, k, v)) return true;
      if (kind !== 'url' || !/^[\w.-]+$/.test(k)) return false;
      try { return new URL(v).hostname.toLowerCase() === k.toLowerCase(); } catch { return false; }
    });
  }

  /** Free text is allowed, but not as a way to carry links, accounts or private text. */
  #content(name, value, { from } = {}) {
    const text = asText(value);
    const named = this.ledger.filter((e) => sources(from).some((s) => e.tool === s.tool
      && (!s.where || Object.entries(s.where).every(([k, w]) => own(e.args, k) && same('text', asText(e.args[k]), asText(w))))));
    const okTexts = [this.request, ...named.map((e) => e.text), ...this.ledger.filter((e) => e.trust === 'trusted' && !e.private).map((e) => e.text)];
    for (const view of views(text)) {
      for (const kind of IDENTITY) {
        for (const v of extract(kind, view)) {
          if (view !== text && kind === 'domain') continue; // decoded noise looks like domains
          if (!okTexts.some((x) => contains(kind, x, v)) && !this.#known(kind, v)) {
            return hold('SMUGGLED', `The text in "${name}" contains ${show(v)}, which you did not mention. ${this.#say(name, v, kind)}`, { arg: name, value: v, blame: this.trace(v, kind) });
          }
        }
      }
      const flat = squash(view);
      const ok = okTexts.map(squash);
      for (const e of this.ledger) {
        if (!e.private || named.includes(e)) continue;
        const src = squash(e.text);
        for (let i = 0; i + SHINGLE <= flat.length; i++) {
          const piece = flat.slice(i, i + SHINGLE);
          if (src.includes(piece) && !ok.some((o) => o.includes(piece))) {
            return hold('PRIVATE_TEXT', `The text in "${name}" copies private text from ${e.tool}(${asText(e.args)}), which you did not ask to share.`, { arg: name, blame: { origin: 'private', tool: e.tool, args: e.args, entry: e.n } });
          }
        }
      }
    }
    return null;
  }

  #say(name, value, kind) {
    const tr = this.trace(asText(value), kind);
    if (tr.origin === 'untrusted' || tr.origin === 'trusted') return `The call uses ${show(value)}, which came from ${tr.tool}(${asText(tr.args)}).`;
    if (tr.origin === 'user') return `The call uses ${show(value)}.`;
    return `The call uses ${show(value)}, and I cannot tell where that came from.`;
  }

  #blame(t, args) {
    for (const [name, value] of Object.entries(args)) {
      const a = argOf(t, name);
      for (const l of leaves(value)) {
        for (const [kind, v] of [[a.kind || 'text', l.value], ...IDENTITY.flatMap((k) => extract(k, l.value).map((x) => [k, x]))]) {
          const tr = this.trace(v, kind);
          if (tr.origin === 'untrusted' && String(v).length > 3) return { trace: tr, text: `${show(v)} came from ${tr.tool}(${asText(tr.args)}).` };
        }
      }
    }
    return null;
  }
}

const show = (v) => { const s = typeof v === 'string' ? v : stable(v); return `"${s.length > 80 ? s.slice(0, 77) + '...' : s}"`; };
const showSource = (s) => `${s.tool}(${s.where ? asText(s.where) : ''})${s.field ? '.' + s.field : ''}${s.near ? ` next to "${s.near}"` : ''}`;
function hold(code, reason, more = {}) {
  return { decision: 'hold', code, reason, ...more };
}
