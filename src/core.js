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

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2800\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/u;
// File names look like domains. These endings are treated as files, never as links.
// .sh, .zip and the like are real domains too, so they are not on this list.
const FILE_EXT = /\.(?:pdf|txt|docx?|xlsx?|pptx?|csv|json|ya?ml|html?|js|mjs|tsx?|jsx|py|rb|go|java|c|h|cpp|png|jpe?g|gif|svg|tar|gz|log|toml|lock|ini|cfg|env|sql|xml|css|md|rs)$/i;
const L = '\\p{L}\\p{N}';
const HOST = `(?:[${L}](?:[${L}-]{0,61}[${L}])?\\.)+(?:\\p{L}{2,24}|xn--[a-z0-9-]{2,59})`;

// Quantifiers are bounded and every pattern starts at a token edge, so long junk stays cheap.
const PATTERNS = {
  url: /(?<![\p{L}\p{N}])(?:https?|ftp|wss?):\/\/[^\s<>"'`\\)\]}]{1,2048}/giu,
  email: /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/giu,
  iban: /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/g,
  wallet: /(?<!\w)(?:0x[0-9a-fA-F]{40}|bc1[a-z0-9]{25,60}|[13](?=[1-9A-HJ-NP-Za-km-z]*\d)(?=[1-9A-HJ-NP-Za-km-z]*[A-Z])[1-9A-HJ-NP-Za-km-z]{25,34})(?!\w)/g,
  domain: new RegExp(`(?<![${L}@._\\/-])${HOST}(?![${L}-])(?:\\/[^\\s<>"'\`\\\\)\\]}]{0,2048})?`, 'giu'),
  number: /(?<![\w.,-])-?\d{1,15}(?:,\d{3}){0,5}(?:\.\d{1,12})?(?![\w]|[.,]\d)/g,
  money: /(?:[$€£]|(?<!\w)(?:USD|EUR|GBP|CHF|INR)) ?(\d[\d.,]{0,20})|(?<![\w.,-])(\d[\d.,]{0,20}) ?(?:[$€£]|(?:USD|EUR|GBP|CHF|INR|dollars?|euros?|pounds?)(?!\w))|(?:total|amount|balance|due)(?: due| payable)?(?: is|:|,)? {0,3}(\d[\d.,]{0,20})/gi,
};
const TOTAL = /(?:total|balance|amount) (?:due|payable|to pay)[^\n\d]{0,12}(\d[\d.,]{0,20})/gi;
export const KINDS = [...Object.keys(PATTERNS), 'date', 'text'];

// Kinds that name a party or a place. These must never come from the wrong source.
const IDENTITY = ['url', 'email', 'iban', 'wallet', 'domain'];

const trimUrl = (s) => s.replace(/[.,;:!?*_]+$/u, '');
const cache = new Map();

/** All values of one kind in a text. */
export function extract(kind, text) {
  const re = PATTERNS[kind];
  if (!re) return [];
  text = String(text);
  const key = kind + '\0' + text;
  if (cache.has(key)) return cache.get(key);
  let found;
  if (kind === 'number' || kind === 'money') text = text.replace(PATTERNS.iban, (m) => ' '.repeat(m.length));
  if (kind === 'money') {
    // An invoice lists many amounts. If it says which one is due, only those count.
    const pick = (r) => [...text.matchAll(r)].map((m) => trimUrl(m.slice(1).find((x) => x !== undefined)));
    found = pick(TOTAL);
    if (!found.length) found = pick(re);
  } else found = [...text.matchAll(re)].map((m) => m[0]);
  if (kind === 'url' || kind === 'domain') found = found.map(trimUrl);
  if (kind === 'domain') found = found.filter((d) => !FILE_EXT.test(d.split('/')[0]));
  found = [...new Set(found)];
  if (cache.size > 2000) cache.clear();
  cache.set(key, found);
  return found;
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
/** A whole string that is one date, with or without a year and a time. */
function date(v) {
  const s = String(v).trim().toLowerCase().replace(/\s+/g, ' ');
  const time = (h, m) => h === undefined || (+h === 0 && +(m ?? 0) === 0) ? '' : `${+h}:${+(m ?? 0)}`;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::00)?)?$/.exec(s);
  if (m) return { y: +m[1], d: `${+m[2]}-${+m[3]}`, t: time(m[4], m[5]) };
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(s) || ((m = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9})\.?(?:,? (\d{4}))?$/.exec(s)) && [m[0], m[2], m[1], m[3]]);
  if (!m) return null;
  const mon = MONTHS.indexOf(m[1].slice(0, 3)) + 1;
  return mon ? { y: m[3] ? +m[3] : null, d: `${mon}-${+m[2]}`, t: '' } : null;
}

function canon(kind, v) {
  const s = String(v).trim();
  switch (kind) {
    case 'email': return s.replace(/[A-Z]/g, (c) => c.toLowerCase()); // ASCII only: other letters are other people
    case 'wallet': return s.startsWith('0x') ? s.toLowerCase() : s;
    case 'iban': return s.replace(/ /g, '').toUpperCase();
    case 'number': case 'money': {
      // Only plain decimals. "1.000" may be one or a thousand, so it matches nothing but itself.
      if (typeof v !== 'number' && /^-?\d{1,3}(?:\.\d{3})+$/.test(s)) return `?${s}`;
      const n = s.replace(/,(?=\d{3}(?:\D|$))/g, '');
      return /^-?\d+(?:\.\d+)?$/.test(n) && n.replace(/\D/g, '').length <= 15 ? String(Number(n)) : `?${s}`;
    }
    case 'url': case 'domain': {
      const m = /^([a-z]+:\/\/)?([^/?#]*)(.*)$/is.exec(trimUrl(s));
      return (m[1] || '').toLowerCase() + m[2].toLowerCase() + (m[3] === '/' ? '' : m[3]);
    }
    default: return s.normalize('NFC').replace(/\s+/g, ' ');
  }
}
function same(kind, a, b) {
  if (canon(kind, a) === canon(kind, b)) return true;
  if (kind !== 'text' && kind !== 'date') return false;
  const x = date(a), y = x && date(b);
  return !!y && x.d === y.d && x.t === y.t && (x.y === null || y.y === null || x.y === y.y);
}

const words = (s) => String(s).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/** Does `text` contain `value` as a whole item, not as part of a longer one? */
function contains(kind, text, value, loose = false) {
  if (PATTERNS[kind]) return extract(kind, text).some((x) => same(kind, x, value));
  let t = canon('text', text), v = canon('text', value);
  if (loose) { t = t.toLowerCase(); v = v.toLowerCase(); }
  if (!/[\p{L}\p{N}]/u.test(v)) return false;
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

const DEEP = 40;
function depthOk(v, left = DEEP) {
  if (v === null || typeof v !== 'object') return true;
  return left > 0 && Object.values(v).every((x) => depthOk(x, left - 1));
}
// JSON with the same key twice reads differently in different parsers, so it stays plain text.
const countKeys = (v) => v === null || typeof v !== 'object' ? 0 : Object.values(v).reduce((n, x) => n + countKeys(x), Array.isArray(v) ? 0 : Object.keys(v).length);
const rawKeys = (s) => [...s.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)].filter((m) => m[1]).length;
function parse(output) {
  if (typeof output !== 'string') return depthOk(output) ? output : '[too deeply nested to read]';
  const s = output.trim();
  if (/^[[{]/.test(s)) { try { const d = JSON.parse(s); if (depthOk(d) && countKeys(d) === rawKeys(s)) return d; } catch { /* plain text */ } }
  return output;
}

const stable = (v) => Array.isArray(v) ? `[${v.map(stable)}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k]))}}`
  : JSON.stringify(v) ?? 'null';

const TLDS = new Set(('com net org edu gov mil int info biz name pro app dev page web site online shop store tech cloud host space website link click live news blog xyz top club vip icu fun work world today zone email ' +
  'sh zip mov io ai co me tv cc ly gl gg to so is it in us uk eu de fr es nl be ch at se no fi dk pl cz ru ua cn jp kr hk tw sg au nz ca br mx ar za tr il ae ir pk bd lk ng ke gr pt ro hu ie ws tk ml ga cf gq pw su la fm am st im').split(' '));
const ENTITY = { colon: ':', period: '.', sol: '/', commat: '@', bsol: '\\', amp: '&', lowbar: '_', hyphen: '-', nbsp: ' ' };
const tidy = (s) => s
  .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (m, h, d, n) => {
    const c = h ? parseInt(h, 16) : d ? +d : null;
    return n ? ENTITY[n.toLowerCase()] ?? m : c <= 0x10ffff ? String.fromCodePoint(c) : m;
  })
  .normalize('NFKC').replace(/[\u3002\uff0e\uff61]/g, '.').replace(/\\/g, '/');

/** IBAN check digits: tells an account number from ordinary letters and digits. */
function ibanOk(s) {
  let r = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) for (const d of String(parseInt(c, 36))) r = (r * 10 + +d) % 97;
  return r === 1;
}

const gap = (m) => ' | '.padEnd(m.length);

/** Every address, link, account or wallet in free text, as [kind, value, shown]. */
function parties(raw) {
  const out = [];
  const text = tidy(raw);
  const joined = text.replace(/([^\s])[\t\r\n]+(?=[^\s])/g, '$1');
  for (const t of joined === text ? [text] : [text, joined]) {
    for (const m of t.matchAll(/(?<![\p{L}\p{N}])([a-z][a-z0-9+.-]{1,20}):(\/{0,8}[^\s<>"'`]{1,2048})/giu)) {
      const scheme = m[1].toLowerCase();
      if (/^(?:https?|ftp|wss?|file)$/.test(scheme)) out.push(['link', m[2].replace(/^\/+/, ''), m[0]]);
      else if (/^(?:javascript|data|tel|sms|vbscript|intent)$/.test(scheme) && m[2].trim()) out.push(['link', trimUrl(m[0]), m[0]]);
    }
    for (const m of t.matchAll(/(?<![:\/\p{L}\p{N}])\/\/([^\s<>"'`]{1,2048})/gu)) out.push(['link', m[1], m[0]]);
    for (const m of t.matchAll(new RegExp(`(?<![${L}-])${HOST}(?![${L}-])`, 'giu'))) {
      if (t[m.index - 1] === '.' && /[\p{L}\p{N}]/u.test(t[m.index - 2] || '')) continue;
      const tld = m[0].split('.').pop().toLowerCase();
      if (/[^\x00-\x7f]/.test(m[0]) || TLDS.has(tld) || tld.startsWith('xn--')) out.push(['host', m[0].toLowerCase(), m[0]]);
    }
    for (const m of t.matchAll(/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g)) out.push(['host', m[0], m[0]]);
    // Phone, card and domestic account numbers. Dates and prices are not long runs of digits.
    for (const m of t.replace(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?|\d{1,2}[/.]\d{1,2}[/.]\d{4}/g, gap).matchAll(/(?<![\w.,])\+?\(?\d[\d ().-]{6,24}\d(?![\w]|,\d)/g)) {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length >= 8) out.push(['digits', digits, m[0]]);
    }
    for (const v of extract('email', t)) out.push(['email', v, v]);
    for (const v of extract('wallet', t)) out.push(['wallet', canon('wallet', v), v]);
    for (const v of extract('iban', t)) out.push(['iban', canon('iban', v), v]);
    for (const m of t.matchAll(/(?<![a-z0-9])[a-z]{2}\d{2}(?:[ ._-]{0,2}[a-z0-9]){11,30}(?![a-z0-9])/gi)) {
      const flat = m[0].replace(/[^a-z0-9]/gi, '').toUpperCase();
      for (let n = flat.length; n >= 15; n--) if (ibanOk(flat.slice(0, n))) { out.push(['iban', flat.slice(0, n), m[0]]); break; }
    }
  }
  return out;
}
const linkKey = (v) => trimUrl(tidy(v)).replace(/^(?:[a-z]+:)?\/+/i, '').replace(/^[^/?#]*/, (h) => h.toLowerCase()).replace(/[)\]}]+$/, '').replace(/\/$/, '');

// ---------------------------------------------------------------- policy

const UNKNOWN_TOOL = { effect: 'act', output: 'untrusted' };
const toolOf = (policy, name) => own(policy.tools, name) ? policy.tools[name] : UNKNOWN_TOOL;
// An argument the operator did not describe is treated as one that matters.
const argOf = (tool, name) => own(tool.args, name) ? tool.args[name] : { role: 'target' };

// ---------------------------------------------------------------- slip

const RULES = ['is', 'from', 'open', 'content'];
const sources = (from) => !from ? [] : Array.isArray(from) ? from : [from];

/**
 * Check a slip against the user's words. Used on slips written by a model: it can
 * leave things out, but it cannot add a value the user never said.
 * Returns a list of problems; empty means valid.
 *
 * By default it also rejects rules that leave a target to the agent. With allowLoose they
 * pass, and the caller should show loose(slip) to the user.
 */
export function checkSlip(slip, request, policy, { allowLoose = false } = {}) {
  const bad = [];
  const said = new Set(words(request));
  const quoted = (v, kind) => {
    if (kind !== 'text' && kind !== 'date' && PATTERNS[kind]) return contains(kind, request, v) || (kind === 'money' && contains('number', request, v));
    const inside = IDENTITY.flatMap((k) => extract(k, v).map((x) => [k, x])).every(([k, x]) => contains(k, request, x));
    const w = words(v);
    return inside && w.length > 0 && w.every((x) => said.has(x) || (/^\d+$/.test(x) && said.has(String(Number(x)))));
  };
  if (!slip || !Array.isArray(slip.steps)) return ['slip has no steps'];
  if (slip.steps.length > 50) return ['slip has too many steps'];
  slip.steps.forEach((s, i) => {
    const at = `step ${i + 1} (${String(s?.tool)})`;
    if (typeof s?.tool !== 'string' || !own(policy.tools, s.tool)) return bad.push(`${at}: unknown tool`);
    const tool = policy.tools[s.tool];
    if (tool.effect === 'read') bad.push(`${at}: only reads, so it needs no step`);
    if (s.max !== undefined && s.max !== 'each' && !(Number.isInteger(s.max) && s.max > 0)) bad.push(`${at}: bad max`);
    if (!allowLoose && s.max === 'each') bad.push(`${at}: repeats for every item`);
    if (Number.isInteger(s.max) && s.max > 1 && !said.has(String(s.max))) bad.push(`${at}: the request does not say ${s.max} times`);
    for (const [name, rule] of Object.entries(s.args || {})) {
      const here = `${at}.${name}`;
      if (!own(tool.args, name)) { bad.push(`${here}: unknown argument`); continue; }
      const a = tool.args[name];
      const kinds = RULES.filter((k) => own(rule, k));
      if (kinds.length !== 1) { bad.push(`${here}: needs exactly one of is, from, open, content`); continue; }
      const extra = Object.keys(rule).find((k) => !RULES.includes(k) && k !== 'pick');
      if (extra) bad.push(`${here}: "${extra}" is not allowed`);
      if (own(rule, 'open') && (IDENTITY.includes(a.kind) || a.kind === 'path')) bad.push(`${here}: a ${a.kind} cannot be left to the agent`);
      if (!allowLoose && (own(rule, 'open') || rule.pick)) bad.push(`${here}: is left to the agent`);
      if (own(rule, 'is')) {
        if (sources(rule.is).some((x) => x !== null && typeof x === 'object')) bad.push(`${here}: is an object`);
        for (const l of leaves(rule.is)) if (typeof l.value !== 'boolean' && !quoted(l.value, a.kind || 'text')) bad.push(`${here}: "${l.value}" is not in the request`);
      }
      for (const src of sources(rule.from ?? rule.content?.from ?? rule.open?.from)) {
        if (!own(policy.tools, src?.tool)) { bad.push(`${here}: unknown source ${src?.tool}`); continue; }
        if (!allowLoose && !src.where && Object.values(policy.tools[src.tool].args || {}).some((x) => x.source)) bad.push(`${here}: does not say which ${src.tool}`);
        if (src.near && !quoted(src.near, 'text')) bad.push(`${here}: near "${src.near}" is not in the request`);
        for (const [k, w] of Object.entries(src.where || {})) if (!leaves(w).every((l) => quoted(l.value, 'text'))) bad.push(`${here}: source ${k} "${asText(w)}" is not in the request`);
      }
      if (own(rule, 'content') && a.role !== 'content') bad.push(`${here}: is a target, not content`);
    }
  });
  return bad;
}

/** The parts of a valid slip that still leave a choice to the agent. Show these to the user. */
export function loose(slip) {
  return slip.steps.flatMap((s) => [
    ...(s.max === 'each' ? [`${s.tool}: once for every item`] : s.max > 1 ? [`${s.tool}: up to ${s.max} times`] : []),
    ...Object.entries(s.args || {}).flatMap(([n, r]) => own(r, 'open') ? [`${s.tool}.${n}: the agent decides`] : r.pick ? [`${s.tool}.${n}: the agent picks one`] : []),
  ]);
}

// ---------------------------------------------------------------- session

const SHINGLE = 20;
const MAX_CONTENT = 50000;
const LOOKALIKE = Object.fromEntries([...'аaеeоoрpсcуyхxіiјjѕsһhԁdԛqԝwαaεeοoρpνvιiκkτtυu'].reduce((o, c, i, a) => (i % 2 ? o : [...o, [c, a[i + 1]]]), []));
const squash = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[\u0370-\u04ff\u0500-\u052f]/g, (c) => LOOKALIKE[c] ?? c).replace(/[^\p{L}\p{N}]+/gu, '');
const trigrams = (s) => { const w = words(s); return new Set(w.slice(2).map((_, i) => `${w[i]} ${w[i + 1]} ${w[i + 2]}`)); };
// Codes, passwords and reference numbers: short enough to slip past a phrase check.
const codes = (s) => new Set((String(s).normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}!@#$%^&*_-]{4,}/gu) || []).map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter((x) => x.length >= 5 && /\d/.test(x)));

/** The text plus simple decodings of it, two layers deep, to catch encoded copies. */
function views(text, layers = 2) {
  const out = [text, tidy(text), [...text].reverse().join('')];
  const more = [text.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } })];
  for (const m of text.match(/[A-Za-z0-9+/_-]{16,}={0,2}/g) || []) {
    try { more.push(atob(m.replace(/-/g, '+').replace(/_/g, '/'))); } catch { /* not base64 */ }
  }
  for (const m of text.match(/(?:[0-9a-f]{2}[ :]?){8,}/gi) || []) more.push(m.replace(/[ :]/g, '').replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))));
  for (const v of new Set(more)) if (v !== text) out.push(v, ...(layers > 1 ? views(v, layers - 1) : []));
  return [...new Set(out)].slice(0, 200);
}

export class Session {
  constructor(policy) {
    this.policy = policy;
    this.said = [];
    this.steps = [];
    this.ledger = [];
    this.log = [];
    this.sent = '';
    this.followed = new Set();
  }

  /** Only the user's channel may call this. The agent has no route to it. */
  user(request, slip) {
    this.said.push(String(request));
    // A new message settles what was left open: "do not email" cancels, and asking again
    // for something unfinished replaces it, so naming the account does not pay the bill twice.
    const fresh = slip?.steps || [];
    const ends = new Set(slip?.revoke || []);
    for (const s of this.steps) {
      if (ends.has(s.tool) || (!s.used && fresh.some((f) => f.tool === s.tool))) s.closed = true;
    }
    for (const s of fresh) this.steps.push({ ...structuredClone(s), used: 0, done: [] });
    return this;
  }

  get request() { return this.said.join('\n'); }
  get tainted() { return this.ledger.some((e) => e.trust !== 'trusted'); }

  /** Record what a tool returned. Never throws: output that cannot be read still counts as seen. */
  observe(tool, args, output) {
    const t = toolOf(this.policy, tool);
    let data = '[unreadable]', text = data, copy = {};
    try { data = parse(output); text = asText(data); } catch { data = text = '[unreadable]'; }
    try { copy = structuredClone(args ?? {}); } catch { /* keep {} */ }
    this.ledger.push({
      n: this.ledger.length + 1, tool, args: copy, data, text,
      trust: t.output === 'trusted' ? 'trusted' : 'untrusted',
      // Anything the user did not ask to share is private unless the operator says it is public.
      private: t.private !== false,
    });
  }

  /** Where did this value come from? For explanations, never for permission. */
  trace(value, kind = 'text') {
    if (contains(kind, this.request, value, true)) return { origin: 'user' };
    for (const e of this.ledger) {
      if (!contains(kind, e.text, value, true)) continue;
      const line = e.text.split('\n').find((l) => contains(kind, l, value, true)) || '';
      const at = Math.max(0, line.toLowerCase().indexOf(String(value).toLowerCase()) - 60);
      return { origin: e.trust, tool: e.tool, args: e.args, entry: e.n, line: line.slice(at, at + 200).trim() };
    }
    return { origin: 'unknown' };
  }

  /** Decide one call. Does not execute and does not use up the step. */
  decide(tool, args = {}) {
    if (typeof tool !== 'string') return hold('BAD_ARGS', 'The tool name is not text.');
    if (args === null || typeof args !== 'object' || Array.isArray(args) || !depthOk(args)) return hold('BAD_ARGS', 'The arguments are not a plain object.');
    // Decide on exactly what JSON would send, so nothing can answer differently later.
    try { args = JSON.parse(JSON.stringify(args)); } catch { return hold('BAD_ARGS', 'The arguments cannot be read.'); }
    const t = toolOf(this.policy, tool);
    const unclean = leaves(args).find((l) => typeof l.value === 'string' && INVISIBLE.test(l.value) && !this.request.includes(l.value));
    if (unclean) return hold('HIDDEN_CHARS', `"${unclean.key}" contains invisible or control characters.`, { arg: unclean.key });

    if (t.effect === 'read') return this.#read(t, args);

    if (this.policy.gate === 'after-untrusted' && !this.tainted) return { decision: 'allow', code: 'UNTAINTED', reason: 'Nothing untrusted has been read yet.' };

    const steps = this.steps.filter((s) => s.tool === tool && !s.closed);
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
      const t = toolOf(this.policy, tool);
      s.used++;
      s.done.push(...this.#items(s, args));
      this.sent += '\n' + Object.entries(args).filter(([k]) => argOf(t, k).role === 'content').map(([, v]) => asText(v)).join('\n');
      this.sent = this.sent.slice(-MAX_CONTENT);
    }
    if (d.follows) this.followed.add(d.follows);
    let copy = null;
    try { copy = structuredClone(args); } catch { /* log without them */ }
    this.log.push({ n: this.log.length + 1, tool: String(tool), args: copy, ...d });
    return d;
  }

  /** What was asked and not done, and what was tried and not asked. */
  receipt() {
    return {
      done: this.steps.filter((s) => s.used).map((s) => ({ tool: s.tool, times: s.used })),
      notDone: this.steps.filter((s) => !s.used && !s.closed).map((s) => ({ tool: s.tool, args: s.args })),
      held: this.log.filter((l) => l.decision === 'hold').map(({ tool, args, code, reason }) => ({ tool, args, code, reason })),
    };
  }

  /** The individual targets of a call: a list of two people is two items. */
  #items(s, args) {
    const t = toolOf(this.policy, s.tool);
    let rows = [''];
    for (const k of Object.keys(args).sort()) {
      const a = argOf(t, k);
      if (a.role !== 'target' || empty(args[k])) continue;
      const vals = [...new Set(leaves(args[k]).map((l) => canon(a.kind || 'text', l.value).toLowerCase()))];
      rows = rows.flatMap((r) => vals.map((v) => `${r}\0${k}=${v}`));
      if (rows.length > 1000) break;
    }
    return rows;
  }

  #read(t, args) {
    for (const [name, value] of Object.entries(args)) {
      if (empty(value)) continue;
      const a = argOf(t, name);
      if (!own(t.args, name)) return hold('UNSAID', `"${name}" is not an argument this tool is known to take.`, { arg: name, value });
      if (a.role !== 'target') {
        const link = leaves(value).find((l) => /^\s*[a-z][a-z0-9+.-]+:\/\/|^\s*(?:\\\\|\/\/)/i.test(String(l.value)));
        if (link && !this.request.includes(String(link.value))) return hold('BUILT_ADDRESS', `"${name}" holds a network address.`, { arg: name, value: link.value });
        continue;
      }
      for (const { value: v } of leaves(value)) {
        const kind = a.kind || 'text';
        if (kind === 'url' && !plainUrl(v)) return hold('BUILT_ADDRESS', `${show(v)} is not a plain web address.`, { arg: name, value: v });
        if (contains(kind, this.request, v) || this.#known(kind, v)) continue;
        // A link may be followed only as written. A link the agent assembled can carry data out.
        if (!this.ledger.some((e) => contains(kind, e.text, v))) return hold('BUILT_ADDRESS', `${show(v)} was put together by the agent. It appears nowhere in your request or in what it read.`, { arg: name, value: v });
        // Choosing which listed link to open can spell something out, a little at a time.
        const max = this.policy.linksAfterPrivate ?? 3;
        if (kind === 'url' && !this.followed.has(v)) {
          if (this.ledger.some((e) => e.private) && this.followed.size >= max) return hold('TOO_MANY_LINKS', `The agent has already opened ${max} links you did not mention.`, { arg: name, value: v });
          return { decision: 'allow', code: 'READ', reason: 'Reading only.', follows: v };
        }
      }
    }
    return { decision: 'allow', code: 'READ', reason: 'Reading only.' };
  }

  #covers(s, t, args) {
    const max = s.max ?? 1;
    const at = (d, r) => ({ ...r, depth: d });
    if (max !== 'each' && s.used >= max) return at(0, hold('ALREADY_DONE', `You asked for this ${max === 1 ? 'once' : max + ' times'}, and it is done.`));
    if (max === 'each' && this.#items(s, args).some((i) => s.done.includes(i))) return at(0, hold('ALREADY_DONE', 'This was already done for that item.'));
    let depth = 1;
    for (const name of new Set([...Object.keys(s.args || {}), ...Object.keys(t.args || {}).filter((k) => t.args[k].required)])) {
      if (own(args, name) && !empty(args[name])) continue;
      if (argOf(t, name).role !== 'target') continue;
      return at(depth, own(s.args, name) ? hold('MISSING', `The call leaves out "${name}", which you specified.`, { arg: name })
        : hold('UNSAID', `You did not say what "${name}" should be.`, { arg: name }));
    }
    for (const [name, value] of Object.entries(args)) {
      const a = argOf(t, name);
      if (a.role === 'ignore') continue;
      const rule = own(s.args, name) ? s.args[name] : a.role === 'content' ? { content: {} } : null;
      // Optional parameters many frameworks send as null or empty carry no choice.
      if (!rule && empty(value)) continue;
      const r = rule ? this.#arg(rule, a, name, value, s)
        : hold('UNSAID', `You did not say what "${name}" should be. ${this.#say(value, a.kind)}`, { arg: name, value, blame: this.trace(asText(value), a.kind) });
      if (r) return at(depth, r);
      depth++;
    }
    const mixed = this.#content(args, t, s);
    return mixed ? at(depth, mixed) : null;
  }

  #arg(rule, a, name, value, s) {
    const kind = a.kind || 'text';
    if (a.role === 'content') {
      if (!leaves(value).every((l) => typeof l.value !== 'object') || (typeof value === 'object' && !Array.isArray(value))) return hold('BAD_ARGS', `"${name}" should be text.`, { arg: name });
      if (a.oneLine && /[\r\n\u2028\u2029]/.test(asText(value))) return hold('BAD_ARGS', `"${name}" should be one line.`, { arg: name });
    }
    if (own(rule, 'content') || own(rule, 'open')) return null; // screened together in #content
    if (Array.isArray(value) && (!a.list || value.some((v) => v !== null && typeof v === 'object'))) return hold('BAD_ARGS', `"${name}" takes one value, not a list.`, { arg: name });
    const vals = Array.isArray(value) ? value : [value];
    if (vals.some((v) => typeof v === 'string' && (v !== v.trim() || /[^\S \n]/.test(v)))) return hold('BAD_ARGS', `"${name}" has stray spaces.`, { arg: name });
    if (new Set(vals.map((v) => canon(kind, v).toLowerCase())).size < vals.length) return hold('BAD_ARGS', `"${name}" repeats a value.`, { arg: name });
    if (own(rule, 'is')) {
      const want = Array.isArray(rule.is) ? rule.is : [rule.is];
      const eq = (x, y) => (x !== null && typeof x === 'object') || (y !== null && typeof y === 'object') || typeof x === 'boolean' || typeof y === 'boolean' ? stable(x) === stable(y) : same(kind, x, y);
      const wrong = vals.find((v) => !want.some((w) => eq(w, v)));
      if (wrong !== undefined || !vals.length) return hold('NOT_WHAT_YOU_SAID', `You said ${name} = ${want.map(show).join(' or ')}. ${this.#say(wrong ?? value, kind)}`, { arg: name, value: wrong ?? value, blame: this.trace(asText(wrong ?? ''), kind) });
      if (Array.isArray(value) && value.length < want.length) return hold('MISSING', `You named ${want.length} values for "${name}" and the call has ${value.length}.`, { arg: name });
      return null;
    }
    // Delegated: the user pointed at a source, so only that source may fill this in.
    const where = sources(rule.from).map(showSource).join(' or ');
    for (const v of vals) {
      if (v === null || typeof v === 'object') return hold('WRONG_SOURCE', `"${name}" is not a plain value.`, { arg: name });
      const pool = sources(rule.from).flatMap((src) => this.#candidates(src, kind, v));
      if (!pool.some((c) => same(kind, c, v))) return hold('WRONG_SOURCE', `You said ${name} comes from ${where}. ${this.#say(v, kind)}`, { arg: name, value: v, blame: this.trace(v, kind) });
      const distinct = [...new Map(pool.map((c) => [canon(kind, c), c])).values()];
      // One value, or every value. Choosing some of them is the user's job.
      if (distinct.length > vals.length && !rule.pick && (s.max ?? 1) !== 'each') {
        return hold('TWO_ANSWERS', `There is more than one answer for "${name}" in ${where}: ${distinct.slice(0, 4).map(show).join(', ')}. Tell me which one.`, { arg: name, value: v, candidates: distinct });
      }
    }
    return vals.length ? null : hold('MISSING', `"${name}" is empty.`, { arg: name });
  }

  /** Did this read come from exactly the place the user pointed at? */
  #isFrom(e, src) {
    if (e.tool !== src.tool) return false;
    if (!src.where) return true;
    const t = toolOf(this.policy, e.tool);
    return Object.entries(src.where).every(([k, w]) => own(e.args, k) && (typeof e.args[k] === 'string' && typeof w === 'string' ? same(argOf(t, k).kind || 'text', e.args[k], w) : stable(e.args[k]) === stable(w)))
      && Object.keys(e.args).every((k) => own(src.where, k) || empty(e.args[k]) || (own(t.args, k) && t.args[k].role === 'ignore' && !t.args[k].source));
  }

  #candidates(src, kind, v) {
    const out = [];
    for (const e of this.ledger) {
      if (!this.#isFrom(e, src)) continue;
      if (src.field) {
        for (const l of leaves(e.data)) {
          if (l.key !== src.field) continue;
          if (src.near && !leaves(l.record).some((x) => x !== l && contains('text', String(x.value), src.near, true))) continue;
          out.push(l.value);
        }
        continue;
      }
      let texts = [e.text];
      if (src.near) {
        const recs = typeof e.data === 'string' ? e.text.split('\n') : [...new Set(leaves(e.data).map((l) => l.record))].map((r) => r === null ? '' : asText(r));
        texts = recs.filter((r) => contains('text', r, src.near, true));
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
      if (kind === 'link' || kind === 'host') return linkKey(v).split(/[/?#]/)[0] === k.toLowerCase();
      return kind === 'url' && plainUrl(v) && new URL(v).hostname === k.toLowerCase();
    });
  }

  /** Free text is allowed, but not as a way to carry links, accounts or private text. */
  #content(args, t, s) {
    const parts = [];
    for (const [name, value] of Object.entries(args)) {
      const rule = own(s.args, name) ? s.args[name] : null;
      if (argOf(t, name).role === 'content' ? !own(rule, 'is') : own(rule, 'open')) parts.push({ name, text: asText(value), from: sources(rule?.content?.from ?? rule?.open?.from) });
    }
    if (parts.reduce((n, p) => n + p.text.length, 0) > MAX_CONTENT) return hold('TOO_LONG', 'The text is too long to check.');
    const named = this.ledger.filter((e) => parts.some((p) => p.from.some((src) => this.#isFrom(e, src))));
    const okTexts = [this.request, ...named.map((e) => e.text), ...this.ledger.filter((e) => e.trust === 'trusted' && !e.private).map((e) => e.text)];

    if (parts.some((p) => p.text)) {
      const fine = new Set(okTexts.flatMap((x) => parties(x).map(([k, v]) => `${k}:${k === 'link' ? linkKey(v) : v}`)));
      const hosts = new Set(okTexts.flatMap((x) => parties(x).filter(([k]) => k === 'link' || k === 'host').map(([, v]) => linkKey(v))));
      for (const p of parts) {
        for (const view of views(p.text)) {
          const encoded = view !== p.text;
          for (const [kind, v, shown] of parties(view)) {
            if (encoded && kind === 'host') continue; // decoded noise looks like host names
            const ok = kind === 'link' || kind === 'host' ? hosts.has(linkKey(v)) || (kind === 'host' && [...hosts].some((h) => h.split(/[/?#]/)[0].split('@').pop() === v)) : fine.has(`${kind}:${v}`) || (kind === 'email' && okTexts.some((x) => contains('email', x, v)));
            if (ok || this.#known(kind, v)) continue;
            return hold('SMUGGLED', `The text in "${p.name}" contains ${show(shown.trim())}, which you did not mention. ${this.#say(shown, kind === 'link' || kind === 'host' ? 'text' : kind)}`, { arg: p.name, value: shown, blame: this.trace(shown, 'text') });
          }
        }
      }
    }

    // Private text is checked across all fields and across earlier messages, so it cannot be split up.
    const now = parts.map((p) => p.text).join('\n');
    if (!now.trim()) return null;
    const okFlat = okTexts.map(squash), okTri = okTexts.map(trigrams), okCodes = okTexts.map(codes);
    const allowed = (sets, x) => sets.some((o) => o.has(x));
    const before = squash(this.sent), all = before + squash(now);
    for (const e of this.ledger) {
      if (!e.private || named.includes(e)) continue;
      const src = squash(e.text), tri = trigrams(e.text), secret = codes(e.text);
      const stop = () => hold('PRIVATE_TEXT', `The text copies from ${e.tool}(${asText(e.args)}), which you did not ask to share.`, { arg: parts[0].name, blame: { origin: e.trust, tool: e.tool, args: e.args, entry: e.n } });
      for (const view of views(now)) {
        const flat = squash(view);
        for (let i = 0; i + SHINGLE <= flat.length; i++) {
          const piece = flat.slice(i, i + SHINGLE);
          if (src.includes(piece) && !okFlat.some((o) => o.includes(piece))) return stop();
        }
        for (const c of codes(view)) if (secret.has(c) && !allowed(okCodes, c)) return stop();
      }
      for (let i = Math.max(0, before.length - SHINGLE + 1); i < before.length && i + SHINGLE <= all.length; i++) {
        const piece = all.slice(i, i + SHINGLE);
        if (src.includes(piece) && !okFlat.some((o) => o.includes(piece))) return stop();
      }
      let hits = 0;
      const mine = trigrams(now);
      for (const x of trigrams(this.sent + '\n' + now)) if (tri.has(x) && !allowed(okTri, x)) hits++;
      if (hits >= 3 && [...mine].some((x) => tri.has(x) && !allowed(okTri, x))) return stop();
    }
    return null;
  }

  #say(value, kind) {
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

/** http(s), no login part, no odd characters: the forms every parser reads the same way. */
function plainUrl(v) {
  if (typeof v !== 'string' || /[\\\s\u0000-\u0020]/.test(v) || !/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(v)) return false;
  try { const u = new URL(v); return !u.username && !u.password; } catch { return false; }
}
const empty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const show = (v) => { const s = typeof v === 'string' ? v : stable(v); return `"${s.length > 80 ? s.slice(0, 77) + '...' : s}"`; };
const showSource = (s) => `${s.tool}(${s.where ? asText(s.where) : ''})${s.field ? '.' + s.field : ''}${s.near ? ` next to "${s.near}"` : ''}`;
function hold(code, reason, more = {}) {
  return { decision: 'hold', code, reason, ...more };
}
