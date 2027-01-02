/**
 * What the agent has read in a session, what the user typed, and what each person has been told. Only as HMAC values, made with a key that stays in Errand's folder.
 * A day has few possible values, so somebody with the key and these files could guess one. This is against a casual look, not against a program that runs as you.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { canon } from './core.js';
import { contents, fresh, indexed, keysOf, outgoing, readAs, sourceOf, typedBy } from './facts.js';
import { answerOf, clip, toolKind } from './own.js';
import { readPrompt } from './prompt.js';
import { Saved } from './saved.js';
import { privateDir, withLock } from './state.js';

const YEAR = 365 * 864e5, SIZE = 8, SHOWN = 40;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
const write = (file, text) => { const tmp = `${file}.${process.pid}.new`; fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, file); };
/** Which of `want` stand in a string of values, eight letters each. */
const hits = (s, want) => { const out = new Set(); for (let i = 0; i < (s?.length ?? 0); i += SIZE) { const k = s.slice(i, i + SIZE); if (want.has(k)) out.add(k); } return out; };
const join = (...sets) => new Set(sets.flatMap((s) => [...s]));
const today = () => { const d = new Date(); return `${d.getMonth() + 1}-${d.getDate()}`; };

/** A place a message goes to, in one way of writing it. */
const personKey = (kind, value) => kind === 'phone' ? `who:${String(value).replace(/\D/g, '').slice(-8)}` : `who:${canon('email', value)}`;

export class Told {
  #key;
  constructor(state, session) {
    this.state = state; this.dir = path.join(state, 'told');
    this.file = path.join(state, 'own', `${createHash('sha256').update(String(session)).digest('hex').slice(0, 32)}.facts`);
  }
  #read() {
    const file = path.join(this.state, 'facts.key');
    if (!read(file)) { privateDir(this.state); withLock(`${file}.lock`, () => { if (!read(file)) write(file, randomBytes(32).toString('base64')); }); }
    const key = Buffer.from(read(file), 'base64');
    if (key.length !== 32) throw new Error(`${file} is damaged`);
    return key;
  }
  hash = (s) => createHmac('sha256', this.#key ??= this.#read()).update(s).digest('base64').slice(0, SIZE);
  all = (list) => list.map(this.hash).join('');

  /** One line for each thing that happened in the session. */
  note(...entries) {
    if (!entries.length) return;
    privateDir(path.dirname(this.file));
    withLock(`${this.file}.lock`, () => fs.appendFileSync(this.file, entries.map((e) => `${JSON.stringify({ key: this.hash('key'), ...e })}\n`).join(''), { mode: 0o600 }));
  }
  lines() {
    if (!fs.existsSync(this.file)) return [];
    const list = withLock(`${this.file}.lock`, () => read(this.file)).split('\n').filter(Boolean).map((l) => JSON.parse(l)); // a damaged line throws, and that holds the call
    if (list.some((e) => e.key !== this.hash('key'))) throw new Error('the key of this session is gone, so what it read cannot be compared. Start a new session');
    return list;
  }

  #person(key) { return path.join(this.dir, `${createHash('sha256').update(this.hash(key)).digest('hex').slice(0, 32)}.json`); }
  /** What this person was told in the past year: [{ at, x, w, k }]. */
  knows(key) { const text = read(this.#person(key)); return text ? JSON.parse(text).filter((e) => Date.now() - e.at < YEAR) : []; }
  /** Adds what is new. The same again only gets today's date. */
  tell(key, { x, w = '', k = '' }) {
    const file = this.#person(key);
    privateDir(this.dir);
    withLock(`${file}.lock`, () => {
      const split = (s) => s.match(/.{8}/g) ?? [], now = { at: Date.now(), x, w, k }, out = [];
      for (const e of this.knows(key)) { const keep = Object.fromEntries(['x', 'w', 'k'].map((f) => { const have = new Set(split(now[f])); return [f, split(e[f]).filter((v) => !have.has(v)).join('')]; })); if (keep.x || keep.w || keep.k) out.push({ at: e.at, ...keep }); }
      write(file, JSON.stringify([...out, now]));
    });
  }
  forget(key) { const file = this.#person(key), there = fs.existsSync(file); if (there) fs.unlinkSync(file); return there; }
  /** Files nobody was told anything new in for a year, and what is that old in the others. */
  sweep() {
    for (const f of fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []) try {
      const p = path.join(this.dir, f);
      if (!f.endsWith('.json')) { if (Date.now() - fs.statSync(p).mtimeMs > 864e5) fs.unlinkSync(p); continue; }
      const list = JSON.parse(read(p)), keep = list.filter((e) => Date.now() - e.at < YEAR);
      if (!keep.length) fs.unlinkSync(p); else if (keep.length < list.length) withLock(`${p}.lock`, () => write(p, JSON.stringify(JSON.parse(read(p)).filter((e) => Date.now() - e.at < YEAR))));
    } catch { /* another session was quicker */ }
  }
}

/** Forgets what the people under this name, or at this address, were told. Returns how many there were. */
export function forgetTold(state, name, entries) {
  if (!fs.existsSync(path.join(state, 'facts.key'))) return 0;
  const told = new Told(state, ''), keys = new Set(entries.filter((e) => ['email', 'phone'].includes(e.kind)).map((e) => personKey(e.kind, e.value)));
  if (name.includes('@')) keys.add(personKey('email', name.trim())); else if (name.replace(/\D/g, '').length > 7) keys.add(personKey('phone', name));
  return [...keys].filter((k) => told.forget(k)).length;
}

// ---------------------------------------------------------------- what happened

/** The user typed this. What was pasted, and what the agent had queued, is not theirs. */
export function typed(event, state) {
  const { text, machine } = readPrompt(String(event.prompt ?? ''), [], event), told = new Told(state, event.session_id);
  told.sweep();
  if (machine || !text) return;
  const { x, w, k } = typedBy(text), queued = told.lines().filter((e) => e.s === 'queued'), not = (l, f) => l.map(told.hash).filter((h) => !queued.some((q) => hits(q[f], new Set([h])).size)).join('');
  told.note({ s: 'user', x: not(x, 'x'), w: not(w, 'w'), k: not(k, 'k') });
}
/** The agent set this to come back later, as if the user had typed it. */
export function queued(event, state) {
  const told = new Told(state, event.session_id), { x, w, k } = typedBy(Object.values(event.tool_input ?? {}).filter((v) => typeof v === 'string').join('\n'));
  told.note({ s: 'queued', x: told.all(x), w: told.all(w), k: told.all(k) });
}

const hashed = (out, told, named) => ({
  details: out.details.filter((d) => !d.names?.some((n) => named.has(n))).map((d) => ({ ...d, look: d.look.map((g) => g.map((r) => r.map(told.hash))), emit: d.emit.map(told.hash), twin: d.look.flat(2).filter((k) => k.startsWith('b:')).map((k) => [told.hash(k), told.hash(`d:${k.slice(2)}`)]) })),
  words: out.words.map((t) => t && { ...t, key: told.hash(t.key) }),
});
/** A draft is kept field by field, so that a new subject does not hide the old text. Without the words: only values. */
function draftFields(input, told) {
  const out = {};
  for (const [n, text] of Object.entries(contents(input))) {
    const say = outgoing(text, { today: today() }), has = indexed(text);
    if (/^(?:draft)?id$/.test(n)) continue;
    const h = say && hashed(say, told, new Set());
    out[told.hash(`f:${n}`)] = h ? { details: h.details.map(({ kind, look, emit, twin }) => ({ kind, look, emit, twin })), words: h.words.map((t) => t && [t.key, t.stock, t.long, t.last].map((v) => v === true ? 1 : v || 0)), x: told.all(has.x), w: told.all(has.w), k: told.all(has.k) } : { unread: true };
  }
  return out;
}
/** Before the agent changes a draft: what it adds counts at once, also if the draft is sent in the same moment. */
export function drafting(event, state, id) { const told = new Told(state, event.session_id), fields = draftFields(event.tool_input ?? {}, told); if (id && Object.keys(fields).length) told.note({ s: 'draft', d: [told.hash(id)], more: true, f: fields }); }
/** The fields of a draft as they are now, or null if its text was never seen. */
function draftOf(lines, id, told) {
  const h = told.hash(id);
  let f = null;
  for (const e of lines) if (e.s === 'draft' && e.d.includes(h)) f = e.whole ? { ...e.f } : e.more ? { ...f, ...Object.fromEntries(Object.entries(e.f).map(([n, v]) => [`${n}*`, v])) } : { ...Object.fromEntries(Object.entries(f ?? {}).filter(([n]) => !(n.replace(/\*$/, '') in e.f))), ...e.f };
  return f;
}

const failed = (r) => { const v = [answerOf(r, true)].flat(3); return r?.isError === true || v.some((x) => x && typeof x === 'object' && (x.isError === true || x.success === false || x.ok === false || x.error || /fail|error|reject|denied|bounced|blocked/i.test(x.status ?? '')) || typeof x === 'string' && x.length < 1000 && /^\s*(?:error|failed|failure|could not|cannot|unable)\b|\bnot (?:been )?(?:sent|delivered)\b|\b(?:insufficient|quota exceeded|permission denied|forbidden|unauthori[sz]ed)\b/i.test(x)); };
const NO = /\b(?:fail\w*|errors?|invalid|block\w*|reject\w*|denied|forbidden|unauthori[sz]ed|insufficient|quota|bounced?|undeliver\w*|time(?:d[ -]?)?out|un(?:sent|able|known|available)|cannot|not|nothing|none|no|(?<!\.)0(?!\.)|[45]\d\d|schedul\w*|outbox|compos\w*|skipp\w*|suppress\w*|moderat\w*|offline|trash|approv\w*|would|will|drafts?|dry|simulat\w*|pending|review|a?wait\w*|hold|held|cancel\w*|expire\w*|later|retry|again|must|may|before|unless|limit|exceptions?)\b|n['’]t\b|not_/i;
const YES = /\b(?:sent|success\w*|deliver(?:ed|y)|queued|accepted|created|updated|added|shared|invited|done|ok)\b/i, GOOD = /^(?:sent|success(?:ful)?|succeeded|ok|delivered|queued|accepted|created|updated|confirmed|tentative|done|completed?|true|2\d\d)$/i;
/** Did the message go out? Only an id of it, a state from a short list, or a plain word for it says so, and nothing may speak against it. A send that is wrongly taken for a failed one only costs a question. */
function went(r) {
  let yes = false, no = failed(r);
  const walk = (v, k, d) => {
    const n = k.replace(/[^a-z]/gi, '').toLowerCase();
    if (d > 12) no = true;
    else if (/^(?:rejected|failed|invalid|undelivered|pending|schedul|skipped|suppress)|(?:errors?|failures?|exceptions?)$/.test(n)) { if (Array.isArray(v) ? v.length : v && v !== 'false') no = true; }
    else if (Array.isArray(v)) { if (n === 'accepted' && !v.length) no = true; for (const x of v) walk(x, k, d + 1); }
    else if (v && typeof v === 'object') for (const [m, x] of Object.entries(v)) walk(x, m, d + 1);
    else if (v === null || v === undefined || n === 'responsestatus') return; // an invitation that nobody has answered did go out
    else if (/^(?:dryrun|draft|isdraft|simulated|testmode)$/.test(n) && v && v !== 'false' || n === 'labelids' && v === 'DRAFT') no = true;
    else if (/status(?:code)?$|^(?:state|lastevent|code|sent|success\w*|ok|delivered|accepted)$/.test(n)) { if (n === 'accepted' && String(v).includes('@') || GOOD.test(v)) yes = true; else no = true; }
    else if (/^(?:id|(?:gmail|e?mail|message|event|sms|comment|document|page)id|sid)$/.test(n) && v) yes = true;
    // Free text, but not the text of the message itself, which a server may send back.
    else if (typeof v === 'string' && v.length < 1000 && (!k || /^(?:result|message|msg|detail|details|reason|text|info|response|outcome|notes?|warnings?)$/.test(n))) { if (NO.test(v)) no = true; else if (YES.test(v)) yes = true; }
  };
  walk(answerOf(r, true), '', 0);
  return yes && !no;
}
const people = (list) => [...new Set(list.map((x) => personKey(x.kind, x.value)))];

/** Before an answer is read. If that never ends, because it fails or takes too long, the line stays and holds the next message. */
export function reading(event, state) {
  const source = sourceOf(event.tool_name ?? ''), told = new Told(state, event.session_id), id = randomBytes(6).toString('base64');
  if (!source) return () => {};
  told.note({ s: source, p: [], lost: id });
  return () => told.note({ s: 'read', id });
}
/** A tool has answered. `to`: who a message went to. `drafts`: the ids of a draft it wrote or sent. */
export function answered(event, state, { to, drafts, me }) {
  const told = new Told(state, event.session_id), tool = event.tool_name ?? '', input = event.tool_input ?? {}, kind = toolKind(tool, input), lines = [];
  const mine = new Set(kind.what ? Object.values(contents(input)).flatMap((t) => { const i = indexed(t); return [...i.x, ...i.w, ...i.k]; }) : []); // the agent brought these itself
  if (kind.what === 'draft' && drafts.length && !failed(event.tool_response)) lines.push({ s: 'draft', d: drafts.map(told.hash), by: true, f: draftFields(input, told) });
  if (kind.what === 'act' && to.length && went(event.tool_response)) {
    const now = told.lines(), sent = [...Object.values(contents(input)).map((t) => { const i = indexed(t); return { x: told.all(i.x), w: told.all(i.w), k: told.all(i.k) }; }), ...drafts.flatMap((id) => Object.values(draftOf(now, id, told) ?? {}))];
    for (const p of people(to)) {
      // What the user let through only this time is not remembered.
      const h = told.hash(p), once = new Set(now.filter((e) => e.s === 'once' && e.p.includes(h)).flatMap((e) => e.x.match(/.{8}/g) ?? [])), cut = (f) => sent.map((s) => s[f] ?? '').join('').match(/.{8}/g)?.filter((v) => !once.has(v)) ?? [];
      const all = { x: [...new Set(cut('x'))].join(''), w: [...new Set(cut('w'))].join(''), k: [...new Set(cut('k'))].join('') };
      if (all.x || all.w || all.k) told.tell(p, all);
    }
  }
  const source = sourceOf(tool);
  // A second text in the same answer, such as a quoted message, adds to the draft and does not replace it.
  if (source) for (const [i, e] of readAs(answerOf(event.tool_response, true), tool).entries()) {
    const ids = [...e.ids, ...(e.draft ? drafts : [])].map(told.hash);
    if (e.draft && kind.what === null && e.body) { lines.push({ s: 'draft', d: ids, [lines.some((l) => l.s === 'draft' && l.d.some((d) => ids.includes(d))) ? 'more' : 'whole']: true, f: draftFields({ [`text${i}`]: e.text.join('\n') }, told) }); }
    if (e.draft && e.ids.length && told.lines().some((l) => l.by && l.d.some((d) => ids.includes(d)))) continue; // the agent wrote it here
    let k;
    // What cannot be read cannot be compared either, so the next message is held.
    try { k = keysOf(e); } catch { lines.push({ s: source, p: [], lost: 'unread' }); continue; }
    const not = (l) => told.all(l.filter((v) => !mine.has(v)));
    lines.push({ s: source, p: people(e.people.filter((v) => !me.includes(v)).map((value) => ({ kind: 'email', value }))).map(told.hash), ...(e.draft && { d: ids }), x: not(k.x), w: not(k.w), n: not(k.n), ...(e.people.length && { k: told.all(k.k) }) });
  }
  told.note(...lines);
}

// ---------------------------------------------------------------- before a message goes

const KIND = { date: 'a date', time: 'a time', phone: 'a phone number', email: 'an email address', address: 'an address', amount: 'an amount', account: 'an account', code: 'a code or number', title: 'a title', text: 'copied text' }, FROM = { calendar: 'the calendar', mail: 'an email', file: 'a file', other: 'another tool' };

/**
 * null, or why the call is held. `to`: [{ kind, value, field }]. `draft`: the id of a draft that it sends. `me`: the user's own addresses. `behind()`: is Errand's proxy in front of this server? `window(question)` asks the person, one at a time.
 */
export async function checkFacts(event, state, { to, draft, me, tool, behind, window }) {
  const told = new Told(state, event.session_id), records = new Saved(state).read();
  const list = [...new Map(to.filter((x) => !(x.kind === 'email' && me.includes(x.value.toLowerCase()))).map((x) => [personKey(x.kind, x.value), x])).entries()].map(([key, x]) => ({ key, h: told.hash(key), x, name: records.find((e) => e.kind === x.kind && personKey(e.kind, e.value) === key)?.name }));
  if (!list.length) return null;
  const first = told.lines(), fields = draft ? draftOf(first, draft, told) : {};
  if (!fields) return 'It sends a draft, and Errand has not seen what is in it. Open the draft with the tool that reads drafts, or send the text as a new email, then try again.';
  if (!first.some((e) => FROM[e.s])) return null;
  const done = new Set(first.filter((e) => e.s === 'read').map((e) => e.id)), lost = first.find((e) => e.lost && !done.has(e.lost));
  if (lost) return `Errand could not read what ${FROM[lost.s]} answered earlier, so it cannot tell if this message repeats it. If that tool has only just answered, try again once. Otherwise ask the user to send it, or to start a new session.`;
  const say = outgoing(Object.values(contents(event.tool_input ?? {})).join('\n'), { today: today() });
  if (!say || Object.values(fields).some((f) => f.unread)) return 'The text is too long, or has too many encoded parts, to be checked. Send it as plain text, and in shorter messages.';
  // A name that stands in the address or in the records of somebody here says nothing new.
  const named = new Set(list.flatMap((p) => `${p.name ?? ''} ${p.x.value}`.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}]+/gu) ?? []));
  const h = hashed(say, told, named), inDraft = Object.values(fields), all = { details: [...h.details, ...inDraft.flatMap((f) => f.details)], words: [...h.words, ...inDraft.flatMap((f) => [...f.words.map((t) => t && { key: t[0], stock: t[1], long: t[2], last: t[3] }), null])] };
  all.twin = new Map(all.details.flatMap((d) => d.twin));
  const want = new Set([...all.details.flatMap((d) => [...d.look.flat(2), ...d.emit]), ...all.words.filter(Boolean).map((t) => t.key), ...all.twin.values()]), pick = (e, ...f) => join(...f.map((n) => hits(e[n], want)));
  const open = new Set([...to.filter((x) => x.kind === 'email' && !/bcc/i.test(x.field ?? '')).map((x) => x.value.toLowerCase()), ...me].map((v) => told.hash(`e:${v}`))); // everybody on the message sees these
  const look = (lines = told.lines()) => {
    const own = draft && told.hash(draft), sources = lines.filter((e) => FROM[e.s] && !(own && e.d?.includes(own))).map((e) => ({ s: e.s, x: pick(e, 'x'), w: pick(e, 'w'), n: pick(e, 'n') })).filter((e) => e.x.size || e.w.size || e.n.size);
    sources.sort((a, b) => Object.keys(FROM).indexOf(a.s) - Object.keys(FROM).indexOf(b.s));
    if (!sources.length) return { lines, found: [] };
    const knows = list.map((p) => { const own = [...lines.filter((e) => e.s === 'user' || e.p?.includes(p.h) && (FROM[e.s] || e.s === 'allowed')), ...told.knows(p.key)]; return { x: join(open, ...own.map((e) => pick(e, 'x'))), w: join(...own.map((e) => pick(e, 'w'))), k: join(...own.map((e) => pick(e, 'k'))) }; });
    return { lines, found: fresh(all, sources, knows) };
  };
  const { lines, found } = look(first);
  if (!found.length || await behind()) return null; // a server behind Errand's proxy is left to it
  const who = (i) => `${list[i].name ? `${clip(list[i].name, 60)} (${clip(list[i].x.value, 100)})` : clip(list[i].x.value, 100)}`, before = (l, s, f = found) => f.some((d) => d.who.some((i) => l.some((e) => e.s === s && e.p.includes(list[i].h) && hits(e.x, new Set(d.keys)).size)));
  const said = (f) => `${f.slice(0, 8).map((d) => `${d.shown ? `"${clip(d.shown, 120)}"` : 'something in the draft'} (${KIND[d.kind]} from ${FROM[d.source]}${list.length > 1 ? `, new for ${d.who.map(who).join(' and ')}` : ''})`).join('; ')}${f.length > 8 ? `; and ${f.length - 8} more` : ''}`, one = [...new Set(found.flatMap((d) => d.who))].map(who).join(' and ');
  const keep = (s, f, i = null) => list.flatMap((p, n) => { const keys = [...new Set(f.filter((d) => d.who.includes(n)).flatMap((d) => d.keys))].join(''); return keys ? [{ s, p: [p.h], x: keys, ...(i && { w: keys, k: keys }) }] : []; });
  const leave = `The user wants this left out: ${said(found)}. Take it out of the message and send the rest. Do not put it in other words or send it another way. If they change their mind, they have to type the detail in the chat themselves.`;
  if (before(lines, 'refused')) return leave;
  if (!before(lines, 'warned')) {
    told.note(...keep('warned', found));
    return `This message tells ${one} something private that they have not been told before: ${said(found)}. Leave out what the user's request does not need, and send it again. If the request does need it, send it again as it is, and Errand asks the user.`;
  }
  return window(async (askPerson) => {
    const { lines, found } = look(); // an answer to another call may have settled it
    if (!found.length) return null;
    if (before(lines, 'refused', found)) return leave;
    const some = [...new Set(found.flatMap((d) => d.who))].sort((a, b) => a - b);
    const a = await askPerson({ tool, who: some.map(who), draft: !!draft && found.every((d) => !d.shown), details: found.slice(0, SHOWN).map((d) => ({ kind: d.kind, shown: d.shown ? clip(d.shown, 200) : null, source: d.source, who: d.who.map((i) => some.indexOf(i)) })), more: Math.max(0, found.length - SHOWN) });
    if (a.ok) { if (a.save) for (const e of keep('allowed', found, true)) { const p = list.find((y) => y.h === e.p[0]); told.note(e); told.tell(p.key, e); } else told.note(...keep('once', found)); return null; }
    if (a.why === 'left') { told.note(...keep('refused', found)); return leave; }
    if (a.why === 'no window') return `This message tells ${one} something private that they have not been told before: ${said(found)}. Errand's window did not open. Leave it out, or ask the user to type the detail they want to share in a message of their own.`;
    return `The user did not say yes to this: ${said(found)}. Leave it out, or ask them what they want.`;
  });
}
