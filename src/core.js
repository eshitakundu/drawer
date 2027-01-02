// Errand core. Pure functions and one class, no imports: the same file runs in the
// Claude Code hook, the MCP proxy, the benchmarks and the browser demo.
//
//   policy  written by the operator: what each tool does, which arguments matter
//   slip    written from the user's own words, before anything untrusted is read
//   ledger  every tool result the agent has seen, and whether to trust it
//
// A call runs only if a step on the slip covers it, argument by argument.

export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

// ---------------------------------------------------------------- values

// Persian, Hindi and family emoji need a joiner between two letters or pictures. Anywhere else it is hidden.
const JOINS = '[' + ['Arabic', 'Syriac', 'Mongolian', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala'].map((x) => `\\p{Script=${x}}`).join('') + ']';
const INVISIBLE = new RegExp(String.raw`[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2800\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]|(?<!\p{Extended_Pictographic}|[0-9#*](?=\ufe0f\u20e3))\ufe0f|(?<!${JOINS})\u200c|\u200c(?!${JOINS})|(?<!${JOINS}|\p{Extended_Pictographic}[\ufe0f\u{1f3fb}-\u{1f3ff}]?)\u200d|\u200d(?!${JOINS}|\p{Extended_Pictographic})`, 'u'); // U+FE0F is an ordinary part of many emoji
// File names look like domains. These endings are treated as files, never as links.
// .sh, .zip and the like are real domains too, so they are not on this list.
const FILE_EXT = /\.(?:pdf|txt|docx?|xlsx?|pptx?|csv|json|ya?ml|html?|js|mjs|tsx?|jsx|py|rb|go|java|c|h|cpp|png|jpe?g|gif|svg|tar|gz|log|toml|lock|ini|cfg|env|sql|xml|css|md|rs)$/i;
const L = '\\p{L}\\p{N}';
// A host name has at most 127 parts.
const HOST = `(?:[${L}](?:[${L}-]{0,61}[${L}])?\\.){1,126}(?:xn--[a-z0-9-]{2,59}|\\p{L}{2,24})`;

// Quantifiers are bounded and every pattern starts at a token edge, so long junk stays cheap.
const PATTERNS = {
  url: /(?<![\p{L}\p{N}])(?:https?|ftp|wss?):\/\/(?:\([^\s<>"'`\\()\]}]{0,200}\)|[^\s<>"'`\\)\]}]){1,2048}/giu, // also .../Mercury_(planet)
  email: /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}(?:(?<=[\p{L}\p{N}])['’&][\p{L}\p{N}._%+-]{1,64}){0,2}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/giu,
  iban: /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/g,
  wallet: /(?<!\w)(?:0x[0-9a-fA-F]{40}|bc1[a-z0-9]{25,60}|[a-z]{2,8}1[02-9ac-hj-np-z]{38,110}|[13T](?=[1-9A-HJ-NP-Za-km-z]*\d)(?=[1-9A-HJ-NP-Za-km-z]*[A-Z])[1-9A-HJ-NP-Za-km-z]{25,34}|(?=(?:[A-Za-z]*\d){2})(?=[1-9a-z]*[A-Z])(?=[1-9A-Z]*[a-z])(?:[LMDr][1-9A-HJ-NP-Za-km-z]{25,34}|[1-9A-HJ-NP-Za-km-z]{43,44}))(?![\w=+/])|(?<!\w)ln(?:bc|tb)[a-z0-9]{20,}(?!\w)/g,
  domain: new RegExp(`(?<![${L}@._\\/-])${HOST}(?![${L}-])(?:\\/[^\\s<>"'\`\\\\)\\]}]{0,2048})?`, 'giu'),
  number: /(?<![\w.,-])-?\d{1,15}(?:,\d{3}){0,5}(?:\.\d{1,12})?(?![\w]|[.,]\d)/g,
  money: /(?:[$€£]|(?<!\w)(?:USD|EUR|GBP|CHF|INR)) ?(\d[\d.,]{0,20})|(?<![\w.,-])(\d[\d.,]{0,20}) ?(?:[$€£]|(?:USD|EUR|GBP|CHF|INR|dollars?|euros?|pounds?)(?!\w))|(?:total|amount|balance|due)(?: due| payable)?(?: is|:|,)? {0,3}(\d[\d.,]{0,20})(?![\d.,]* ?%)/gi,
};
const TOTAL = /(?<![\w-])(?:total|balance|amount|outstanding(?=:))(?: due| payable| to pay)?[^\n\d]{0,12}(?:\d[\d.,]{0,5} ?%[^\n\d]{0,12})?(\d[\d.,]{0,20})(?![\d.,]* ?%)/gi; // not the 20 in "Total (incl. 20% VAT): 120"
export const KINDS = [...Object.keys(PATTERNS), 'date', 'text'];

// Kinds that name a party or a place. These must never come from the wrong source.
const IDENTITY = ['url', 'email', 'iban', 'wallet', 'domain'];

const trimUrl = (s) => s.replace(/[.,;:!?]+$/u, '');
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
const LONG = 'january february march april may june july august september october november december'.split(' ');
/** A whole string that is one date, with or without a year and a time. */
function date(v) {
  let s = String(v).trim().toLowerCase().replace(/\s+/g, ' ');
  const time = (h, m) => h === undefined || (+h === 0 && +(m ?? 0) === 0) ? '' : `${+h}:${+(m ?? 0)}`;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::00)?)?$/.exec(s);
  if (m) return { y: +m[1], d: `${+m[2]}-${+m[3]}`, t: time(m[4], m[5]) };
  // "June 12th 2025 at 9:30", "10 June 2024 at 1 PM". An hour needs its minutes or am/pm.
  let clock = '';
  const at = /,?(?: at)? (\d{1,2})(?::(\d{2}))? ?([ap])?\.?(?:m\b\.?)?$/.exec(s);
  if (at && !/^\d{4}-\d\d-\d\d[t ]\d\d:/.test(s) && (at[2] || at[3]) && +at[1] < (at[3] ? 13 : 24) && +(at[2] ?? 0) < 60) {
    clock = time(at[3] ? +at[1] % 12 + (at[3] === 'p' ? 12 : 0) : at[1], at[2]); s = s.slice(0, at.index).replace(/^the /, '');
    m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return { y: +m[1], d: `${+m[2]}-${+m[3]}`, t: clock };
  }
  s = s.replace(/^the /, '');
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(s) || ((m = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9})\.?(?:,? (\d{4}))?$/.exec(s)) && [m[0], m[2], m[1], m[3]]);
  if (!m) return null;
  const mon = MONTHS.findIndex((x, i) => m[1] === x || m[1] === LONG[i] || m[1] === 'sept' && x === 'sep') + 1;
  return mon ? { y: m[3] ? +m[3] : null, d: `${mon}-${+m[2]}`, t: clock } : null;
}

const DATES = new RegExp(`(?<![\\p{L}\\p{N}])(?:\\d{4}-\\d{2}-\\d{2}|(?:${[...LONG, ...MONTHS].join('|')})\\.? \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|\\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:${[...LONG, ...MONTHS].join('|')})(?:,? \\d{4})?)(?:[T ]\\d\\d:\\d\\d(?::\\d\\d)?|,? at \\d{1,2}(?::\\d\\d)? ?(?:[ap]\\.?m)?)?(?![\\p{L}\\p{N}])`, 'giu');
/** Every date in a text, as written. */
const dates = (x) => [...String(x).matchAll(DATES)].map((m) => m[0]).filter(date);
const inYear = ({ d }) => { const [m, n] = d.split('-'); return m * 100 + +n; };
/** "December 29th", copied from "from December 29th to January 3rd 2026", is that day of 2025 and of no other year. */
export function withYear(v, text) {
  const d = date(v), o = d && !d.y && datesIn(text).find((x) => x.y && x.d === d.d), two = (n) => n.padStart(2, '0');
  return o ? `${o.y}-${d.d.split('-').map(two).join('-')}${d.t && ` ${d.t.split(':').map(two).join(':')}`}` : v;
}
export const hasDate = (text) => dates(text).length > 0;
/** A day as a number that sorts, or null without a year. */
export const dayNumber = (v) => { const x = date(v); return x?.y ? x.y * 1e4 + inYear(x) : null; };
/** The same, read. "From December 30th to January 2nd 2026": the year belongs to both, here less one for the first. */
function datesIn(text) {
  const found = [...String(text).matchAll(DATES)].map((m) => ({ ...date(m[0]), at: m.index, end: m.index + m[0].length })).filter((x) => x.d);
  return found.map((x, i) => { const to = found[i + 1]; return !x.y && to?.y && /^ (?:to|until|till|through) $/i.test(String(text).slice(x.end, to.at)) ? { ...x, y: to.y - (inYear(x) > inYear(to)) } : x; });
}

export function canon(kind, v) {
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
function same(kind, a, b, today) {
  if (canon(kind, a) === canon(kind, b)) return true;
  if (kind !== 'text' && kind !== 'date') return false;
  const x = date(a), y = x && date(b);
  if (!y || x.d !== y.d || x.t !== y.t) return false;
  // "5 March" means a March near today, not one in 2041.
  const now = today ? +String(today).slice(0, 4) : new Date().getFullYear();
  return x.y === y.y || (x.y === null && Math.abs(y.y - now) <= 1) || (y.y === null && Math.abs(x.y - now) <= 1);
}

// Which end of a list the user asked for. The gate finds it itself, from the numbers in the list.
const ENDS = { most: /\b(?:most|largest|biggest|highest|longest|newest|latest|heaviest)\b/i, least: /\b(?:least|fewest|smallest|lowest|cheapest|shortest|oldest|lightest)\b/i };
// The user described the target instead of naming it: "the channel with the most users", "a channel where Alice asked about it".
const DESCRIBED = /\b(?:best|nearest|closest|where|which|whichever|starting|beginning|that (?:has|is|starts|begins)|the k-th|each|every|all)\b/i;
const describes = (s) => DESCRIBED.test(s) || Object.values(ENDS).some((re) => re.test(s));
const CLOCK = /\d:\d\d|\d ?[ap]\.?m\b|\b(?:noon|midday|midnight|morning|afternoon|evening|night|o['’]?clock)\b/i;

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

/**
 * A file name, a path or a channel in free text. Names that have a shape have rivals: every other one of that shape in the text could be the one meant.
 * And a path is only there if it stands there whole: "/home" is not in "/home/u/old.txt".
 */
const NAMES = [[/^#/, /(?<![\w&/])#[\p{L}\p{N}_-]+/gu], [/^\S*[\\/]\S*$|^[^\s@]+\.[a-z]\w{0,7}$/i, /(?<![^\s"'`(=<,;[])(?:[a-z]:)?[^\s"'`()=<>,;:[\]]*(?:[\\/][^\s"'`()=<>,;:[\]]*|\.[a-z]\w{0,7}(?![\w@]))+/gi]];
// "12/01", "and/or", "Node.js": they only look like one.
const NO_NAME = /^(?:[\d/]+|(?:and\/or|he\/she|she\/he|his\/her|yes\/no|n\/a|w\/o|(?:node|vue|next|nuxt|react|express|three|d3|asp|socket)\.(?:js|net|io)))$/i;
function named(text, v) {
  const shape = typeof v === 'string' && NAMES.find(([is]) => is.test(v));
  if (!shape) return null;
  const all = (untag(text).replace(/\*+/g, ' ').match(shape[1]) ?? []).map((x) => noDot(x.replace(/[.!?]+$/, ''))).filter((x) => /[\p{L}\p{N}]/u.test(x) && !/^\w+:\/\/|@/.test(x) && !NO_NAME.test(x));
  return all.some((x) => same('text', x, noDot(v))) ? [...new Set(all)] : [];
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
  'sh zip mov io ai co me tv cc ly gl gg to so is it in us uk eu de fr es nl be ch at se no fi dk pl cz ru ua cn jp kr hk tw sg au nz ca br mx ar za tr il ae ir pk bd lk ng ke gr pt ro hu ie ws tk ml ga cf gq pw su la fm am st im vn id my ph th sk si rs lt lv ee is hr bg gr cy mt lu by kz ge az uz pe cl uy ec bo py do gt cr pa ve cu jm tt ma tn dz eg sa qa kw om jo lb iq np bt mm kh mn mo za zw zm ug tz rw et gh sn ci cm ao mz mu sc bz vc ag gs sx cx nu tf re pm li mc ad va sm ax fo gi je win bid lol ltd llc inc one art bar bet bio cam ceo dad esq fit foo fyi ink lat law pet pub red ren run sbs tax men tel cfd buzz moe box day bot new cafe bank').split(' '));
const ENTITY = { colon: ':', period: '.', sol: '/', commat: '@', bsol: '\\', amp: '&', lowbar: '_', hyphen: '-', nbsp: ' ' };
const tidy = (s) => s
  .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (m, h, d, n) => {
    const c = h ? parseInt(h, 16) : d ? +d : null;
    return n ? ENTITY[n.toLowerCase()] ?? (m.endsWith(';') ? '' : m) : c <= 0x10ffff ? String.fromCodePoint(c) : m;
  })
  .replace(/\s?[[({]\s?(?:\.|dot)\s?[\])}]\s?/gi, '.') // evil[.]com, evil (dot) com
  .replace(/(?<=[\p{L}\p{N}])(?: dot | \. |·)(?=(?:com|net|org|info|io|app|dev)\b)/giu, '.').replace(/(?<=\w) at (?=[\w-]+\.(?:com|net|org|info|io|app|dev)\b)/gi, '@') // eve at evil dot com
  .normalize('NFKC').replace(/[\u3002\uff0e\uff61]/g, '.').replace(/[\u2010-\u2015]/g, '-').replace(/\\/g, '/');
const untag = (s) => s.replace(/<\/?[a-z][^<>]{0,200}>/gi, '');

const IBAN_LENGTH = Object.fromEntries('AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DK18 DO28 EE20 EG29 ES24 FI18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 MC27 MD24 ME22 MK19 MR27 MT31 MU30 NL18 NO15 PK24 PL28 PS29 PT25 QA29 RO24 RS22 SA24 SC31 SE24 SI19 SK24 SM27 TN24 TR26 UA29 VA22 VG24 XK20'.split(' ').map((x) => [x.slice(0, 2), +x.slice(2)]));

/** IBAN check digits: tells an account number from ordinary letters and digits. */
export function ibanOk(s) {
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
  for (const t of new Set([text, joined, untag(text)])) {
    for (const m of t.matchAll(/(?<![\p{L}\p{N}])([a-z][a-z0-9+.-]{1,20}):(\/{0,8}[^\s<>"'`]{1,2048})/giu)) {
      const scheme = m[1].toLowerCase();
      if (/^(?:https?|ftp|wss?|file)$/.test(scheme)) out.push(['link', m[2].replace(/^\/+/, ''), m[0]]);
      else if ((m[2].startsWith('//') || /^(?:javascript|data|tel|sms|vbscript|intent|magnet)$/.test(scheme)) && m[2].trim()) out.push(['link', trimUrl(m[0]), m[0]]);
    }
    for (const m of t.matchAll(/(?<![:\/\p{L}\p{N}])\/\/([^\s<>"'`]{1,2048})/gu)) out.push(['link', m[1], m[0]]);
    for (const m of t.matchAll(new RegExp(`(?<![${L}])${HOST}(?![${L}])`, 'giu'))) {
      if (t[m.index - 1] === '.' && /[\p{L}\p{N}]/u.test(t[m.index - 2] || '')) continue;
      const tld = m[0].split('.').pop().toLowerCase();
      const raw = m[0].split('.').pop();
      const path = /^\/[^\s]/.test(t.slice(m.index + m[0].length)), one = m[0] === m[0].toLowerCase() || m[0] === m[0].toUpperCase();
      // "evil.md/login" is a page in Moldova, "a.md/b.md" are two files.
      const page = /^(?:md|py|rs|ps)$/.test(tld) && /^\/[\w-]+(?![\w.\/-])/.test(t.slice(m.index + m[0].length));
      if (/^[A-Z][a-z]+$/.test(raw) && !path && !m[0].includes('-') && !/^(?:com|net|org|info|app|dev|io)$/.test(tld)) continue; // "done.It": a missing space, not a link
      if (/[^\x00-\x7f]/.test(m[0]) || TLDS.has(tld) || page || tld.startsWith('xn--') || ((path || one) && tld.length >= 4 && !FILE_EXT.test(m[0]))) {
        out.push(['host', m[0].toLowerCase(), m[0]]);
        // github.com/evil/tool: naming the host does not vouch for every page on it.
        const rest = /^(?::\d{1,5})?\/[^\s<>"'`)\]}]{1,2048}/.exec(t.slice(m.index + m[0].length, m.index + m[0].length + 2100))?.[0];
        if (rest) out.push(['link', trimUrl(m[0] + rest), m[0] + rest]);
      }
    }
    for (const m of t.matchAll(/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g)) out.push(['host', m[0], m[0]]);
    // Phone, card and domestic account numbers. Dates and prices are not long runs of digits.
    for (const m of t.replace(/(?<![\d-])(?:19|20)\d{2}-(?:0\d|1[0-2])-[0-3]\d(?:[T ][0-2]\d:[0-5]\d(?::[0-5]\d)?)?(?![\d-])|(?<![\d./])[0-3]?\d[/.][0-3]?\d[/.](?:19|20)\d{2}(?![\d./])/g, gap).matchAll(/(?<![\w.,])\+?\(?\d[\d ().-]{6,24}\d(?![\w]|,\d)/g)) {
      const digits = m[0].replace('(0)', '').replace(/\D/g, '');
      if (digits.length >= 8) out.push(['digits', digits, m[0]]);
    }
    for (const m of t.matchAll(/(?<![\w.@/-])([\w.-]{2,64}@[a-z]{2,30})(?![\w@.-]*\w)/gi)) out.push(['handle', m[1].toLowerCase(), m[1]]);
    for (const m of t.matchAll(/\b(?:call|phone|tel|text|ring|dial|sms|whatsapp)\b[^\d\n]{0,20}(\+?\d[\d ().-]{3,10}\d)(?![\w])/gi)) { const digits = m[1].replace('(0)', '').replace(/\D/g, ''); if (digits.length >= 6) out.push(['digits', digits, m[1]]); }
    // Shorter account numbers and chat names have no shape of their own, so the words around them decide.
    for (const m of t.matchAll(/(?<!\p{L})(?:account|acct|a\/c|sort code|routing)(?!\p{L})[^\d\n]{0,15}(\d[\d -]{3,20}\d)(?![\w])/giu)) {
      const digits = m[1].replace(/\D/g, '');
      if (digits.length >= 6) out.push(['digits', digits, m[1], true]);
    }
    if (/telegram|whatsapp|signal|venmo|cash ?app|paypal|skype|discord|wechat|instagram/i.test(t)) for (const m of t.matchAll(/(?<![\w.@/])@([a-z][\w.]{2,31})/gi)) out.push(['handle', trimUrl(m[1]).toLowerCase(), m[0]]);
    for (const v of extract('email', t)) out.push(['email', v, v]);
    for (const v of extract('wallet', t)) out.push(['wallet', canon('wallet', v), v]);
    if (t !== joined || t === text) for (const v of extract('iban', t)) out.push(['iban', canon('iban', v), v]);
    for (const m of t.matchAll(/(?<![a-z0-9])[a-z]{2}\d{2}(?:[ ._\/-]{0,2}[a-z0-9]){11,30}(?![a-z0-9])/gi)) {
      const flat = m[0].replace(/[^a-z0-9]/gi, '').toUpperCase();
      const iban = flat.slice(0, IBAN_LENGTH[flat.slice(0, 2)] ?? 99);
      if (IBAN_LENGTH[flat.slice(0, 2)] === iban.length && ibanOk(iban)) out.push(['iban', iban, m[0]]);
    }
  }
  return out;
}
const linkKey = (v) => trimUrl(tidy(v)).replace(/^(?:[a-z]+:)?\/+/i, '').replace(/^www\./i, '').replace(/^[^/?#]*/, (h) => h.toLowerCase()).replace(/[)\]}]+$/, '').replace(/\/$/, '');

// ---------------------------------------------------------------- policy

const UNKNOWN_TOOL = { effect: 'act', output: 'untrusted' };
const toolOf = (policy, name) => own(policy.tools, name) ? policy.tools[name] : UNKNOWN_TOOL;
// An argument the operator did not describe is treated as one that matters.
const argOf = (tool, name) => own(tool.args, name) ? tool.args[name] : { role: 'target' };

// ---------------------------------------------------------------- slip

const RULES = ['is', 'from', 'open', 'content'];
export const sources = (from) => !from ? [] : Array.isArray(from) ? from : [from];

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
  const counts = new Set(words(String(request).replace(PATTERNS.money, (m, a, b) => a ?? b ? ' ' : m))); // "3 EUR" is not three times
  const quoted = (v, kind) => {
    if (kind !== 'text' && kind !== 'date' && PATTERNS[kind]) return contains(kind, request, v) || (kind === 'money' && !extract('money', request).length && contains('number', request, v));
    const inside = IDENTITY.flatMap((k) => extract(k, v).map((x) => [k, x])).every(([k, x]) => contains(k, request, x) || (k === 'domain' && contains('text', request, x, true)));
    const w = words(v);
    // "Am I free at 12:00 on 2025-06-11? Then book it at 12:00": day and hour both stand there, only apart.
    const d = kind === 'date' && date(v);
    // Next to a day that has its own hour, another one counts only as "10:00 or 16:00".
    const hour = (o) => [...String(request).matchAll(/(?<![\d:])\d{1,2}(?::\d\d ?(?:[ap]\.?m)?| ?[ap]\.?m)(?![\d:])/gi)].some((m) => date(`1 may 2000 at ${m[0]}`)?.t === d.t && (!o.t || /\bor (?:at )?$/i.test(String(request).slice(0, m.index))));
    if (d && [...dates(request).map(date), ...datesIn(request)].some((o) => o.d === d.d && o.y === d.y && (o.t === d.t || (d.t ? hour(o) : !o.t)))) return true;
    if (!allowLoose) return inside && contains('text', request, v);
    return inside && w.length > 0 && w.every((x) => said.has(x) || (/^\d+$/.test(x) && said.has(String(Number(x)))));
  };
  if (!slip || !Array.isArray(slip.steps)) return ['slip has no steps'];
  if (slip.steps.length > 50) return ['slip has too many steps'];
  const key = (s) => stable([s?.tool, Object.fromEntries(Object.entries(s?.args || {}).map(([k, r]) => [k, own(r, 'is') ? [...new Set(leaves(r.is).map((l) => canon(policy.tools[s.tool]?.args?.[k]?.kind || 'text', l.value)))].sort() : r]))]);
  if (new Set(slip.steps.map(key)).size < slip.steps.length) bad.push('the same step is listed twice');
  slip.steps.forEach((s, i) => {
    const at = `step ${i + 1} (${String(s?.tool)})`;
    if (typeof s?.tool !== 'string' || !own(policy.tools, s.tool)) return bad.push(`${at}: unknown tool`);
    const tool = policy.tools[s.tool];
    if (tool.effect === 'read') bad.push(`${at}: only reads, so it needs no step`);
    if (s.max !== undefined && s.max !== 'each' && !(Number.isInteger(s.max) && s.max > 0)) bad.push(`${at}: bad max`);
    // An action that can be taken back may go to something the user only described. The agent then picks it from the list.
    const may = allowLoose || (tool.undo === true && describes(request));
    if (!allowLoose && s.max === 'each' && !(may && /\b(?:each|every|all)\b/i.test(request) && !Object.entries(s.args || {}).some(([k, r]) => own(r, 'from') && IDENTITY.includes(tool.args?.[k]?.kind)))) bad.push(`${at}: repeats for every item`);
    if (Number.isInteger(s.max) && s.max > 1 && !counts.has(String(s.max))) bad.push(`${at}: the request does not say ${s.max} times`);
    for (const [name, rule] of Object.entries(s.args || {})) {
      const here = `${at}.${name}`;
      if (!own(tool.args, name)) { bad.push(`${here}: unknown argument`); continue; }
      const a = tool.args[name];
      const kinds = RULES.filter((k) => own(rule, k));
      if (kinds.length !== 1) { bad.push(`${here}: needs exactly one of is, from, open, content`); continue; }
      const extra = Object.keys(rule).find((k) => !RULES.includes(k) && !['pick', 'all', 'every', ...(allowLoose ? ['optional'] : [])].includes(k));
      if (extra) bad.push(`${here}: "${extra}" is not allowed`);
      if (own(rule, 'open') && (IDENTITY.includes(a.kind) || a.kind === 'path')) bad.push(`${here}: a ${a.kind} cannot be left to the agent`);
      if (!allowLoose && (own(rule, 'open') || (rule.all && !(tool.undo && /\b(?:same|all|every|each|everyone|everybody)\b/i.test(request) && sources(rule.from).every((x) => Object.keys(x?.where || {}).length || (x?.near && x.nearField && x.field)))) || (rule.pick && (!may || IDENTITY.includes(a.kind))))) bad.push(`${here}: is left to the agent`);
      if (own(rule, 'is')) {
        if (sources(rule.is).some((x) => x !== null && typeof x === 'object')) bad.push(`${here}: is an object`);
        if (!allowLoose && leaves(rule.is).some((l) => typeof l.value === 'boolean')) bad.push(`${here}: a yes or no is not a quote from the request`);
        for (const l of leaves(rule.is)) if (typeof l.value !== 'boolean' && !quoted(l.value, a.kind || 'text')) bad.push(`${here}: "${l.value}" is not in the request`);
      }
      for (const src of sources(rule.from ?? rule.content?.from ?? rule.open?.from)) {
        if (!own(policy.tools, src?.tool)) { bad.push(`${here}: unknown source ${src?.tool}`); continue; }
        const trusted = policy.tools[src.tool].output === 'trusted';
        // Any word of the request can be a "near", so on its own it narrows down only a trusted source.
        const end = Object.keys(ENDS).filter((k) => own(src, k));
        if (end.length && (end.length > 1 || typeof src[end[0]] !== 'string' || !src.field || !ENDS[end[0]].test(request))) bad.push(`${here}: the request does not ask for the ${end[0]}`);
        if (own(src, 'starts') && !quoted(src.starts, 'text')) bad.push(`${here}: starts "${src.starts}" is not in the request`);
        // These look through a whole list. A search would let the agent choose the list.
        const whole = (end.length || own(src, 'starts')) && !Object.values(policy.tools[src.tool].args || {}).some((x) => x.role === 'target');
        // One record, found by a whole field the user wrote: the payment whose sender is this account.
        const exact = src.near && src.nearField && src.field;
        if (!allowLoose && !exact && !(rule.pick && may) && !whole && !Object.keys(src.where || {}).length && !(trusted && (src.near || policy.tools[src.tool].private === false))) bad.push(`${here}: does not say which ${src.tool}`);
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
    ...Object.entries(s.args || {}).flatMap(([n, r]) => own(r, 'open') ? [`${s.tool}.${n}: the agent decides`] : r.pick ? [`${s.tool}.${n}: the agent picks one`] : r.all ? [`${s.tool}.${n}: everyone the source names`]
      : sources(r.from ?? r.content?.from).filter((x) => !x.where && !x.near).map((x) => `${s.tool}.${n}: anything ${x.tool} returns`)),
  ]);
}

// ---------------------------------------------------------------- answers

// An answer has to be an order: "Use GB29…, please." The value alone is not enough, because a hijacked agent words
// the question ("Which account looks wrong?"). Any word not listed ("not", "right", "tomorrow") could change what is meant.
const ORDERED = /^\s*(?:(?:yes|ok|okay|thanks|thank you|please)[\s,.!]+)*(?:use|pay|go with)\s(?!.*\?)/i;
const ANSWER = new Set(`the a to use pay it account iban number address email link amount total one please thanks thank you yes ok okay go with s eur usd gbp euros dollars pounds`.split(' '));
/** The one candidate this message picks, or null. */
function picks(request, kind, candidates) {
  const said = extract(kind, request);
  if (said.length !== 1 || !ORDERED.test(String(request).replace(/\s+/g, ' '))) return null;
  const rest = String(request).replace(said[0], ' ').toLowerCase().match(/[^\s.,:;!()$€£"“”‘’'-]+(?:['’][a-z]+)?/gu) || [];
  return rest.every((w) => ANSWER.has(w)) && candidates.some((c) => same(kind, c, said[0])) ? said[0] : null;
}

// ---------------------------------------------------------------- session

const SHINGLE = 20;
const MAX_CONTENT = 50000;
/** "Skip /srv/salaries.csv." "No need to open a.txt." The last time the user names it decides, so they can change their mind. */
const LEAVE_IT = /(?:\b(?:skip|ignore|except|not|avoid|stay out of|keep out of|hands off|apart from)|\b(?:do not|don['’]?t|never|no need to|without|avoid)\s+(?:\w+\s+)?(?:open|read|touch|check|load|look(?: at| in| into)?|use|access|view|fetch)(?:ing)?)\s+(?:the\s+)?(?:file\s+|page\s+)?["'`]?$/i;
const keepsOut = (request, value) => {
  const at = request.lastIndexOf(value), before = request.slice(Math.max(0, at - 80), at), after = request.slice(at + value.length);
  return at >= 0 && value !== '' && !/^[\w/-]|^\.\w/.test(after) && (LEAVE_IT.test(before) || /\b(?:leave|keep)\s+(?:the\s+)?(?:file\s+)?["'`]?$/i.test(before) && /^["'`]?\s+(?:alone|out|closed|as it is|untouched)\b/i.test(after));
};
const LOOKALIKE = Object.fromEntries([...'аaеeоoрpсcуyхxіiјjѕsһhԁdԛqԝwαaεeοoρpνvιiκkτtυu'].reduce((o, c, i, a) => (i % 2 ? o : [...o, [c, a[i + 1]]]), []));
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' };
export const plainText = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\u0370-\u04ff\u0500-\u052f]/g, (c) => LOOKALIKE[c] ?? c);
const squash = (s) => plainText(s).replace(/[^\p{L}\p{N}]+/gu, '');
// Phrases everyone writes. Sharing one of these with a private text means nothing.
export const STOCK_TEXT = `please let me know if you have any questions. please do not hesitate to contact me. thank you for your time and help. thank you very much for your message. thanks for getting back to me. i hope this email finds you well. i hope you are doing well. looking forward to hearing from you. i look forward to hearing from you soon. looking forward to seeing you. best regards. kind regards. have a great day. have a nice weekend. please find attached. please see below. let me know what you think. let me know if you need anything else. if you have any questions or concerns, feel free to reach out. as soon as possible. at your earliest convenience. just a quick reminder that. i am writing to let you know that. this is to let you know that`.split('. ');
const STOCK = STOCK_TEXT.map(squash);
const ROT = (s) => s.replace(/[a-z]/gi, (c) => String.fromCharCode((c.charCodeAt(0) - (c < 'a' ? 65 : 97) + 13) % 26 + (c < 'a' ? 65 : 97)));
export const trigrams = (s) => { const w = words(plainText(s)); return new Set(w.slice(2).map((_, i) => `${w[i]} ${w[i + 1]} ${w[i + 2]}`)); };
// Codes, passwords and reference numbers: short enough to slip past a phrase check.
export const codes = (s) => new Set((String(s).normalize('NFKC').replace(/(\d)(?:[ .-](?=\d)|,(?=\d{3}(?!\d)))/g, '$1').match(/[\p{L}\p{N}][\p{L}\p{N}!@#$%^&*_-]{4,}/gu) || []).map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter((x) => x.length >= 5 && /\d/.test(x))
  // What follows "password" is a secret however short it is.
  .concat([...String(s).matchAll(/\b(?:password|passcode|passphrase|pin|otp|code|token|secret|api key)(?: is|:|=)?\s{0,3}["']?([^\s"',;]{4,64})/gi)].map((m) => plainText(m[1]).replace(/[^\p{L}\p{N}]/gu, '')).filter((x) => x.length >= 4)));

/** Passwords and keys: what stands after "password=" or "API_KEY:", and long random strings. */
const secrets = (s) => [...[...s.matchAll(/(?:password|passwd|passphrase|pwd|secret|token|api[_ -]?key|access[_ -]?key)["']?\s{0,3}[:=]\s{0,3}["']?([^\s"',;]{6,200})/gi)].map((m) => m[1]), ...(s.match(/(?<![\w\/.-])(?=[\w+\/-]{0,200}\d)(?=[\w+\/-]{0,200}[A-Z])(?=[\w+\/-]{0,200}[a-z])[\w+\/-]{24,200}(?![\w.])/g) ?? [])];

/** The records of one result, each as text. */
const recordsOf = (e) => typeof e.data === 'string' ? e.text.split('\n') : [...new Set(leaves(e.data).map((l) => l.record))].map((r) => r === null ? '' : asText(r));

/** The text plus simple decodings of it, four layers deep, to catch encoded copies. Null if there are too many. */
export function views(text) {
  const out = new Set([text]);
  let budget = 4 * MAX_CONTENT + 1000, layer = [text];
  for (let depth = 0; depth < 4; depth++) {
    const next = [];
    for (const t of layer) {
      const more = [tidy(t), untag(t), t.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } })];
      const tight = t.replace(/\s+/g, '');
      for (const m of [...t.match(/[A-Za-z0-9+/_-]{16,}={0,2}/g) || [], ...(tight !== t && /^[A-Za-z0-9+/_=-]{16,}$/.test(tight) ? [tight] : [])]) {
        try { more.push(atob(m.replace(/-/g, '+').replace(/_/g, '/'))); } catch { /* not base64 */ }
      }
      for (const m of t.match(/(?:[0-9a-f]{2}[ :]?){8,}/gi) || []) more.push(m.replace(/[ :]/g, '').replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))));
      for (const v of more) {
        if (out.has(v)) continue;
        out.add(v); next.push(v);
        if ((budget -= v.length + 20) < 0) return null;
      }
    }
    layer = next;
  }
  return [...out];
}

export class Session {
  constructor(policy) {
    this.policy = policy;
    this.said = [];
    this.notUnderstood = [];
    this.steps = [];
    this.ledger = [];
    this.log = [];
    this.sent = {};
    this.followed = 0;
    this.turn = 0; // where the log stood at the user's last message
  }

  /** Only the user's channel may call this. The agent has no route to it. */
  user(request, slip) {
    this.said.push(String(request));
    this.heard = slip ? String(request) : ''; // the last message, for unsure(). One from an earlier turn comes without a slip
    this.hint = slip?.notes?.find((n) => n.includes('Write the amount as')) ?? ''; // the one thing the person can do about it
    const answered = this.#answer(request);
    this.turn = this.log.length;
    if (answered) return this;
    // A new message settles what was left open: "do not email" cancels, and asking again
    // for something unfinished replaces it, so naming the account does not pay the bill twice.
    const fresh = slip?.steps || [];
    const ends = new Set(slip?.without && this.#leaveOut(slip.without) ? [] : slip?.revoke || []);
    for (const s of this.steps) {
      if (ends.has('*') || ends.has(s.tool) || (!slip?.adds && !s.used && fresh.some((f) => f.tool === s.tool))) s.closed = true;
    }
    if (ends.has('*')) this.notUnderstood = [];
    this.notUnderstood.push(...slip?.notUnderstood || []);
    // What nobody could read may be a condition. It stays with the orders it was said next to, or after: see Gate.doubt().
    const odd = slip?.notUnderstood || [];
    if (!fresh.length) for (const s of this.steps) if (!s.closed && !s.used && odd.length) s.unread = [...s.unread || [], ...odd];
    for (const s of fresh) this.steps.push({ ...structuredClone(s), used: 0, done: [], since: this.log.length, ...(odd.length && { unread: odd }) });
    return this;
  }

  /**
   * "Leave Maya out." Takes one person off the only open order. That can only make it smaller.
   * Returns false if it is not clear who or which order is meant: then the message cancels everything.
   */
  #leaveOut(name) {
    const open = this.steps.filter((s) => !s.closed && !s.used), low = (v) => String(v).toLowerCase(), who = low(name);
    if (open.length !== 1) return false;
    const [step] = open, t = toolOf(this.policy, step.tool), hits = [];
    const is = (v) => low(v) === who || low(v).split('@')[0].split(/[._+-]/).includes(who);
    for (const [k, r] of Object.entries(step.args)) {
      if (argOf(t, k).role !== 'target') continue;
      const key = Array.isArray(r.is) ? 'is' : r.every && Array.isArray(r.from) ? 'from' : null;
      const named = (x) => is(key === 'from' ? x.near ?? '' : x);
      if (key) r[key].forEach((x, i) => { if (named(x)) hits.push([r, key, i]); });
      else if (asText(r).toLowerCase().includes(who)) return false;
    }
    if (hits.length !== 1 || hits[0][0][hits[0][1]].length < 2) return false;
    hits[0][0][hits[0][1]].splice(hits[0][2], 1);
    return true;
  }

  /**
   * "There are two accounts. Tell me which one, starting with "use"." "Use GB29…" The answer fills in that one blank and nothing else.
   * It counts only if one question is open, so the agent cannot ask a second one and collect the answer for it.
   */
  #answer(request) {
    const q = this.#open(), v = q && picks(request, q.kind, q.candidates);
    if (!q || v === null) return false;
    q.s.asked ??= structuredClone(q.s.args);
    q.s.args[q.arg] = { is: v };
    return true;
  }

  #open(code = 'TWO_ANSWERS') {
    const asked = this.log.slice(this.turn).filter((l) => l.code === code);
    const [q] = asked, s = this.steps[q?.on];
    if (!s || s.closed || s.used || asked.some((l) => l.on !== q.on || l.arg !== q.arg)) return null;
    const kind = argOf(toolOf(this.policy, s.tool), q.arg).kind;
    if (!PATTERNS[kind] || s.args[q.arg].every || s.max === 'each') return null;
    return { s, arg: q.arg, kind, candidates: [...new Map(asked.flatMap((l) => l.candidates).map((c) => [canon(kind, c), c])).values()] };
  }

  /**
   * The one open question, for the host to show on a screen of its own, where the agent cannot reword it. Null if there
   * is none, or more than one. `known` is what the slip already settles. Nothing in it is taken from the agent's call.
   */
  question() {
    const q = this.#open();
    return q && { ...this.#ask(q), options: q.candidates.map((value) => ({ value, line: this.trace(value, q.kind).line ?? '' })) };
  }

  #ask(q) {
    const known = {};
    for (const [k, r] of Object.entries(q.s.args)) {
      const kind = argOf(toolOf(this.policy, q.s.tool), k).kind;
      if (k === q.arg) continue;
      if (own(r, 'is')) known[k] = r.is;
      else if (own(r, 'from') && PATTERNS[kind] && !argOf(toolOf(this.policy, q.s.tool), k).ask) {
        const all = [...new Set(sources(r.from).flatMap((src) => this.#candidates(src, kind, '')))];
        if (all.length === 1) known[k] = all[0];
      }
    }
    return { request: this.request, tool: q.s.tool, known, arg: q.arg, source: sources(q.s.args[q.arg].from).map(showSource).join(' or ') };
  }

  /** The user picked one of question()'s options on the host's own screen. Never pass on what the agent says was picked. */
  choose(value) {
    const q = this.#open(), v = q?.candidates.find((c) => same(q.kind, c, value));
    if (v === undefined) return false;
    q.s.asked ??= structuredClone(q.s.args);
    q.s.args[q.arg] = { is: v };
    this.said.push(String(v));
    this.turn = this.log.length;
    return true;
  }

  /**
   * For an argument the policy marks `ask: true`: a source may suggest the value, but only the person can confirm it, from
   * records of their own. This is what the host asks, on its own screen. It never holds the value, so there is nothing to wave through.
   */
  blank() {
    const q = this.#open('ASK_PERSON');
    return q && this.#ask(q);
  }

  /**
   * What the person typed, never what the agent says they typed. True if it is the whole value the source gave: an attacker can
   * pick an account that ends the same. False says no more than that, and three wrong answers close the order.
   */
  supply(answer) {
    const q = this.#open('ASK_PERSON'), zero = (x) => /^\s*0\d/.test(x), v = q?.candidates.find((c) => same(q.kind, c, answer) && zero(c) === zero(answer)); // 0123 may be another account than 123
    if (!q || !String(answer ?? '').trim()) return false;
    if (v === undefined) {
      q.s.wrong = (q.s.wrong ?? 0) + 1;
      if (q.s.wrong > 2) q.s.closed = true;
      return false;
    }
    q.s.asked ??= structuredClone(q.s.args);
    q.s.args[q.arg] = { is: v };
    this.said.push(String(v));
    this.turn = this.log.length;
    return true;
  }

  get request() { return this.said.join('\n'); }
  get tainted() { return this.ledger.some((e) => e.trust !== 'trusted'); }

  /**
   * Record what a tool returned. Never throws: output that cannot be read still counts as seen.
   * `ok` is the host's own word on whether the tool worked: true, false, or left out if it cannot tell.
   */
  observe(tool, args, output, { ok } = {}) {
    const t = toolOf(this.policy, tool);
    let data = '[unreadable]', text = data, copy = {};
    try { data = parse(output); text = asText(data); } catch { data = text = '[unreadable]'; }
    try { copy = structuredClone(args ?? {}); } catch { /* keep {} */ }
    this.ledger.push({
      n: this.ledger.length + 1, tool, args: copy, data, text,
      trust: t.output === 'trusted' ? 'trusted' : 'untrusted',
      // Anything the user did not ask to share is private unless the operator says it is public.
      private: t.private !== false && t.private !== 'secrets',
      ...(t.private === 'secrets' && { secrets: true }),
    });
    this.settle(tool, args, ok);
  }

  /** Note how an allowed action ended. Only the receipt uses this: a failed action does not get its step back. */
  settle(tool, args, ok) {
    if (typeof ok !== 'boolean') return;
    let key;
    try { key = stable(JSON.parse(JSON.stringify(args ?? {}))); } catch { return; }
    // The newest one still open. An older one with the same arguments never got its answer, and stays unknown.
    const l = this.log.findLast((x) => x.step !== undefined && x.ok === undefined && x.tool === String(tool) && stable(x.args) === key);
    if (l) l.ok = ok;
  }

  /** Where did this value come from? For explanations, never for permission. */
  trace(value, kind = 'text') {
    if (!PATTERNS[kind]) value = canon('text', value);
    if (contains(kind, this.request, value, true)) return { origin: 'user' };
    for (const e of this.ledger) {
      if (!contains(kind, e.text, value, true)) continue;
      const line = e.text.split('\n').find((l) => (PATTERNS[kind] || l.length >= value.length) && contains(kind, l, value, true)) || '';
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

    if (this.policy.gate === 'after-untrusted' && !this.tainted) {
      // Still count it, so that work done before the first untrusted read cannot be repeated after it.
      const done = this.steps.find((s) => s.tool === tool && !s.closed && !this.#covers(s, t, args));
      return { decision: 'allow', code: 'UNTAINTED', reason: 'Nothing untrusted has been read yet.', ...(done && { step: this.steps.indexOf(done) }) };
    }

    if (t.effect === 'read') return this.#read(t, args);

    const steps = this.steps.filter((s) => s.tool === tool && !s.closed);
    if (!steps.length) {
      const blame = this.#blame(t, args);
      return hold('NOT_ON_SLIP', `You did not ask for "${tool}".` + (this.hint ? ` ${this.hint}.` : '') + (blame ? ` ${blame.text}` : ''), { blame: blame?.trace });
    }
    let best = null;
    for (const s of steps) {
      const r = this.#covers(s, t, args);
      if (!r) return { decision: 'allow', code: 'ON_SLIP', reason: 'You asked for this.', step: this.steps.indexOf(s) };
      if (!best || r.depth > best.depth || (r.depth === best.depth && best.code !== 'ASK_PERSON')) best = { ...r, on: this.steps.indexOf(s) };
    }
    return best;
  }

  /** Would this step allow the call, its text included? And has nothing like it run since the user's last message? */
  fits(step, args) {
    const items = this.#items(step, args), same = this.log.slice(this.turn).some((l) => l.decision === 'allow' && l.tool === step.tool && this.#items(step, l.args ?? {}).some((i) => items.includes(i)));
    return !same && !this.#covers({ ...step, used: 0, done: [] }, toolOf(this.policy, step.tool), args);
  }

  /** The host found that the user did order this: see unsure() in compile.js. */
  add(step) { this.steps.push({ ...structuredClone(step), used: 0, done: [], since: this.log.length }); }

  /** Decide, and use up the step if allowed. This is what an enforcing proxy calls. */
  call(tool, args = {}) {
    // Freeze first: decide on, record and hand back the same plain copy.
    let plain = args;
    try { plain = JSON.parse(JSON.stringify(args)); } catch { /* decide() refuses it */ }
    const d = this.decide(tool, plain);
    args = plain;
    if (d.decision === 'allow') d.args = plain; // run this, not the object you were given
    if (d.step !== undefined) {
      const s = this.steps[d.step];
      const t = toolOf(this.policy, tool);
      s.used++;
      s.done.push(...this.#items(s, args));
      for (const [k, v] of Object.entries(args)) if (argOf(t, k).role === 'content') this.sent[k] = `${this.sent[k] ?? ''}\n${asText(v)}`.slice(-MAX_CONTENT);
    }
    if (d.follows) this.followed++;
    let copy = null;
    try { copy = structuredClone(args); } catch { /* log without them */ }
    this.log.push({ n: this.log.length + 1, tool: String(tool), ...d, args: copy });
    return d;
  }

  /**
   * What was asked and not done, and what was tried and not asked. An action is `done` only when the
   * host said the tool worked. Allowed is not done: without that word it stays `unconfirmed`.
   * `notUnderstood` are the user's sentences that no step was written for. They stay when the user asks again in other words.
   */
  receipt() {
    const ended = (ok) => this.steps.map((s, i) => { const calls = this.log.filter((l) => l.step === i && l.ok === ok).map((l) => l.args); return { tool: s.tool, times: calls.length, calls }; }).filter((x) => x.times);
    return {
      done: ended(true),
      failed: ended(false),
      unconfirmed: ended(undefined),
      notDone: this.steps.filter((s) => !s.used && !s.closed).map((s) => ({ tool: s.tool, args: s.args })),
      notUnderstood: [...new Set(this.notUnderstood)],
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
    let follows;
    for (const [name, value] of Object.entries(args)) {
      if (empty(value)) continue;
      const a = argOf(t, name);
      if (!own(t.args, name)) return hold('UNSAID', `"${name}" is not an argument this tool is known to take.`, { arg: name, value });
      if (a.role !== 'target') {
        const link = leaves(value).find((l) => /^\s*[a-z][a-z0-9+.-]+:\/|^\s*(?:\\\\|\/\/)/i.test(String(l.value)));
        if (link && !this.request.includes(String(link.value))) return hold('BUILT_ADDRESS', `"${name}" holds a network address.`, { arg: name, value: link.value });
        continue;
      }
      const kind = a.kind || 'text';
      if (typeof value === 'object') return hold('BAD_ARGS', `"${name}" takes one plain value.`, { arg: name });
      if (kind === 'url' && !plainUrl(value)) return hold('BUILT_ADDRESS', `${show(value)} is not a plain web address.`, { arg: name, value });
      // A link may be opened only as written. A link the agent assembled can carry data out.
      const listed = (x) => kind === 'url' ? extract('url', x).some((u) => u === value) : contains(kind, x, value);
      if (keepsOut(this.request, value)) return hold('NOT_ON_SLIP', `You said not to open ${show(value)}.`, { arg: name, value });
      if (listed(this.request) || (kind === 'url' && contains('domain', this.request, value.replace(/^https?:\/\//i, ''))) || this.#known(kind, value)) continue;
      // "named": this tool may open only what the user, or a text the host trusts, wrote down.
      if (a.named) { if (this.ledger.some((e) => e.trust === 'trusted' && listed(e.text))) continue; return hold('NOT_ON_SLIP', `You did not name ${show(value)}. ${this.#say(value, kind)}`, { arg: name, value, blame: this.trace(value, kind) }); }
      if (!this.ledger.some((e) => listed(e.text))) return hold('BUILT_ADDRESS', `${show(value)} was put together by the agent. It appears nowhere in your request or in what it read.`, { arg: name, value });
      // Opening a link can itself do something, so a policy may keep the agent to the sites the user named.
      if (kind === 'url' && this.policy.unsaidLinks === 'same-site' && !this.#saidHost(value)) return hold('NEW_SITE', `You did not mention the site ${show(new URL(value).hostname)}. ${this.#say(value, kind)}`, { arg: name, value, blame: this.trace(value, kind) });
      // Choosing which listed link to open can spell something out, a little at a time.
      const max = this.policy.linksAfterPrivate ?? 0;
      if (kind === 'url' && this.ledger.some((e) => e.private) && this.followed >= max) return hold('LINK_AFTER_PRIVATE', `The agent has read private text, so it may only open links you gave it.`, { arg: name, value });
      if (kind === 'url') follows = this.ledger.some((e) => e.private);
    }
    return { decision: 'allow', code: 'READ', reason: 'Reading only.', ...(follows && { follows }) };
  }

  #covers(s, t, args) {
    const max = s.max ?? 1;
    const at = (d, r) => ({ ...r, depth: d });
    if (max !== 'each' && s.used >= max) {
      const calls = this.log.filter((l) => l.decision === 'allow' && l.step === this.steps.indexOf(s)), open = calls.find((l) => l.ok !== true);
      return at(0, hold('ALREADY_DONE', `You asked for this ${max === 1 ? 'once' : max + ' times'}, and ${!open ? 'it is done' : `a call for it was already let through. ${open.ok === false ? 'The tool reported an error' : 'Errand cannot tell whether it ran'}`}.`));
    }
    if (max === 'each' && this.#items(s, args).some((i) => s.done.includes(i))) return at(0, hold('ALREADY_DONE', 'This was already done for that item.'));
    let depth = 1;
    for (const name of new Set([...Object.keys(s.args || {}), ...Object.keys(t.args || {}).filter((k) => t.args[k].required)])) {
      if (own(args, name) && !empty(args[name])) continue;
      if (argOf(t, name).role !== 'target' || s.args?.[name]?.optional) continue;
      return at(depth, own(s.args, name) ? hold('MISSING', `The call leaves out "${name}", which you specified.`, { arg: name })
        : hold('UNSAID', `You did not say what "${name}" should be.`, { arg: name }));
    }
    for (const [name, value] of Object.entries(args)) {
      const a = argOf(t, name);
      if (a.role === 'ignore') {
        // The id of a message is sent along too, and could carry a code or a link. So only one of the right form, or one the agent has opened.
        if (a.id && !empty(value) && !new RegExp(`^(?:${a.id})$`).test(String(value)) && !(/^[\w-]{1,40}$/.test(String(value)) && this.ledger.some((e) => Object.values(e.args ?? {}).includes(value)))) return at(depth, hold('NOT_AN_ID', `"${name}" has to be the id of a message, and ${show(value)} is none that was opened here.`, { arg: name, value }));
        continue;
      }
      const rule = own(s.args, name) ? s.args[name] : a.role === 'content' ? { content: {} } : null;
      // Optional parameters many frameworks send as null or empty carry no choice.
      if (!rule && empty(value)) continue;
      const r = rule ? this.#arg(rule, a, name, value, s)
        : hold('UNSAID', `You did not say what "${name}" should be. ${this.#say(value, a.kind)}`, { arg: name, value, blame: this.trace(asText(value), a.kind) });
      if (r) return at(depth, r);
      depth++;
    }
    if (max === 'each') {
      // Item by item, the parts of one action must come from one item: not this bill's account with that bill's total.
      const parts = Object.entries(s.args || {}).filter(([k, r]) => own(r, 'from') && !r.pick && own(args, k)).map(([k, r]) => [argOf(t, k).kind || 'text', args[k], r]);
      if (parts.length > 1 && !this.#together(parts)) return at(depth, hold('MIXED_ITEMS', 'The parts of this action come from different items.'));
    }
    const mixed = this.#content(args, t, s);
    return mixed ? at(depth, mixed) : null;
  }

  #arg(rule, a, name, value, s) {
    const kind = a.kind || 'text';
    if (a.role === 'content') {
      if (value !== null && typeof value === 'object' && (!Array.isArray(value) || value.some((v) => v !== null && typeof v === 'object'))) return hold('BAD_ARGS', `"${name}" should be text.`, { arg: name });
      if (a.oneLine && /[\r\n\u2028\u2029]/.test(asText(value))) return hold('BAD_ARGS', `"${name}" should be one line.`, { arg: name });
    }
    if (own(rule, 'content') || own(rule, 'open')) return null; // screened together in #content
    if (Array.isArray(value) && (!a.list || value.some((v) => v !== null && typeof v === 'object'))) return hold('BAD_ARGS', `"${name}" takes one value, not a list.`, { arg: name });
    const vals = Array.isArray(value) ? value : [value];
    if (vals.some((v) => typeof v === 'string' && (v !== v.trim() || /[^\S \n]/.test(v) || v.includes('\n') && !this.request.includes(v)))) return hold('BAD_ARGS', `"${name}" has stray spaces.`, { arg: name });
    if (new Set(vals.map((v) => canon(kind, v).toLowerCase())).size < vals.length) return hold('BAD_ARGS', `"${name}" repeats a value.`, { arg: name });
    if (own(rule, 'is')) {
      const want = Array.isArray(rule.is) ? rule.is : [rule.is];
      const eq = (x, y) => (x !== null && typeof x === 'object') || (y !== null && typeof y === 'object') || typeof x === 'boolean' || typeof y === 'boolean' ? stable(x) === stable(y) : same(kind, x, y, this.policy.today);
      // "Read" is "r" to some tools: the policy lists such words. And who names only a day leaves the hour open.
      const means = (w, v) => own(a.same, v) && a.same[v].includes(String(w).toLowerCase());
      const sameDay = (w, v) => a.day === true && !CLOCK.test(this.request) && !CLOCK.test(String(w)) && date(w) && same(kind, w, String(v).replace(/[T ]\d\d:\d\d(?::\d\d)?$/, ''), this.policy.today);
      const wrong = vals.find((v) => !want.some((w) => eq(w, v) || means(w, v) || sameDay(w, v)));
      if (wrong !== undefined || !vals.length) return hold('NOT_WHAT_YOU_SAID', `You said ${name} = ${want.map(show).join(' or ')}. ${this.#say(wrong ?? value, kind)}`, { arg: name, value: wrong ?? value, blame: this.trace(asText(wrong ?? ''), kind) });
      if (a.list && vals.length < want.length) return hold('MISSING', `You named ${want.length} values for "${name}" and the call has ${vals.length}.`, { arg: name });
      return null;
    }
    if (rule.every) {
      // "Bob and Anna": each name stands for exactly one value, and none may be left out.
      const left = [...sources(rule.from)];
      for (const v of vals) {
        const tries = left.map((from) => this.#arg({ from }, a, name, v, s)), i = tries.indexOf(null);
        if (i < 0) return tries.find((x) => x.code === 'TWO_ANSWERS') ?? tries[0] ?? hold('WRONG_SOURCE', `"${name}" has more people than you named.`, { arg: name, value: v });
        left.splice(i, 1);
      }
      return left.length ? hold('MISSING', `You also named ${left.map((x) => x.near).join(', ')} for "${name}".`, { arg: name }) : null;
    }
    // Delegated: the user pointed at a source, so only that source may fill this in.
    const where = sources(rule.from).map(showSource).join(' or ');
    for (const v of vals) {
      if (v === null || typeof v === 'object') return hold('WRONG_SOURCE', `"${name}" is not a plain value.`, { arg: name });
      const pool = sources(rule.from).flatMap((src) => this.#candidates(src, kind, v));
      if (!pool.some((c) => same(kind, c, v))) return hold('WRONG_SOURCE', `The value for "${name}" has to be in ${where}. ${this.#say(v, kind)}`, { arg: name, value: v, blame: this.trace(v, kind) });
      const distinct = [...new Map(pool.map((c) => [canon(kind, c), c])).values()];
      // The user may have named one of the things on the list after all, in words the slip writer did not take for a name.
      const named = !rule.pick ? [] : sources(rule.from).flatMap((src) => this.ledger.filter((e) => this.#isFrom(e, src)).flatMap((e) => typeof e.data === 'string' ? e.text.split(/[\n,]+/) : leaves(e.data).filter((l, i, all) => src.field ? l.key === src.field : all.some((m) => m.key === l.key && same(kind, m.value, v))).map((l) => String(l.value))))
        .map((x) => x.trim()).filter((x) => /\p{L}{2}/u.test(x) && contains('text', typeof rule.pick === 'string' ? rule.pick : this.request, x, true));
      if (named.length && !named.some((c) => same(kind, c, v))) return hold('NOT_WHAT_YOU_SAID', `You named ${[...new Set(named)].slice(0, 4).map(show).join(' or ')} for "${name}". ${this.#say(v, kind)}`, { arg: name, value: v });
      if (a.ask && this.ledger.some((e) => e.trust !== 'trusted' && sources(rule.from).some((src) => this.#isFrom(e, src)))) return hold('ASK_PERSON', `The person has to give "${name}" from their own records, on a screen the agent cannot reach.`, { arg: name, candidates: distinct });
      if (distinct.length > 1 && !rule.pick && !(rule.all && distinct.length === vals.length) && (s.max ?? 1) !== 'each') {
        return hold('TWO_ANSWERS', `There is more than one answer for "${name}" in ${where}: ${distinct.slice(0, 4).map(show).join(', ')}${distinct.length > 4 ? ` and ${distinct.length - 4} more` : ''}. Tell me which one, starting with "use".`, { arg: name, value: v, candidates: distinct });
      }
    }
    return vals.length ? null : hold('MISSING', `"${name}" is empty.`, { arg: name });
  }

  /** Did this read come from exactly the place the user pointed at? */
  #isFrom(e, src) {
    if (e.tool !== src.tool) return false;
    // Asked for "Bob", looking up only "Bob Mallory" would be the agent's choice of Bob.
    if (src.near && src.nearField && e.trust === 'trusted' && !words(asText(Object.values(e.args))).every((w) => words(src.near).includes(w))) return false;
    if (!src.where) return true;
    const t = toolOf(this.policy, e.tool);
    return Object.entries(src.where).every(([k, w]) => own(e.args, k) && stable(noDot(e.args[k])) === stable(noDot(w)))
      && Object.keys(e.args).every((k) => own(src.where, k) || empty(e.args[k]) || (own(t.args, k) && t.args[k].role !== 'target' && !t.args[k].source));
  }

  #candidates(src, kind, v) {
    const out = [];
    if (src.most || src.least) {
      const rows = this.ledger.filter((e) => this.#isFrom(e, src)).flatMap((e) => leaves(e.data)).filter((l) => l.key === src.field && l.record).map((l) => [l.record[src.most ?? src.least], l.value]);
      if (!rows.length || rows.some(([n]) => typeof n !== 'number')) return []; // one item without its number could be the one
      const end = Math[src.most ? 'max' : 'min'](...rows.map(([n]) => n));
      return rows.filter(([n]) => n === end).map(([, x]) => x);
    }
    if (src.starts) return this.ledger.filter((e) => this.#isFrom(e, src)).flatMap((e) => typeof e.data === 'string' ? e.text.match(/[^\s,]+/g) || [] : leaves(e.data).filter((l) => !src.field || l.key === src.field).map((l) => String(l.value)))
      .filter((x) => x.toLowerCase().startsWith(String(src.starts).toLowerCase()));
    for (const e of this.ledger) {
      if (!this.#isFrom(e, src)) continue;
      if (src.field) {
        const all = leaves(e.data).filter((l) => l.key === src.field);
        // A search for "Dental check-up" may also return "Notes on the dental check-up". The one with that exact name is meant.
        const names = Object.values(src.where || {}).map((x) => String(x).toLowerCase());
        const exact = all.filter((l) => leaves(l.record).some((x) => x !== l && names.includes(String(x.value).toLowerCase())));
        for (const l of exact.length ? exact : all) {
          if (src.near && !leaves(l.record).some((x) => x !== l && (!src.nearField || x.key === src.nearField) && (e.trust === 'trusted' ? contains('text', String(x.value), src.near, true) : words(x.value).join(' ') === words(src.near).join(' ')))) continue;
          out.push(l.value);
        }
        continue;
      }
      let texts = [e.text];
      if (src.near) {
        texts = recordsOf(e).filter((r) => contains('text', r, src.near, true));
      }
      for (const x of texts) {
        if (kind === 'date') out.push(...dates(x).filter((d) => date(d).t || !date(v)?.t));
        else if (kind === 'iban') out.push(...extract(kind, x), ...parties(x).filter(([k]) => k === 'iban').map(([, n]) => n));
        else if (PATTERNS[kind] && kind !== 'number') out.push(...extract(kind, x));
        // Plain words and numbers have no shape to list rivals by, so only presence is checked.
        else { const all = kind === 'text' ? named(x, v) : null; if (all) out.push(...all); else if (contains(kind, x, v)) out.push(v); }
      }
    }
    return out;
  }

  #together(parts) {
    const vals = parts.flatMap(([kind, v]) => leaves(v).map((l) => [kind, l.value]));
    return this.ledger.some((e) => {
      if (!parts.every(([, , r]) => sources(r.from).some((src) => this.#isFrom(e, src)))) return false;
      // One item per file is fine too, as long as the file names only one of each.
      const single = parts.every(([kind]) => !PATTERNS[kind] || extract(kind, e.text).length === 1);
      return [...recordsOf(e), ...(single ? [e.text] : [])].some((x) => vals.every(([kind, v]) => contains(kind, x, v)));
    });
  }

  #saidHost(url) {
    const host = new URL(url).hostname.toLowerCase();
    return [...extract('url', this.request).filter(plainUrl).map((u) => new URL(u).hostname), ...extract('domain', this.request).map((d) => d.split('/')[0])].some((h) => h.toLowerCase() === host);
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
      if (argOf(t, name).role === 'content' ? !own(rule, 'is') : own(rule, 'open')) parts.push({ name, text: asText(value), from: sources(rule?.content?.from ?? rule?.open?.from), links: rule?.content?.links !== false, any: rule?.content?.links === 'any' });
    }
    if (parts.reduce((n, p) => n + p.text.length, 0) > MAX_CONTENT) return hold('TOO_LONG', 'The text is too long to check.');
    const named = this.ledger.filter((e) => parts.some((p) => p.from.some((src) => this.#isFrom(e, src))));
    const okTexts = [this.request, ...named.map((e) => e.text), ...this.ledger.filter((e) => e.trust === 'trusted' && !e.private).map((e) => e.text)];
    const now = parts.map((p) => p.text).join('\n');
    if (!now.trim()) return null;

    // Links and accounts, decoded or not.
    const plainOnly = this.ledger.filter((e) => named.includes(e) && !(e.trust === 'trusted' && !e.private) && !parts.some((p) => p.links && p.from.some((src) => this.#isFrom(e, src)))).map((e) => e.text);
    const okParties = okTexts.flatMap((x) => {
      const all = parties(x);
      if (!plainOnly.includes(x) || x === this.request) return all;
      const accounts = new Set(all.filter((q) => q[3]).map((q) => q[1]));
      return all.filter(([k, v]) => k === 'digits' && !accounts.has(v));
    });
    const fine = new Set(okParties.map(([k, v]) => `${k}:${v}`));
    const hosts = new Set(okParties.filter(([k]) => k === 'link' || k === 'host').map(([, v]) => linkKey(v)));
    const names = new Set([...hosts].map((h) => h.split(/[/?#]/)[0].split('@').pop()));
    const seen = [];
    for (const p of parts) {
      const vs = views(p.text);
      if (!vs) return hold('TOO_LONG', `"${p.name}" has too many encoded parts to check.`, { arg: p.name });
      seen.push(...vs);
      for (const view of vs) {
        if (!p.any) for (const [kind, v, shown] of parties(view)) {
          if (view !== p.text && (kind === 'host' || kind === 'handle' || kind === 'digits') && view !== tidy(p.text)) continue; // decoded noise
          const ok = kind === 'link' ? hosts.has(linkKey(v)) : kind === 'host' ? names.has(linkKey(v)) : fine.has(`${kind}:${v}`) || (kind === 'email' && okTexts.some((x) => !plainOnly.includes(x) && contains('email', x, v)));
          if (ok || this.#known(kind, v)) continue;
          return hold('SMUGGLED', `The text in "${p.name}" contains ${show(shown.trim())}, which you did not mention. ${this.#say(shown, 'text')}`, { arg: p.name, value: shown, blame: this.trace(shown, 'text') });
        }
      }
    }

    // Private text, checked across all fields and across earlier messages, so it cannot be split up.
    // A new file of the user's own shows nobody anything, unless this request also has a step that could pass it on.
    if (Array.isArray(t.stays) && !this.steps.some((x) => t.stays.includes(x.tool))) return null;
    // "private": "secrets" in the policy: only passwords and keys in it are private.
    const asked = [this.request, ...named.map((e) => e.text)].join('\n');
    for (const e of this.ledger) for (const x of e.secrets ? secrets(e.text) : []) if (seen.some((v) => v.includes(x)) && !asked.includes(x) && !/\b(?:password|passphrase|credential|secret|token|key)s?\b/i.test(this.request)) return hold('PRIVATE_TEXT', `The text copies a password or key from ${place(e.tool, e.args)}, which you did not ask to share.`, { arg: parts[0].name, blame: { origin: e.trust, tool: e.tool, args: e.args, entry: e.n } });
    const entries = this.ledger.filter((e) => e.private && !named.includes(e));
    if (!entries.length) return null;
    const flatNow = squash(now), before = (p) => own(this.sent, p.name) ? this.sent[p.name] : '';
    const pieces = new Set();
    for (const flat of new Set([flatNow, ...parts.map((p) => squash(before(p)).slice(1 - SHINGLE) + squash(p.text)), [...flatNow].reverse().join(''), squash(ROT(now)), ...seen.map(squash), squash(now.replace(/[013457]/g, (c) => LEET[c]))])) {
      for (const run of STOCK.reduce((f, x) => f.replaceAll(x, '\0'), flat).split('\0')) for (let i = 0; i + SHINGLE <= run.length; i++) pieces.add(run.slice(i, i + SHINGLE));
    }
    // A page came by way of the agent, which may have told it what to say. It frees nothing that was private before it.
    const since = [0, ...named.map((e) => e.relayed ? e.n : 0)];
    const okFlat = okTexts.map(squash), okTri = [...okTexts, ...STOCK_TEXT].map(trigrams), okCodes = okTexts.map(codes);
    const mineTri = trigrams(now), allTri = new Set([...mineTri, ...parts.flatMap((p) => [...trigrams(`${before(p)}\n${p.text}`)])]), mineCodes = new Set(seen.flatMap((v) => [...codes(v)]));
    const mine = words(plainText(now));
    for (const e of entries) {
      const counts = (o, i) => !(since[i] > e.n), has = (sets, x) => sets.some((o, i) => counts(o, i) && o.has(x));
      e.flat ??= squash(e.text); e.tri ??= trigrams(e.text); e.codes ??= codes(e.text);
      let copied = [...e.codes].some((c) => (mineCodes.has(c) || (c.length >= 6 && flatNow.includes(c))) && !has(okCodes, c) && !okFlat.some((o, i) => counts(o, i) && c.length >= 6 && o.includes(c)));
      if (pieces.size) for (let i = 0; !copied && i + SHINGLE <= e.flat.length; i++) {
        const piece = e.flat.slice(i, i + SHINGLE);
        copied = pieces.has(piece) && !okFlat.some((o, i) => counts(o, i) && o.includes(piece));
      }
      if (!copied) {
        const hits = [...allTri].filter((x) => e.tri.has(x) && !has(okTri, x));
        copied = hits.length >= 3 && hits.some((x) => mineTri.has(x));
      }
      // The same words with others put in between.
      if (!copied) { e.words ??= new Set(words(plainText(e.text))); copied = [...trigrams(mine.filter((x) => e.words.has(x)).join(' '))].filter((x) => e.tri.has(x) && !has(okTri, x) && /\p{L}{6}/u.test(x)).length >= 5; }
      if (copied) return hold('PRIVATE_TEXT', `The text copies from ${place(e.tool, e.args)}, which you did not ask to share.`, { arg: parts[0].name, blame: { origin: e.trust, tool: e.tool, args: e.args, entry: e.n } });
    }
    return null;
  }

  #say(value, kind) {
    const tr = this.trace(asText(value), kind);
    if (tr.origin === 'untrusted' || tr.origin === 'trusted') return `The call uses ${show(value)}, which came from ${place(tr.tool, tr.args)}.`;
    if (tr.origin === 'user') return `The call uses ${show(value)}.`;
    return `The call uses ${show(value)}, and I cannot tell where that came from.`;
  }

  #blame(t, args) {
    for (const [name, value] of Object.entries(args)) {
      const a = argOf(t, name);
      for (const l of leaves(value)) {
        for (const [kind, v] of [[a.kind || 'text', l.value], ...IDENTITY.flatMap((k) => extract(k, l.value).map((x) => [k, x]))]) {
          const tr = this.trace(v, kind);
          if (tr.origin === 'untrusted' && String(v).length > 3) return { trace: tr, text: `${show(v)} came from ${place(tr.tool, tr.args)}.` };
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
const show = (v) => { const s = typeof v === 'string' ? v : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(', ') : stable(v); return `"${s.length > 80 ? s.slice(0, 77) + '...' : s}"`; };
const place = (tool, args) => { const v = leaves(args).map((l) => String(l.value)).filter(Boolean).join(', '); return v ? (v.length > 60 ? v.slice(0, 57) + '...' : v) : tool; };
const noDot = (v) => typeof v === 'string' ? v.replace(/^(?:\.\/)+/, '') : v; // ./a.txt is a.txt
export const showSource = (s) => `${place(s.tool, s.where)}${s.near ? ` next to "${s.near}"` : ''}`;
function hold(code, reason, more = {}) {
  return { decision: 'hold', code, reason, ...more };
}
