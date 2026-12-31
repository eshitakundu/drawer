/**
 * The Claude Code hook: before a tool sends or pays, is the place it goes to in the user's own records?
 * It can only stop a call. It never says "allow", so whatever Claude Code would ask or refuse, it still does.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addresses, isMoney, judge, place, places, same, toolKind, typedIn, warnings } from './own.js';
import { readPrompt } from './prompt.js';
import { Saved } from './saved.js';
import { privateDir, stateDir, withLock } from './state.js';
import { askInWindow } from './window.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), DAYS = 14, MANY = 5;
const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Errand held this. ${reason}` } });

/** What one session needs to remember: places, message ids and nothing else that was typed or read. */
class Notes {
  constructor(session, state) { this.dir = path.join(state, 'own'); this.file = path.join(this.dir, `${createHash('sha256').update(String(session)).digest('hex').slice(0, 32)}.json`); }
  read() { try { return { typed: [], queued: [], seen: {}, me: [], ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch (e) { if (e.code === 'ENOENT') return { typed: [], queued: [], seen: {}, me: [] }; throw e; } }
  change(fn) {
    privateDir(this.dir);
    return withLock(`${this.file}.lock`, () => { const n = this.read(); fn(n); const tmp = `${this.file}.${process.pid}.new`; fs.writeFileSync(tmp, JSON.stringify(n), { mode: 0o600 }); fs.renameSync(tmp, this.file); return n; });
  }
  /** Sessions nobody has touched for two weeks. */
  sweep() { for (const f of fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []) try { const p = path.join(this.dir, f); if (Date.now() - fs.statSync(p).mtimeMs > DAYS * 864e5) fs.unlinkSync(p); } catch { /* another session was quicker */ } }
}

// ---------------------------------------------------------------- who is in a message or a draft

const flat = (s) => String(s).replace(/[^a-z\d]/gi, '').toLowerCase();
const mails = (v) => [v].flat(3).flatMap((x) => isObj(x) ? mails(x.email ?? x.address ?? x.emailAddress ?? []) : typeof x === 'string' ? (addresses(x) ?? []).map((m) => m.value.toLowerCase()) : []);
/**
 * Reads the fields of what a mail server answered, never the text of a message: what stands in a text stays one string here.
 * If two answers disagree about a message, both count, so a false one can add a person to check and never take one away.
 */
export function learn(output, notes) {
  const see = (id, from, to) => { if (typeof id !== 'string' || !id || !from.length && !to.length) return; const m = notes.seen[id] ??= { from: [], to: [] }; m.from = [...new Set([...m.from, ...from])]; m.to = [...new Set([...m.to, ...to])]; };
  const walk = (v, thread, depth) => {
    if (depth > 12) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, thread, depth + 1));
    if (!isObj(v)) return;
    const by = Object.fromEntries(Object.entries(v).map(([k, x]) => [flat(k), x])), from = mails([by.replyto ?? [], by.sender ?? by.from ?? []]), to = mails([by.torecipients ?? by.to ?? [], by.ccrecipients ?? by.cc ?? [], by.bccrecipients ?? by.bcc ?? []]);
    const t = by.threadid ?? (Array.isArray(by.messages) ? by.id : thread);
    if ([by.labelids].flat().includes('SENT')) notes.me = [...new Set([...notes.me, ...mails(by.sender ?? by.from ?? [])])];
    see(by.id ?? by.messageid, from, to); see(by.draftid, from, to); see(t, from, to);
    for (const x of Object.values(v)) if (typeof x === 'object') walk(x, t, depth + 1);
  };
  const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const top = (v) => typeof v === 'string' ? json(v) : Array.isArray(v) ? v.map((x) => isObj(x) && typeof x.text === 'string' && x.type === 'text' ? json(x.text) : x) : isObj(v) && Array.isArray(v.content) ? [top(v.content), v.structuredContent] : v;
  walk(top(output), undefined, 0);
}
function field(input, re, depth = 0) {
  for (const [k, v] of Object.entries(input)) if (re.test(flat(k)) && typeof v === 'string' && v) return v;
  for (const v of Object.values(input)) { // some tools keep their arguments one level down, or as JSON
    let x = v;
    if (typeof v === 'string' && /^\s*[[{]/.test(v)) try { x = JSON.parse(v); } catch { /* text */ }
    const got = x && typeof x === 'object' && depth < 6 ? field(x, re, depth + 1) : undefined;
    if (got) return got;
  }
}

/** The people an email goes to that the call does not name. A string is the reason why nobody can tell. */
function implied(kind, input, found, notes) {
  const draft = field(input, /^draftid$/) ?? (/draft/i.test(kind.name) ? field(input, /^id$/) : undefined);
  if (draft) {
    const d = notes.seen[draft];
    return d?.to.length ? d.to : 'It sends a draft, and Errand has not seen who the draft is to. Open the draft with the tool that reads drafts, or send it as a new email with its address, then try again.';
  }
  if (!kind.reply && !input.replyAll && !input.reply_all) return [];
  const id = field(input, /^(?:messageid|replytomessageid|inreplyto|emailid|id)$/) ?? field(input, /^(?:threadid|replythreadid|conversationid)$/), all = input.replyAll === true || input.reply_all === true || /all/i.test(kind.name.replace(/call/gi, '')), to = found.some((x) => /^to\b/i.test(x.field));
  if (id === undefined || to && !all) return [];
  const m = notes.seen[id];
  if (!m) return 'It answers an email, and Errand has not seen who that email is from. Read that message first, or name the address in the call, then try again.';
  const own = m.from.length && m.from.every((x) => notes.me.includes(x)); // an answer to one's own email goes to the people it was sent to
  return [...(to || own ? [] : m.from), ...(all || own && !to ? m.to : [])].filter((x) => !notes.me.includes(x));
}

// ---------------------------------------------------------------- the question

const WHAT = { email: 'email address', phone: 'number', iban: 'account', account: 'account', wallet: 'wallet address' };
const clip = (v, n = 160) => { const t = String(v).replace(/[\p{C}\s]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const FACT = /^(?:amount|total|value|currency|subject|title|reference|memo|start|starttime|startdate)$/;
function facts(input) {
  const out = [], walk = (v, k, d) => { if (d < 6 && isObj(v)) for (const [n, x] of Object.entries(v)) walk(x, n, d + 1); else if (['string', 'number'].includes(typeof v) && FACT.test(flat(k)) && String(v).trim() && out.length < 5) out.push([k, clip(v)]); };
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
      return same(x.kind, value, x.value) ? 'match' : 'different';
    },
  };
}

/** Resolves with { ok, value, name, save } once the person has answered, or with { ok: false, why }. */
export function askPerson({ q, show, check }, { open } = {}) {
  return new Promise((resolve) => {
    let tries = 0, last;
    const done = (r) => { resolve(r); return { state: r.ok ? 'match' : r.why }; };
    askInWindow(q, (value, save, step) => {
      if (value === null) return done({ ok: false, why: last ?? 'stopped' });
      if (step === 'show' && show) return { state: 'show', ...show, again: true };
      if (step === 'yes' && show) return done({ ok: true, save, shown: true });
      const r = check(value);
      if (r === 'slip') return { state: 'slip', again: true };
      if (r === 'match') return done({ ok: true, save });
      last = 'different';
      return ++tries < 3 ? { state: 'different', again: true } : done({ ok: false, why: 'different' });
    }, () => resolve({ ok: false, why: 'no window' }), { page: './own.html', ...(open && { open }) });
  });
}

const WHY = {
  different: (w) => `The user looked up the ${w} in their own records, and it is not the one in this call. The one you have may be false. Do not send it another way, and do not repeat it as the right one. Tell the user where you found it.`,
  stopped: (w) => `The user did not confirm the ${w}. Do not try it another way. Ask them what they want.`,
  'no window': (w) => `Errand does not know this ${w}, and its window did not open. Ask the user to type the ${w} from their own records in a message. Do not show them the one you have, or they may only copy it.`,
};

/** One window at a time: five emails at once would otherwise open five. */
async function turn(state, fn) {
  const file = path.join(privateDir(path.join(state, 'own')), 'asking'), me = `${process.pid}`;
  for (;;) {
    try { fs.writeFileSync(file, me, { flag: 'wx', mode: 0o600 }); break; } catch (e) { if (!['EEXIST', 'EPERM'].includes(e.code)) throw e; }
    let pid = 0;
    try { pid = Number(fs.readFileSync(file, 'utf8')); if (pid) process.kill(pid, 0); else if (Date.now() - fs.statSync(file).mtimeMs > 5000) fs.unlinkSync(file); } catch (e) { if (e.code === 'ESRCH') try { fs.unlinkSync(file); } catch { /* gone */ } }
    await new Promise((r) => setTimeout(r, 150));
  }
  try { return await fn(); } finally { try { fs.unlinkSync(file); } catch { /* gone */ } }
}

// ---------------------------------------------------------------- events

/** The records and the program must not be changed by what runs in Claude. A shell can hide a path, so this stops the plain way only. */
function touchesOwn(tool, input, state) {
  const slash = (s) => String(s).replaceAll('\\', '/').toLowerCase(), home = slash(os.homedir()), dirs = [state, path.join(os.homedir(), '.local', 'share', 'errand')].map(slash);
  if (typeof input.command === 'string') { const c = slash(input.command).replace(/["']/g, ''); return dirs.some((d) => [d, d.replace(home, '~'), d.replace(home, '$home'), d.replace(home, '$env:userprofile'), d.replace(/^([a-z]):/, '/$1')].some((x) => c.includes(x))) || /\berrand(?:\.js|-guard)?\s+(?:records|saved|uninstall)\b/.test(c) || /\bdrawer\s+(?:records|saved|uninstall)\b/.test(c); }
  const file = input.file_path ?? input.notebook_path;
  if (typeof file !== 'string' || tool === 'Read') return false;
  const p = slash(path.resolve(file));
  return dirs.some((d) => p === d || p.startsWith(`${d}/`));
}

export async function handleOwn(event, { state = stateDir(), open } = {}) {
  const notes = new Notes(event.session_id, state), tool = event.tool_name ?? '', input = isObj(event.tool_input) ? event.tool_input : {};
  if (event.hook_event_name === 'UserPromptSubmit') {
    const { text, machine } = readPrompt(String(event.prompt ?? ''), [], event), got = machine ? [] : typedIn(text);
    // What the agent put in a timer comes back as if the user had typed it.
    if (got.length) notes.change((n) => { const fresh = got.filter((x) => ![...n.typed, ...n.queued].some((y) => y.kind === x.kind && same(x.kind, x.value, y.value))); n.typed = [...n.typed, ...fresh].slice(-200); });
    notes.sweep();
    return null;
  }
  if (event.hook_event_name === 'PostToolUse') {
    if (/mail|message|thread|draft|inbox|send|reply|forward/i.test(tool) && !/attachment|file|download/i.test(tool)) {
      const n = { seen: {}, me: [] };
      learn(event.tool_response, n);
      const { what } = toolKind(tool), p = what === 'draft' ? places(input).found.filter((x) => x.kind === 'email').map((x) => x.value.toLowerCase()) : [];
      if (p.length) for (const id of new Set([...Object.keys(n.seen), idIn(event.tool_response), input.draftId ?? input.draft_id])) if (typeof id === 'string') (n.seen[id] ??= { from: [], to: [] }).to.push(...p);
      if (Object.keys(n.seen).length || n.me.length) notes.change((all) => { all.me = [...new Set([...all.me, ...n.me])]; for (const [id, m] of Object.entries(n.seen)) { const o = all.seen[id] ??= { from: [], to: [] }; o.from = [...new Set([...o.from, ...m.from])]; o.to = [...new Set([...o.to, ...m.to])]; } });
    }
    return null;
  }
  if (event.hook_event_name !== 'PreToolUse') return null;
  if (/^(?:Cron|ScheduleWakeup|RemoteTrigger|SendMessage|TaskCreate)/.test(tool)) {
    const got = typedIn(JSON.stringify(input).slice(0, 1500));
    if (got.length) notes.change((n) => { n.queued = [...n.queued, ...got.filter((x) => !n.typed.some((y) => y.kind === x.kind && same(x.kind, x.value, y.value)))].slice(-200); });
    return null;
  }
  if (!tool.startsWith('mcp__')) return touchesOwn(tool, input, state) ? deny('This reaches into the user\'s own records or Errand itself. Only the user does that, in their own terminal.') : null;

  const kind = toolKind(tool, input);
  if (kind.what !== 'act') return null;
  const { found, unclear, names } = places(input, kind), seen = notes.read(), more = implied(kind, input, found, seen);
  const proxied = async () => (await import('./install.js')).proxied(tool, event.cwd ?? process.cwd()); // loaded only for a call that would be held
  if ((unclear.length || typeof more === 'string') && await proxied()) return null;
  if (unclear.length) return deny(`It cannot read who this goes to in "${clip(unclear[0], 60)}". Put each address or account in a field of its own, with no other text, and try again. If the tool has no such field, ask the user to do this step.`);
  if (typeof more === 'string') return deny(more);
  const all = [...found, ...more.filter((v) => !found.some((x) => x.kind === 'email' && same('email', x.value, v))).map((value) => ({ kind: 'email', value, field: 'reply' }))];
  const saved = new Saved(state), look = () => { const records = saved.read(), n = notes.read(); return all.map((x) => ({ x, verdict: judge(x, names, records, n.typed), records })).filter((y) => y.verdict.state !== 'known'); };
  const open1 = look();
  if (!open1.length || await proxied()) return null;
  if (open1.length > MANY) return deny(`${open1.length} of the people here are not in the user's records. Ask them to import their contacts first: errand records import <file>. Or send it to fewer people at a time.`);
  return turn(state, async () => {
    for (let next; (next = look()[0]);) { // again each time: an answer to one call may settle another
      const { x, verdict, records } = next, about = questionFor(x, verdict, kind, input, records), a = await askPerson(about, { open });
      if (!a.ok) return deny((WHY[a.why] ?? WHY.stopped)(WHAT[x.kind]));
      const shown = [x.value].flat().join(' ');
      if (a.save) saved.keep({ kind: x.kind, name: verdict.name ?? x.name ?? shown, value: shown }, verdict.state === 'changed');
      // A changed account that is only used once has to pass this time, although the records say something else.
      if (verdict.state === 'changed' && !a.save) { const i = all.indexOf(x); all.splice(i, 1); } else notes.change((n) => n.typed.push({ kind: x.kind, value: shown }));
    }
    return null;
  });
}
const idIn = (v) => { const m = /"?(?:draft[_ ]?id|id)"?\s*[:=]\s*"?([\w-]{2,})/i.exec(typeof v === 'string' ? v : JSON.stringify(v ?? '').replace(/\\"/g, '"')); return m?.[1]; };

/** Raw stdin in, { stdout, stderr, code } out. Every failure before a call stops the call. */
export async function runOwnHook(raw, options) {
  let event;
  try {
    event = JSON.parse(raw);
    if (!isObj(event) || typeof event.hook_event_name !== 'string') throw new Error('not a hook event');
    const out = await handleOwn(event, options);
    return { code: 0, stdout: out ? JSON.stringify(out) : '', stderr: '' };
  } catch (e) {
    if (!event || event.hook_event_name === 'PreToolUse') return { code: 2, stdout: '', stderr: `Errand failed, so it held this: ${e.message}\n` };
    return { code: 0, stdout: JSON.stringify({ systemMessage: `Errand failed: ${e.message}` }), stderr: '' };
  }
}
