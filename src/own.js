/**
 * Where would this call send something, and does the user's own record know that place?
 * It reads the arguments of the call and never the request, so the language the user writes in does not matter.
 * Nothing here opens a file or a window: it can be tested on its own.
 */
import { canon, extract, ibanOk, isObj } from './core.js';

const flat = (s) => String(s).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
export const fold = (s) => String(s).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);

// ---------------------------------------------------------------- what the tool does, by its name

// The names of tools come from the servers the user added, not from what the agent reads.
const LOOKS = new Set('get list search read find fetch lookup query view count check describe show browse suggest validate verify retrieve resolve download'.split(' '));
const ACTS = new Set('send reply respond forward pay transfer wire withdraw create update add share invite post make submit schedule set write insert delete execute run call issue refund approve'.split(' '));
// "execute", "call_tool": one tool for many, and which one is in its arguments.
const INNER = /^(?:tool|tools|toolslug|toolname|slug|action|actions|actionname|operation|method|function|functionname|name)$/;
function inner(input) {
  const out = [], walk = (v, k, d) => { if (d > 4) return; if (typeof v === 'string') { if (INNER.test(flat(k)) && v.length <= 80) out.push(v); } else if (v && typeof v === 'object') for (const [n, x] of Object.entries(v)) if (d < 1 || Array.isArray(v) || INNER.test(flat(n))) walk(x, Array.isArray(v) ? k : n, d + 1); };
  walk(input, '', 0);
  return out;
}
// "create_contact", "notion-update-page", "append_rows": it writes an address down and sends nothing to it. Any other ending, such as "create_page_permission", is asked about.
const STORES = /(?:^| )(?:create|update|insert|upsert|add|append) (?:contact|customer|lead|row|record|cell|page|document)s?$/;
/** `what` is null for a tool that only looks something up. A name that says neither is taken for one that acts. */
export function toolKind(tool, input = {}) {
  const outer = tool.replace(/^mcp__.+?__/, ''), many = words(outer).some((x) => ['execute', 'run', 'call', 'invoke', 'action', 'tool', 'use'].includes(x));
  const name = [outer, ...(many ? inner(input) : [])].join(' '), w = words(name), has = (...x) => x.some((y) => w.includes(y));
  const sends = has('send', 'reply', 'respond', 'forward') || w.join('').includes('replyto');
  if (!sends && !many && w.some((x) => LOOKS.has(x)) && !w.some((x) => ACTS.has(x))) return { name, what: null };
  // A draft stays in the user's own mailbox. It is checked when it is sent.
  if (!sends && has('draft', 'drafts') && !has('schedule', 'submit', 'publish', 'approve', 'deliver', 'dispatch', 'execute', 'run')) return { name, what: 'draft' };
  // A form that is only filled in sends nothing yet.
  const fills = (has('fill') || w.join(' ').endsWith('form input')) && !has('submit') && !/"[^"]*(?:submit|enter)[^"]*":(?!false|null|"false")/i.test(JSON.stringify(input));
  const pays = has('pay', 'pays', 'payment', 'payments', 'payout', 'payouts', 'money', 'funds', 'transfer', 'transfers', 'wire', 'withdraw', 'withdrawal', 'remit', 'payee', 'beneficiary'), quiet = !many && !sends && !pays;
  return { name, what: 'act', fills: quiet && fills, stores: quiet && STORES.test(w.join(' ')), reply: has('reply', 'respond'), sends, pays };
}

// ---------------------------------------------------------------- the places in its arguments

const SKIP = /^(?:q|query|search|filter(?:s|query)?|body|htmlbody|html|text|plaintext|plaintextbody|content|contents|message|messagebody|forwardtext|description|notes?|comments?|summary|title|reason|prompt|instructions)$/;
const MINE = /^(?:from|sender|source|debtor|payer|my|self)|^(?:usergoogleemail|sendas|calendarid|signature|author|committer)$/; // whose mailbox or account it goes out of
const TO = /^(?:to|cc|bcc|.*(?:recipients?|attendees?|guests?|invitees?|participants?|receivers?|addressees?)(?:emails?|address(?:es)?|numbers?)?|.*e?mails?|.*emailaddress(?:es)?|replyto|sendto|shared?with|forward(?:to|ing)?(?:address)?|.*phone(?:number)?s?|members?|collaborators?|delegates?|usernames?)$/;
const MONEY = /(?:iban|accountn(?:umber|o|r|um)|acctn(?:umber|o)|bankaccount|(?:beneficiary|creditor|payee|recipient|destination|to|counterparty|external)account|accountidentifier|routing(?:number|no)?|sortcode|ifsc(?:code)?|bsb|swift(?:code)?|bic|upi(?:id)?|vpa|cashtag)$/;
const PLACE = /(?:address|wallet|dest(?:ination)?|recipient|payee|beneficiary|receiver|creditor|payto|^to)$/;
const BANK_ONLY = /(?:swift(?:code)?|bic)$/;
const NAME = /^(?:(?:payee|beneficiary|recipient|vendor|supplier|creditor|receiver|counterparty|merchant|contact)(?:s?name)?|accountholder(?:name)?|accountname|nameonaccount|name|fullname|displayname)$/;
const ADDRESS = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:".]+$/u;

/** "Dana Lee <dana@x.example>, bob@y.example" as [{ name, value }], or null if any part of it is something else. */
export function addresses(s) {
  const out = [], re = /\s*(?:(?:"([^"]*)"|([^<>",;@]*))\s*<([^<>\s]+)>|([^\s<>",;]+))\s*(?:[,;]|$)/uy;
  if (!s.trim()) return null;
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (!m) return null;
    const value = m[3] ?? m[4];
    if (!ADDRESS.test(value)) return null;
    out.push({ value, ...((m[1] ?? m[2])?.trim() && { name: (m[1] ?? m[2]).trim() }) });
  }
  return out.length ? out : null;
}
/** The addresses in a field of an answer, however the server writes them. */
export const mails = (v) => [v].flat(3).flatMap((x) => isObj(x) ? mails(x.email ?? x.address ?? x.emailAddress ?? []) : typeof x === 'string' ? (addresses(x) ?? []).map((m) => m.value.toLowerCase()) : []);
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
/** What a tool answered, as data. Text that is no JSON is null here, or stays as it is with `text`. */
export const answerOf = (v, text) => { const read = (s) => json(s) ?? (text ? s : null); return typeof v === 'string' ? read(v) : Array.isArray(v) ? v.map((x) => isObj(x) && typeof x.text === 'string' && x.type === 'text' ? read(x.text) : x) : isObj(v) && Array.isArray(v.content) ? [answerOf(v.content, text), v.structuredContent] : v; };
const PHONE = /^\+?[\d\s().-]{7,24}$/;
const HANDLE = /^(?:[$@][\p{L}\p{N}_-]{2,40}|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:eth|sol|bnb|crypto|ton))$/iu; // $name, @name, name.eth
const UPI = /^[\p{L}\p{N}._-]{2,64}@[a-z]{2,30}$/iu;
const isIban = (s) => { const v = flat(s).toUpperCase(); return /^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/.test(v) && ibanOk(v); };
const isWallet = (s) => { const v = s.trim(); return extract('wallet', v)[0] === v; };

/** One word, link or account as { kind, value }, or null. For what a person typed and for a file of contacts. */
export function place(s, { money = false } = {}) {
  const v = String(s ?? '').trim();
  if (/^@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u.test(v)) return { kind: 'domain', value: v.toLowerCase() };
  const mail = addresses(v);
  if (mail?.length === 1) return { kind: 'email', value: mail[0].value };
  if (isIban(v)) return { kind: 'iban', value: v };
  if (isWallet(v)) return { kind: 'wallet', value: v };
  if (UPI.test(v)) return { kind: 'account', value: v };
  if (money && HANDLE.test(v)) return { kind: 'account', value: v };
  if (!money && PHONE.test(v) && v.replace(/\D/g, '').length >= 7) return { kind: 'phone', value: v };
  if (money && /\d{4}/.test(v.replace(/[\s-]/g, '')) && /^[\p{L}\p{N}\s:./-]{5,80}$/u.test(v)) return { kind: 'account', value: v };
  return null;
}

/**
 * Every place this call would send something to: [{ kind, value, field, name }]. `unclear` has the fields that may hold one and could not be read.
 * `sends`, `pays`: what toolKind says. Such a tool may take its orders as plain text, and a plain "account" is one to pay.
 * `value` of an account is a list: "12345678" is another account at another bank, so the sort code goes with it.
 */
export function places(input, { sends = false, pays = false } = {}) {
  const found = [], unclear = [], names = [], texts = [];
  let elsewhere = false; // a channel or a chat: it does not go to an address in its text
  const add = (x) => { const y = found.find((z) => z.kind === x.kind && key(z) === key(x)); if (y) (y.also ??= []).push(x.field); else found.push(x); }; // `also`: the other fields it stands in
  const leaf = (raw, k, field, group) => {
    if (typeof raw !== 'string' && typeof raw !== 'number') return;
    const s = String(raw).trim(), kn = flat(k);
    if (!s) return;
    if (/^(?:channel|chat|room|conversation|thread|message|draft)(?:id|name)?$/.test(kn) && kn !== 'message') elsewhere = true;
    if (/^[[{]/.test(s) && s.length < 1e6) { let v; try { v = JSON.parse(s); } catch { /* plain text */ } if (v && typeof v === 'object') return walk(v, k, field, group, 1); }
    texts.push([s, field]);
    if (/^(?:raw|mime|rfc822|eml|rawmessage)$/.test(kn)) return unclear.push(field);
    // A line break in a subject can start a header of its own: "Hi\r\nBcc: …"
    if (/^(?:subject|to|cc|bcc|replyto)$/.test(kn) && /[\r\n]/.test(s)) return unclear.push(field);
    if (SKIP.test(kn) || MINE.test(kn)) return;
    if (NAME.test(kn) && !s.includes('@') && !/\d{5}/.test(s)) names.push(s);
    const mail = addresses(s);
    if (mail) return mail.forEach((m) => add({ kind: 'email', ...m, field }));
    if (TO.test(kn) && s.normalize('NFKC').includes('@') && !UPI.test(s)) return unclear.push(field);
    if (isIban(s)) return add({ kind: 'iban', value: s, field });
    if ((PLACE.test(kn) || MONEY.test(kn)) && isWallet(s)) return add({ kind: 'wallet', value: s, field });
    if ((PLACE.test(kn) || MONEY.test(kn) || TO.test(kn)) && UPI.test(s)) return add({ kind: 'account', value: [s], field });
    if (MONEY.test(kn) || pays && (kn === 'account' || (TO.test(kn) || PLACE.test(kn)) && (/^[\d\s-]{5,34}$/.test(s) || HANDLE.test(s)))) return void group.push([s, field, BANK_ONLY.test(kn)]);
    if (TO.test(kn) && PHONE.test(s) && s.replace(/\D/g, '').length >= 7) add({ kind: 'phone', value: s, field });
    // "Acme Ltd, IBAN GB29 …" in one field
    if (/bank|pay|account|acct|remit|beneficiar|creditor/.test(kn)) for (const x of typedIn(s.slice(0, 400))) if (x.kind === 'iban') add({ ...x, field });
  };
  const walk = (v, k, field, group, depth) => {
    if (depth > 12) return unclear.push(field);
    if (Array.isArray(v)) return v.forEach((x) => walk(x, k, field, group, depth + 1));
    if (v === null || typeof v !== 'object') return leaf(v, k, field, group);
    const mine = [];
    for (const [n, x] of Object.entries(v)) if (!MINE.test(flat(n)) || typeof x !== 'object') walk(x, n, field ? `${field}.${n}` : n, mine, depth + 1);
    const real = mine.filter((x) => !x[2]);
    if (real.length) add({ kind: 'account', value: real.map((x) => x[0]), field: real[0][1] });
  };
  walk(input ?? {}, '', '', [], 0);
  if (pays || sends && !found.length && !elsewhere) for (const [s, field] of texts) {
    for (const value of pays ? [] : extract('email', s)) add({ kind: 'email', value, field });
    if (pays) for (const x of typedIn(s.slice(0, 400))) if (x.kind === 'iban' || x.kind === 'wallet') add({ ...x, field });
    // An account number in a sentence cannot be told from an invoice number.
    if (pays && !found.length && /(?:instructions|prompt|request|command|query)$/i.test(field) && /\d[\d -]{5,}\d/.test(s)) unclear.push(field);
  }
  return { found, unclear, names: [...new Set(names)] };
}

// ---------------------------------------------------------------- is it in the records?

const LABEL = /\b(?:ifsc|a\/c|acc(?:oun)?t|account|number|no|sort ?code|routing|iban|bsb|upi|bank)\b[.:#]?/gi;
const digits = (s) => s.replace(/\D/g, '');
const bare = (s) => flat(String(s).replace(LABEL, ' ')).toUpperCase();
const orders = (list) => list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.filter((_, j) => j !== i)).map((r) => [x, ...r]));
/** All the ways to write the same place. An account in three parts may be typed in any order. */
function keys(kind, value) {
  if (kind === 'account') {
    const parts = [value].flat().map(String);
    if (parts.length === 1 && UPI.test(parts[0])) return [parts[0].toLowerCase()];
    return parts.length > 4 ? [parts.map(bare).join('|')] : orders(parts.map(bare)).map((o) => o.join(''));
  }
  if (kind === 'iban') return [flat(value).toUpperCase()];
  if (kind === 'phone') return [digits(value).replace(/^00/, '')];
  return [canon(kind, value)];
}
const key = (x) => keys(x.kind, x.value)[0];
export function same(kind, a, b) {
  if (kind === 'phone' && !(/^(?:\+|00)/.test(a.trim()) && /^(?:\+|00)/.test(b.trim()))) {
    // One of them has no country code: the rest of the number has to be all there.
    const [x, y] = [a, b].map((v) => digits(v).replace(/^0+/, '')).sort((p, q) => p.length - q.length);
    return x.length >= 8 && y.length - x.length <= 3 && y.endsWith(x);
  }
  const k = new Set(keys(kind, a));
  return keys(kind, b).some((v) => k.has(v));
}
const MONEY_KINDS = ['iban', 'wallet', 'account'];
export const isMoney = (kind) => MONEY_KINDS.includes(kind);
const BANK_CODE = /^(?:\d{6}|\d{8,9}|[A-Z]{4}0[A-Z\d]{6})$/; // sort code, BSB, routing number, IFSC
/** The same account, but one of the two leaves out the bank: 'part' if `b` has less than `a`, 'more' if it has more. */
function overlap(a, b) {
  const parts = [a].flat().map(bare), said = String(b).replace(LABEL, ' ').split(/[\s,/:]+/).map(bare).filter(Boolean), i = said.indexOf(parts[0]);
  if (parts.length > 1) return parts.includes(bare(b)) ? 'part' : null;
  return i >= 0 && BANK_CODE.test(said.toSpliced(i, 1).join('')) ? 'more' : null;
}
// "Hart Roofing Ltd", "HART-ROOFING" and "Hart Roofing's invoice" all have "Hart Roofing" in them, as whole words.
const spaced = (s) => ` ${s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).join(' ')} `;
const within = (a, b) => spaced(a).includes(spaced(b));
/** The saved payee this text names, if the account in it is not theirs. Then the account may come from a false invoice, although the user typed it. */
export function notTheirs(x, text, records) {
  const kind = x.kind === 'phone' ? 'account' : x.kind, of = isMoney(kind) ? records.filter((e) => isMoney(e.kind) && within(text, e.name)) : [];
  return of.some((e) => e.kind === kind && (same(kind, e.value, x.value) || kind === 'account' && (overlap(e.value, x.value) || overlap(x.value, e.value)))) ? undefined : of[0]?.name;
}
const knows = (e, x) => e.kind === 'domain' ? x.kind === 'email' && canon('email', x.value).endsWith(e.value) : e.kind === x.kind && same(x.kind, e.value, x.value);

/**
 * { state: 'known' | 'changed' | 'unknown', name, saved }. `changed`: the records have this name with something else, which is how invoice fraud looks.
 * `typed`: places the user typed in this session. `not` is the saved payee they named with it, who has another account.
 */
export function judge(x, names, records, typed = []) {
  const money = isMoney(x.kind), known = records.filter((e) => knows(e, x)), part = (t, v) => ['account', 'phone'].includes(t.kind) && bare(t.value) === bare(v);
  const mine = typed.filter((t) => t.kind === x.kind && same(x.kind, t.value, x.value) || x.kind === 'account' && x.value.some((v) => part(t, v)));
  const doubt = money && mine.every((t) => t.not) && mine[0];
  const called = [x.name, ...money || names.length === 1 ? names : []].filter(Boolean);
  if (!called.length && doubt) called.push(doubt.not);
  const find = (is) => called.flatMap((n) => records.filter((e) => (e.kind === x.kind || isMoney(e.kind) && money) && is(n, e.name)));
  let under = find((a, b) => fold(a) === fold(b));
  if (money && !under.length) under = find((a, b) => within(a, b) || within(b, a));
  // The same number with no bank to compare is a question, and no sign of fraud.
  const half = x.kind === 'account' && under.find((e) => e.kind === 'account' && (overlap(x.value, e.value) || overlap(e.value, x.value.join(' '))));
  if (money) typed = typed.filter((t) => !t.not);
  // For money the name has to fit too. A known address under another name is still an address the user knows.
  if (under.length && !half && !under.some((e) => knows(e, x)) && (money || !known.length)) return { state: 'changed', name: under[0].name, saved: under };
  if (known.length) return { state: 'known', name: known[0].name };
  if (typed.some((t) => t.kind === x.kind && same(x.kind, t.value, x.value))) return { state: 'known', typed: true };
  // Sort code and account may stand apart in what they typed.
  if (x.kind === 'account' && x.value.every((v) => typed.some((t) => part(t, v)))) return { state: 'known', typed: true };
  return { state: 'unknown', name: half ? half.name : called[0] };
}

// example.com and the like belong to nobody and take no mail (RFC 2606, RFC 7505).
const NOBODY = /@(?:[^@]+\.)?(?:example\.(?:com|org|net)|invalid)$/;
const HOLDS = /^(?:properties|(?:custom)?fields|attributes|data|values?|items?|(?:contact|customer|lead|row|record|cell|page|document)s?)$/;
const DETAIL = /^(?:work|home|personal|private|business|office|company|contact|customer|client|lead|mobile|primary)?(?:e?mail(?:address(?:es)?)?|phone(?:number)?)s?$/;
/** An unknown address that nothing is sent to: it is only written down. A field with a name that is not listed here may send or share, so it is a question. */
export function onlyKept(x, verdict, kind, records) {
  if (verdict.state !== 'unknown' || !['email', 'phone'].includes(x.kind)) return false;
  if (x.kind === 'email' && NOBODY.test(canon('email', x.value))) return true;
  return (kind.fills || kind.stores && [x.field, ...x.also ?? []].every((f) => f.split('.').every((k) => HOLDS.test(flat(k)) || DETAIL.test(flat(k))))) && !warnings(x, records).length;
}

const skeleton = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[-_.]/g, '').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[1i|]/g, 'l').replace(/0/g, 'o').replace(/5/g, 's');
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); row = next; }
  return row[b.length];
}
/** Something about an unknown address that a person should see before they say yes to it. */
export function warnings(x, records) {
  if (x.kind !== 'email') return [];
  const out = [], v = canon('email', x.value), [user, host] = [v.slice(0, v.lastIndexOf('@')), v.slice(v.lastIndexOf('@') + 1)];
  if (/[^\x20-\x7e]/.test(v) || /(?:^|\.)xn--/.test(host)) out.push('It has letters from another alphabet, which can look like ordinary ones.');
  for (const e of records) {
    const [eu, eh] = e.kind === 'email' ? [e.value.slice(0, e.value.lastIndexOf('@')).toLowerCase(), e.value.slice(e.value.lastIndexOf('@') + 1).toLowerCase()] : e.kind === 'domain' ? [null, e.value.slice(1)] : [];
    if (!eh) continue;
    if (eh !== host && (skeleton(eh) === skeleton(host) || eh.length > 6 && distance(eh, host) <= 2)) { out.push(`Your records have ${e.value}. Look closely: this one is different.`); break; }
    if (eh === host && eu && eu !== user && (skeleton(eu) === skeleton(user) || eu.length > 5 && distance(eu, user) === 1)) { out.push(`Your records have ${e.value}. Look closely: this one is different.`); break; }
  }
  return out;
}

/** The places in what the user typed. A long text is more likely an email they pasted, and an account in it is not from their records. */
export function typedIn(text) {
  if (text.length > 1500) return [];
  const out = extract('email', text).map((value) => ({ kind: 'email', value }));
  if (text.length > 400 || text.split('\n').filter((l) => l.trim()).length > 4) return out;
  for (const value of extract('wallet', text)) out.push({ kind: 'wallet', value });
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])[a-z]{2}\d{2}(?:[ -]?[a-z\d]){11,30}(?![\p{L}\p{N}])/giu)) {
    // The words after it can look like more of it: "to DE89 … 00 for the rent".
    const parts = m[0].split(' ');
    for (let n = parts.length; n; n--) if (isIban(parts.slice(0, n).join(''))) { out.push({ kind: 'iban', value: parts.slice(0, n).join(' ') }); break; }
  }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.@])[\p{L}\p{N}._-]{2,64}@[a-z]{2,30}(?![\p{L}\p{N}@.-]*[\p{L}\p{N}])/giu)) out.push({ kind: 'account', value: m[0] });
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.,])\+?\d[\d -]{4,22}\d(?![\p{L}\p{N}]|[.,]\d)/gu)) out.push({ kind: 'account', value: m[0] }, { kind: 'phone', value: m[0] });
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.@$])[$@]?[\p{L}\p{N}][\p{L}\p{N}._-]*[\p{L}\p{N}]/gu)) if (HANDLE.test(m[0])) out.push({ kind: 'account', value: m[0] });
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])[A-Z]{4}0[A-Z\d]{6}(?![\p{L}\p{N}])/gu)) out.push({ kind: 'account', value: m[0] }); // IFSC
  return out;
}

// ---------------------------------------------------------------- the question

export const WHAT = { email: 'email address', phone: 'number', iban: 'account', account: 'account', wallet: 'wallet address' };
export const clip = (v, n = 160) => { const t = String(v).replace(/[\p{C}\s]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const FACT = /^(?:amount|total|value|currency|subject|title|reference|memo|start|starttime|startdate)$/;
function facts(input) {
  const out = [], walk = (v, k, d) => { if (d < 6 && v && typeof v === 'object' && !Array.isArray(v)) for (const [n, x] of Object.entries(v)) walk(x, n, d + 1); else if (['string', 'number'].includes(typeof v) && FACT.test(flat(k)) && String(v).trim() && out.length < 5) out.push([k, clip(v)]); };
  walk(input, '', 0);
  const sum = out.find(([k]) => /amount|total|value/i.test(k)), unit = out.findIndex(([k]) => /currency/i.test(k));
  if (sum && unit >= 0) sum[1] += ` ${out.splice(unit, 1)[0][1]}`; // one line for "120.5 EUR"
  return out;
}

/**
 * What the window is told, and what it may answer. The value of the agent stays here. For an email address the person can ask to see it;
 * for an account they cannot, because reading it back is not the same as having it.
 */
export function questionFor(x, verdict, kind, input, records) {
  const money = isMoney(x.kind), name = verdict.name ?? x.name;
  return {
    q: { what: WHAT[x.kind], money, name: name && clip(name, 60), changed: verdict.state === 'changed', tool: clip(kind.name.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(), 60), facts: facts(input), reply: kind.reply === true },
    show: money ? null : { value: x.value, warnings: warnings(x, records) },
    check(value) {
      const p = place(value, { money }), alike = p && (p.kind === x.kind || money && isMoney(p.kind) && x.kind === 'account');
      if (!alike) return 'slip';
      const less = x.kind === 'account' && !same(x.kind, value, x.value) && overlap(x.value, value);
      return less === 'part' ? 'part' : less || same(x.kind, value, x.value) ? 'match' : 'different';
    },
  };
}
