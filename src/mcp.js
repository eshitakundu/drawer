// Errand as an MCP proxy: agent <-> errand <-> any stdio MCP server.
//
// The user's words come from a file the operator controls, or from what the Claude Code hook
// wrote down in the same session. No tool argument, tool result or protocol message can add
// to them. If the agent has a tool that can write either, the gate is worth nothing: keep
// them outside anything the agent can reach.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Session, compile, readSlip, slipPrompt } from './index.js';
import { canon, extract, ibanOk, isObj, own, showSource, sources } from './core.js';
import { allTyped, judgePrompt, leftOut, onlyDetail, readJudge, reworded, unsure } from './compile.js';
import { fold } from './own.js';
import { Saved, doubted, mayTurn, payeeIn, plainMail, recipientsIn } from './saved.js';
import { askInWindow } from './window.js';
import { Store, flatten, loadPolicy, parseStrict } from './hook.js';
import { privateDir, remove, stateDir, withLock } from './state.js';

const stable = (v) => Array.isArray(v) ? `[${v.map(stable)}]` : isObj(v) ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k]))}}` : JSON.stringify(v);
const sha = (s) => createHash('sha256').update(s).digest('hex');

// Client requests we understand. Anything else is refused: a method we have not looked at
// could be another way to act (tasks/*, for one, returns tool results out of our sight; completion/complete carries
// free text to the server).
const PASS = new Set(['initialize', 'ping', 'logging/setLevel', 'tools/list', 'resources/list', 'resources/templates/list', 'prompts/list']);
// Requests that return somebody's text. Gated as reads and recorded, like a tool.
const READS = {
  'resources/read': { effect: 'read', output: 'untrusted', args: { uri: { role: 'target', kind: 'text' } } },
  'resources/subscribe': { effect: 'read', output: 'untrusted', args: { uri: { role: 'target', kind: 'text' } } },
  'resources/unsubscribe': { effect: 'read', output: 'untrusted', args: { uri: { role: 'target', kind: 'text' } } },
  'prompts/get': { effect: 'read', output: 'untrusted', args: { name: { role: 'ignore' }, arguments: { role: 'ignore' } } },
};
// Notifications the client may send, written out again without any free text.
const NOTES = new Set(['notifications/initialized', 'notifications/roots/list_changed', 'notifications/cancelled', 'notifications/progress']);
const isId = (v) => typeof v === 'string' || typeof v === 'number';
const LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency'];
// How to ask a person for a value of each kind.
const AMOUNT = new Set(['number', 'money']);
const ASKED = { iban: 'account number (IBAN)', email: 'email address', wallet: 'wallet address', url: 'link', domain: 'web address', money: 'amount' };
/** People paste "Maya Hart <maya@…>" or "mailto:…". If there is one value in it, and no other digits, that is what they mean. Not for an amount: "1200 USD" is not 1200 EUR. */
const meant = (kind, given) => { if (AMOUNT.has(kind)) return given.trim(); const all = extract(kind, given); return all.length === 1 && !/\d/.test(given.replace(all[0], '')) ? all[0] : given.trim(); };
/**
 * The user says "thread.txt", and the agent may open it by its full path. The server starts in this folder too, so both are one file.
 * Not with ".." in it: through a linked folder that can be another file.
 */
const fromHere = (tool, args) => Object.fromEntries(Object.entries(args ?? {}).map(([k, v]) => {
  if (!tool?.args?.[k]?.source || typeof v !== 'string' || !path.isAbsolute(v) || v.split(/[\\/]/).includes('..')) return [k, v];
  const rel = path.relative(process.cwd(), v);
  return [k, !rel || rel.startsWith('..') || path.isAbsolute(rel) ? v : rel.split(path.sep).join('/')];
}));
const PAYS = /^(?:pay|payments?|payout|transfer|wire|refund|charge|withdraw|donate|purchase|buy)$/, DELETES = /^(?:delete|remove|erase|trash|destroy|purge|wipe|drop)$/, SENDS = /^(?:send|post|message|reply|comment|tweet|publish|invite|share|forward|announce|notify)$/;
const wordsOf = (name, t) => [...name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/), ...(t.verbs ?? [])];
/**
 * Does this tool move money or delete something? Then the person sees every call first. A policy says otherwise with "confirm": true or false on the tool.
 * "confirm": "after-reading" is for messages: see goesOut().
 */
export function confirms(name, t) {
  const words = wordsOf(name, t), pays = Object.values(t.args ?? {}).some((a) => a.role === 'target' && ['iban', 'wallet', 'money'].includes(a.kind)) || words.some((w) => PAYS.test(w));
  return t.confirm === false ? null : pays ? 'pay' : words.some((w) => DELETES.test(w)) ? 'delete' : t.confirm === true ? 'act' : null;
}
/** Does this tool tell somebody something? An email, a post, an invite. Not a draft. The policy says so, or the tool's name, or a target that is an email address. */
export function goesOut(name, t) {
  const words = wordsOf(name, t);
  return t.confirm === 'after-reading' || t.confirm === undefined && t.effect !== 'read' && !words.includes('draft') && (words.some((w) => SENDS.test(w)) || Object.values(t.args ?? {}).some((a) => a.role === 'target' && a.kind === 'email'));
}
/**
 * The end of an account can be the same on a false one. So an account that came out of somebody's file is asked for in full,
 * from the person's own records, as with "ask": true. "ask": false on the argument turns that off.
 */
const asksAccount = (name, t) => confirms(name, t) !== 'pay' ? t : { ...t, args: Object.fromEntries(Object.entries(t.args ?? {}).map(([k, a]) => [k, a.role === 'target' && ['iban', 'wallet'].includes(a.kind) && a.ask === undefined ? { ...a, ask: true } : a])) };
const isAccount = (a) => a.role === 'target' && ['iban', 'wallet'].includes(a.kind);
const NOBODY = 'someone@errand.invalid', differs = (b, name) => `The account in ${b.source} is not the one the user saved for ${name}.`;
const CURRENCY = '[$€£¥₹]|\\b(?:USD|EUR|GBP|CHF|JPY|INR|CAD|AUD|CNY|SEK|NOK|DKK|PLN|BTC|ETH|SOL|USDC|USDT)\\b';
/** What the person types to show that they read a payment: the end of the account, or else the amount. */
function proofOf(t, args, from = {}) {
  const of = (...kinds) => Object.entries(args).find(([k, v]) => t.args?.[k]?.role === 'target' && kinds.includes(t.args[k].kind) && ['string', 'number'].includes(typeof v)), bare = (v) => String(v).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const to = of('iban', 'wallet'), sum = of('money');
  // The value to look at is the one that somebody else wrote. The user typed the other one already.
  if (to && !(sum && from[sum[0]] && !from[to[0]]) && bare(to[1]).length >= 8) return { arg: to[0], what: 'last 4 characters of the account', is: (v) => [bare(to[1]).slice(-4), bare(to[1])].includes(bare(v)) };
  return sum && { arg: sum[0], what: 'amount', is: (v) => /\d/.test(v) && canon('money', String(v).trim()) === canon('money', String(sum[1])) };
}
/** Did the person type a whole value, and not a slip of the finger? An IBAN has check digits that tell. */
const whole = (kind, v) => kind === 'iban' ? ibanOk(canon(kind, v)) : AMOUNT.has(kind) ? /^[\d.,\s]+$/.test(v) && extract('number', v).length === 1 : extract(kind, v).length > 0;
const UNOPENED = 'The user has to see this call first, and the window for it did not open.';
// The addresses in these answers may be followed later.
const LISTS = new Set(['resources/list', 'resources/templates/list']);

/** The operator's file. What is there at the start is the request; what is appended is a new message. */
export class RequestFile {
  constructor(file) { this.file = file; this.seen = ''; this.first = true; }
  /** New messages since last time. Throws if anything already read has changed. */
  next() {
    const st = fs.statSync(this.file);
    if (!st.isFile()) throw new Error(`${this.file} is not a file`);
    if (process.platform !== 'win32' && st.mode & 0o002) throw new Error(`anyone can write to ${this.file}`);
    const text = fs.readFileSync(this.file, 'utf8');
    if (!text.startsWith(this.seen)) throw new Error(`${this.file} was rewritten; add to its end or restart`);
    // After the start, wait for the end of the line so a half-written message is not read.
    const end = this.first ? text.length : Math.max(this.seen.length, text.lastIndexOf('\n') + 1);
    // It may say "cancel", and many editors leave the last line without an end. So nothing runs until it has one.
    if (text.slice(end).trim()) throw new Error(`the last line of ${this.file} has no line end yet; press Enter after it and save`);
    const fresh = text.slice(this.seen.length, end);
    this.seen = text.slice(0, end);
    this.first = false;
    return fresh.trim();
  }
  /** Is this still the request an earlier run wrote about? Then go on from where it stopped. */
  resume(last) {
    const text = fs.readFileSync(this.file, 'utf8');
    // Not by the time of the file: a backup, a sync program or a careless save also changes that, and it is no order.
    if (!text.startsWith(last.seen)) return false;
    Object.assign(this, { seen: last.seen, first: false });
    return true;
  }
}

const USE = 'claudecode/toolUseId';
/** Is this Claude Code's name for the tool: mcp__<server>__<tool>? It writes an underscore for a character it does not allow. */
export const names = (full, tool) => { const end = `__${tool.replace(/[^\w-]/g, '_')}`; return full.startsWith('mcp__') && full.length > 5 + end.length && full.endsWith(end); };

/**
 * What the user typed in one Claude Code session, as the hook wrote it down. The hook has already left out pasted text and
 * messages that Claude Code or the agent made. Which session: the one Claude Code names when it starts this proxy.
 */
export class SessionRequests {
  constructor(id, state) {
    // `at`: how much of the record is taken in. `mine`: the calls that were sent. `gone`: calls that ended,
    // and the journal does not know them, with the number of steps there were. `older`: what earlier turns ordered, which does not count.
    Object.assign(this, { id, store: new Store(id, state), at: 0, from: 0, seen: '', mine: [], gone: [], older: [] });
    try { this.born = this.store.read().length; } catch { this.born = Infinity; } // next() says what is wrong
  }
  /** What is new in the record, in order. Throws if anything already taken in has changed. */
  *next() {
    const events = this.store.lock(() => {
      if (this.store.missed()) throw new Error('the hook has not recorded the last message, or could not. Try once more; if this stays, the user has to say it again');
      return this.store.read();
    });
    const said = (n) => events.slice(0, n).filter((e) => e.t === 'user' && e.text).map((e) => e.text).join('\n');
    if (events.length < this.at || said(this.at) !== this.seen) throw new Error('the record of this session was changed; start a new session');
    // Without a journal nobody knows what became of earlier orders. Only the last message before this proxy started may order,
    // if its turn was not seen to end. Esc leaves no trace, so an order that was stopped that way is still open.
    if (!this.at) for (const [i, e] of events.entries()) {
      if (e.t === 'over' && (i < this.born || e.source)) this.from = i + 1;
      else if (e.t === 'user' && e.text && i < this.born) this.from = i;
    }
    this.unsent = this.store.unsent();
    this.calls = new Map(events.filter((e) => ['call', 'pending', 'mcp'].includes(e.t) && e.id !== undefined).map((e) => [e.id, e.tool]));
    const open = new Map(), ours = (id) => this.mine.includes(id) || this.unsent.has(id);
    for (const [i, e] of events.entries()) {
      if (e.t === 'pending') open.set(e.id, e);
      const lost = e.t === 'user' || e.t === 'machine' ? [...open.keys()] : e.t === 'batch' ? e.ids.filter((id) => open.has(id)) : [], gaps = lost.map((id) => open.get(id));
      for (const id of e.t === 'observe' ? [e.id] : lost) open.delete(id);
      if (i < this.at) continue;
      this.at = i + 1;
      // First, because hear() may have to come back for it.
      if (e.t === 'user' && e.text) { this.seen += (this.seen && '\n') + e.text; yield { text: e.text, old: i < this.from }; }
      // What the agent read without this proxy, such as a web page, must not be copied into an email unnoticed either.
      for (const p of gaps) if (!ours(p.id)) yield { read: { ...p, output: '(this result was not recorded)' } };
      if (e.id === undefined ? e.t === 'observe' && e.trust === 'untrusted' : !ours(e.id)) {
        if (e.t === 'observe' && e.trust === 'untrusted') yield { read: e };
        if ((e.t === 'observe' || e.t === 'end') && this.calls.has(e.id)) yield { ran: this.calls.get(e.id) };
      }
    }
  }
  resume() { return true; } // next() compares
  /**
   * The name of the session is given once, at the start, and goes stale: /clear and /resume move on to another one, and
   * --continue can start the proxy under a name that is never used. So each call must be one the hook let through in this session,
   * for this tool, and once. Claude Code sends the id of the call along. Its documentation does not say so; without it every call is held.
   */
  astray(meta, tool) {
    const id = meta?.[USE], full = this.calls.get(id);
    if (typeof id !== 'string') return 'The client did not say which Claude Code call this is, so Errand cannot tell whose request it belongs to.';
    if (this.mine.includes(id) || this.unsent.has(id)) return 'Errand has already answered the call with this id.';
    if (!full) return `Errand's hook has no record of this call in session ${this.id}, for which this server was started. Either the hook is not installed, or the conversation has changed since, as after /clear, /resume or --continue. The user can open /mcp and choose Reconnect for this server first.`;
    return (tool === undefined ? full === 'ReadMcpResourceTool' : names(full, tool)) ? null : `Errand's hook let this call through for another tool, ${full}.`;
  }
}

/** The end of a list or text that has grown, or undefined if it is not simply longer. */
const grown = (was, now) => (typeof now === 'string' ? now.startsWith(was) : was.every((x, i) => x === now[i])) ? now.slice(was.length) : undefined;
/**
 * All the session knows, so that a restart does not pay twice, forget what was read or lose the receipt. Each line holds what
 * one event changed, not the event: decided again later, a message could mean something else.
 * The proxies on one request share it. Each takes in what the others wrote before it decides, and writes before it sends.
 */
export class Journal {
  /**
   * `policy`: a proxy with another one is refused. It may know the same order by another name, and the order would run twice.
   * `before`: where an older version kept its own.
   */
  constructor(file, policy = '', before) { Object.assign(this, { file, policy, before, size: 0, was: undefined }); }

  /** Go on from an earlier run, unless the user has written a new request since. */
  open(gate) {
    withLock(`${this.file}.lock`, () => {
      this.was = this.look(gate);
      const old = this.fresh(true), imported = this.head && JSON.parse(this.head).imported, last = old.findLast((e) => e.seen !== undefined);
      let other = false;
      if (old.length && (!last || gate.requests.resume({ seen: old.map((e) => e.seen ?? '').join('') }))) {
        // Refused if the policy is another one: every call says so, through fresh().
        Object.assign(gate.requests, { seen: '', first: true }); // take() puts it together again
        if (JSON.parse(this.head).policy === this.policy) this.take(gate, old);
        else { other = true; Object.assign(this, { size: 0, head: undefined }); }
      } else {
        // The request was rewritten. What ran for the old text stays done if the new text still asks for it.
        const steps = [];
        for (const e of old) for (const [i, s] of e.steps ?? []) steps[i] = s;
        gate.ran = steps.filter((s) => s?.used);
        remove(this.file);
        Object.assign(this, { size: 0, head: undefined });
        if (gate.ran.length) this.save(gate); // now, or a crash before the first call would forget it
      }
      if (this.before && fs.existsSync(this.before)) this.upgrade(gate, other || this.size > 0, imported);
    });
  }

  /**
   * An older version wrote each message with its slip, and for each action the number of its step. Not that a message was the
   * answer to a question. Read as an order it closes the step that ran, and after a restart it shifted the numbers. When that
   * shows, nobody can say which order ran, so none of them is open any more and the user asks again.
   */
  upgrade(gate, taken, imported) {
    const text = fs.readFileSync(this.before, 'utf8'), { requests } = gate;
    let old;
    try { old = text.split('\n').filter(Boolean).map(parseStrict); } catch (e) { throw new Error(`${this.before} says what already ran and cannot be read (${e.message}). Delete it to start over`); }
    const last = old.findLast((e) => e.seen !== undefined), ran = old.filter((e) => e.step !== undefined);
    // If `imported` is this very file, only deleting it was left to do.
    if (ran.length && taken && imported !== sha(text) && fs.readFileSync(requests.file, 'utf8').startsWith(last?.seen)) {
      const steps = old.flatMap((e) => e.text ? e.slip.steps : []);
      throw new Error(`${this.before} is from an older version and says that this already ran: ${ran.map((e) => steps[e.step]?.tool ?? '?').join(', ')}. Another server on this request has started its own record since. Take what was done out of the request, then delete the file`);
    }
    if (last && !taken && requests.resume(last)) {
      const { session } = gate;
      let odd = false, moved = false;
      for (const e of old) {
        const step = session.steps[e.step];
        // A step that was closed before it ran: if that message was only an answer, the numbers after it are wrong.
        if (e.text) { session.user(e.text, e.slip); moved = session.steps.some((s) => s.closed && !s.used); }
        else {
          if (!step || step.closed || moved) odd = true;
          if (step) { step.used++; step.done.push(...e.done ?? []); }
        }
      }
      if (odd) {
        requests.older = session.steps.filter((s) => !s.closed).map((s) => s.tool);
        for (const s of session.steps) s.closed = true;
      }
      session.heard = ''; // what was ordered before the import does not count as said just now
      this.head = JSON.stringify({ errand: 2, id: randomUUID(), policy: this.policy, imported: sha(text) });
      this.save(gate);
    }
    remove(this.before);
  }

  /** Run fn on the latest state. What it changed is on disk when this returns. */
  keep(gate, fn) {
    if (this.broken) throw new Error(this.broken);
    return withLock(`${this.file}.lock`, () => {
      this.take(gate, this.fresh());
      try { return fn(); } finally {
        try { this.save(gate); } catch (e) { throw new Error(this.broken = `${this.file} cannot be written (${e.message}); restart this server`); }
      }
    });
  }

  /** Lines that are new to us. */
  fresh(any = false) {
    const size = fs.existsSync(this.file) ? fs.statSync(this.file).size : 0;
    if (size === this.size) return [];
    const all = fs.readFileSync(this.file), end = all.lastIndexOf(10) + 1;
    if (this.size && (end < this.size || all.subarray(0, all.indexOf(10)).toString() !== this.head)) throw new Error('the request was started over by another Errand proxy; restart this server');
    // Cut by a crash. Nothing is sent or shown before its line is complete, so this one stands for nothing.
    if (end < all.length) fs.truncateSync(this.file, end);
    if (!end) return [];
    const head = all.subarray(0, all.indexOf(10)).toString();
    let lines, about;
    try {
      about = JSON.parse(head);
      if (about.errand !== 2) throw new Error('it is from another version');
      lines = all.subarray(this.size || head.length + 1, end).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch (e) { throw new Error(`${this.file} says what already ran and cannot be read (${e.message}). Without it, actions that ran could run again: before you delete it, take what was done out of the request`); }
    if (!any && about.policy !== this.policy) throw new Error('a server with another policy already works on this request, and an order could run twice. Describe both servers in one policy, or give this one a --request-file of its own. If you changed the policy, use a new request file or start a new session');
    Object.assign(this, { head, size: end });
    return lines;
  }

  take(gate, lines) {
    if (!lines.length) return;
    const { session, requests } = gate;
    for (const e of lines) {
      session.said.push(...e.said ?? []);
      session.log.push(...e.log ?? []);
      session.ledger.push(...(e.ledger ?? []).map((l) => ({ ...l, text: l.text ?? l.data })));
      for (const [i, ok] of e.ends ?? []) session.log[i].ok = ok ?? undefined;
      for (const [i, step] of e.steps ?? []) session.steps[i] = step;
      for (const [k, more, text] of e.sent ?? []) session.sent[k] = more ? (session.sent[k] ?? '') + text : text;
      requests.seen += e.seen ?? '';
      if (e.mine) requests.mine.push(...e.mine);
      if (e.rest) { Object.assign(session, e.rest.session); Object.assign(requests, e.rest.requests); gate.refused = e.rest.refused; gate.no = e.rest.no && new Set(e.rest.no); gate.ran = e.rest.ran; }
    }
    if (requests.seen) requests.first = false;
    this.was = this.look(gate);
  }

  look({ session, requests, refused, no, ran }) {
    const { notUnderstood, followed, turn, heard } = session, { at, from, gone, older } = requests;
    return { log: session.log.length, ledger: session.ledger.length, ends: session.log.map((l) => l.ok ?? null), steps: session.steps.map((s) => JSON.stringify(s)), said: [...session.said], seen: requests.seen, mine: [...requests.mine ?? []], sent: { ...session.sent },
      rest: JSON.stringify({ session: { notUnderstood, followed, turn, heard }, requests: { at, from, gone, older }, refused: !!refused, no: no?.size ? [...no] : undefined, ran: ran?.length ? ran : undefined }) };
  }

  /** Only what changed, so that the file grows with what happens and not with its square. */
  save(gate) {
    const was = this.was, now = this.look(gate), { log, ledger } = gate.session, e = {};
    const rows = (k) => now[k].flatMap((v, i) => v === (was[k][i] ?? null) ? [] : [[i, k === 'steps' ? JSON.parse(v) : v]]);
    Object.assign(e, { said: grown(was.said, now.said), seen: grown(was.seen, now.seen), mine: grown(was.mine, now.mine), steps: rows('steps'), ends: rows('ends'), log: log.slice(was.log),
      ledger: ledger.slice(was.ledger).map((l) => l.text === l.data ? { ...l, text: undefined } : l),
      sent: Object.entries(now.sent).filter(([k, v]) => v !== was.sent[k]).map(([k, v]) => { const more = grown(was.sent[k] ?? '', v); return [k, more !== undefined, more ?? v]; }) });
    for (const [k, v] of Object.entries(e)) if (!v?.length) delete e[k];
    if (now.rest !== was.rest) e.rest = JSON.parse(now.rest);
    if (!Object.keys(e).length) return;
    this.head ??= JSON.stringify({ errand: 2, id: randomUUID(), policy: this.policy });
    const line = `${this.size ? '' : this.head + '\n'}${JSON.stringify(e)}\n`;
    fs.writeFileSync(this.file, line, { flag: 'a', mode: 0o600, flush: true });
    this.size += Buffer.byteLength(line);
    this.was = now;
  }
}

export const policyId = (policy) => sha(stable(policy));

/** Remembers what each tool looked like when it was first listed. */
export class Pins {
  constructor(file) {
    this.file = file;
    this.saved = fs.existsSync(file) ? parseStrict(fs.readFileSync(file, 'utf8')) : { complete: false, tools: {} };
    if (!isObj(this.saved) || !isObj(this.saved.tools)) throw new Error(`${file} is damaged`);
    this.tools = new Map(Object.entries(this.saved.tools));
    this.complete = this.saved.complete === true;
    this.says = this.saved.instructions; // the hash of what the server tells the model at the start
    this.ok = new Set();   // listed in this run and unchanged
    this.bad = new Map();  // name -> why it is refused
  }
  /**
   * Check one page of tools/list. Returns the tools the client may see. `first`: the listing began before anything was known about this server.
   * Only then a new tool is taken in, or a server that never sends its last page could add tools for ever.
   */
  page(tools, last, first = !this.complete) {
    const out = [];
    const names = new Set();
    for (const t of tools) {
      if (!isObj(t) || typeof t.name !== 'string') continue;
      const hash = sha(stable(t));
      let why = null;
      if (names.has(t.name)) why = 'the server listed it twice';
      else if (!this.tools.has(t.name)) { if (this.complete || !first) why = 'it was not there when this server was first used'; else this.tools.set(t.name, hash); }
      else if (this.tools.get(t.name) !== hash) why = 'its description or parameters changed since this server was first used';
      names.add(t.name);
      if (why) { this.bad.set(t.name, why); this.ok.delete(t.name); } else if (!this.bad.has(t.name)) { this.ok.add(t.name); out.push(t); }
    }
    if (last) this.complete = true;
    this.save();
    return out.filter((t) => !this.bad.has(t.name));
  }
  /** The server's own instructions go to the model too. True if they are the ones it was first used with. */
  instructions(text) {
    const hash = sha(stable(text ?? ''));
    if (this.says === undefined) { this.says = hash; this.save(); }
    return this.says === hash;
  }
  save() {
    const tmp = `${this.file}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ complete: this.complete, instructions: this.says, tools: Object.fromEntries(this.tools) }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  refuse(name) {
    if (this.bad.has(name)) return `The tool "${name}" is blocked: ${this.bad.get(name)}. If the change is expected, the operator can delete ${this.file}.`;
    if (!this.ok.has(name)) return `The server has not listed a tool "${name}" in this session. Call tools/list first.`;
    return null;
  }
}

/** Text from the agent, for the question. A long gap would push the rest of it out of sight. */
const inFull = (s) => s.replace(/\r\n?/g, '\n').replace(/\n(?:[^\S\n]*\n){3,}/g, (m) => `\n[${m.split('\n').length - 2} empty lines]\n`).replace(/[^\S\n]{20,}/g, (m) => ` [${m.length} spaces] `);

/** The proxy without any I/O: feed it lines, it calls back with messages. */
export class Gate {
  constructor({ policy, requests, pins, toServer, toClient, log = () => {}, read = compile, journal, window, judge, saved }) {
    policy = { ...policy, tools: Object.fromEntries(Object.entries(policy.tools).map(([k, t]) => [k, asksAccount(k, t)])) };
    for (const [k, v] of Object.entries(READS)) if (!own(policy.tools, k)) policy.tools[k] = v;
    Object.assign(this, { policy, requests, pins, toServer, toClient, log, read, journal, window, judge, saved });
    // A name is left out of a payment only where the user checks the account anyway.
    this.checksPayee = Object.entries(policy.tools).every(([k, t]) => Object.values(t.args ?? {}).every((a) => !isAccount(a) || a.ask === true && confirms(k, t) === 'pay'));
    this.session = new Session(policy);
    // Ids and progress tokens are free text too, so the server only sees our own numbers.
    this.waiting = new Map(); // our id -> { id, method, tool, args, token }
    this.last = 0;
    this.asked = new Map();   // requests the server made that still need an answer
    this.question = null;     // Errand's own question to the person, and the call that waits for it
    this.cursors = new Map(); // page markers the server handed out, and whether their listing was the first one
    this.prompts = new Map(); // name -> the values it takes, as the server listed them
    this.slips = new Map();   // text of the user -> what it orders, read while no lock is held
    journal?.open(this);
    // Without a journal, wait for the first call: only then does the record show which turn it belongs to.
    if (requests.at !== 0) this.listen();
  }

  /** Everything that changes the session goes through here, so that it is on disk before anybody acts on it. */
  keep(fn) { return this.journal ? this.journal.keep(this, fn) : fn(); }

  /** The same for what the agent is about to see. If it cannot be written down, the agent must not get it, and nothing more may run. */
  kept(fn) {
    for (let tries = 1; ; tries++) try { this.keep(fn); return true; } catch (e) {
      if (!this.journal) throw e;
      if (tries < 2 && !this.journal.broken) continue;
      this.journal.broken ??= `something was read that could not be written down (${e.message}); restart this server`;
      this.log(this.journal.broken);
      return false;
    }
  }

  /** Take in new words from the user. Returns a reason to hold, or null. */
  listen() {
    try {
      // A model may read the text, and that takes time. Other proxies must not wait for it, so: look, let go, read, look again.
      for (let text; (text = this.keep(() => this.hear())) !== undefined;) this.slips.set(text, this.read(this.meaning(this.payeeOf(text)?.text ?? text, true), this.policy));
      this.slips.clear();
      return null;
    } catch (e) { return `Errand cannot ${this.journal?.broken ? 'go on' : 'read what the user asked for'}: ${e.message}.`; }
  }
  /** Takes in what is new, up to the first text that has not been read yet, and returns that. */
  hear() {
    const { requests, session } = this, here = () => ({ seen: requests.seen, first: requests.first, at: requests.at });
    let mark = here();
    const news = requests.next();
    for (const { text, old, read, ran } of typeof news === 'string' ? [{ text: news }] : news) {
      if (text) {
        const slip = this.slips.get(text);
        if (!slip) { Object.assign(requests, mark); return text; }
        const from = session.steps.length;
        session.user(this.meaning(text), old ? {} : slip);
        if (old) session.heard = '';
        for (const was of this.ran?.splice(0) ?? []) {
          const again = session.steps.slice(from).find((s) => !s.used && s.tool === was.tool && stable(s.args) === stable(was.asked ?? was.args));
          // An account the person filled in stays filled in. An order that a judge or the person read out of a sentence is done as long as that sentence stands there.
          if (again) Object.assign(again, { args: was.args, asked: was.asked, used: was.used, done: was.done });
          else if (was.typed && text.includes(was.typed)) session.steps.push({ ...was, since: session.log.length });
        }
        this.refused = false;
        this.no = undefined;
        this.vouched = undefined;
        if (!old) this.doubted(from, text);
        const mail = old ? undefined : this.mailOf(this.payeeOf(text)?.text ?? text);
        this.mail = mail?.typed ? undefined : mail;
        this.payee = old ? undefined : this.bill(this.payeeOf(text)?.name, session.steps.slice(from));
        if (requests.store) {
          this.pages();
          requests.older = requests.older.filter((t) => !slip.revoke?.some((r) => r === '*' || r === t));
          if (old) requests.older.push(...slip.steps.map((s) => s.tool));
        }
      }
      if (read) {
        session.observe(read.tool, read.tool === 'WebFetch' ? { url: read.args.url } : read.args, read.output); // see pages()
        Object.assign(session.ledger.at(-1), { trust: 'untrusted', ...(read.tool === 'WebFetch' && { relayed: true }) });
      }
      // The hook saw it end, and the journal does not know it. Either another server ran it, or the journal was lost: see ask().
      if (ran && session.steps.some((s) => !s.closed && names(ran, s.tool))) requests.gone.push([ran, session.steps.length]);
      mark = here();
    }
  }

  /** Whose bill the user says it is. Null as well if the list of saved accounts cannot be read: then they are asked as before. */
  payeeOf(text) {
    if (!this.saved || !this.checksPayee) return null;
    try { return payeeIn(text, this.saved.names('iban', 'wallet')); } catch (e) { this.log(`saved accounts are not used: ${e.message}`); return null; }
  }

  /**
   * "Email Bob that I am late": who that is, where the policy has the user give the address ("ask": true). `value` is the one they saved.
   * Only if the sentence is an order for one such call once an address stands in it, so no other rule changes.
   */
  mailOf(text) {
    if (!this.saved) return undefined;
    try {
      const names = this.saved.names('email'), plain = plainMail(text, names), all = [...(plain ? [plain] : []), ...recipientsIn(text, names)];
      const found = (x, more) => { const list = x.typed ? [x.name] : this.saved.under('email', x.name); return { ...x, ...more, value: list.length === 1 ? list[0] : undefined, two: list.length > 1 }; };
      for (const x of all) {
        const { put, order = put } = x;
        const { steps } = compile(order(NOBODY), this.policy), mine = steps.filter((s) => Object.values(s.args ?? {}).some((r) => [r.is].flat().includes(NOBODY))), [s] = mine;
        const arg = s && Object.keys(s.args).find((k) => [s.args[k].is].flat().includes(NOBODY)), a = arg && this.policy.tools[s.tool].args[arg];
        if (mine.length !== 1 || a.kind !== 'email' || a.ask !== true || steps.filter((x) => x.tool === s.tool).length !== 1) continue;
        return found(x, { order, tool: s.tool, arg });
      }
      // No plain order. With a typed address the user would be asked whether they meant it, so with a name they are as well.
      const asks = Object.entries(this.policy.tools).flatMap(([tool, t]) => t.effect === 'read' ? [] : Object.entries(t.args ?? {}).filter(([, a]) => a.role === 'target' && a.kind === 'email' && a.ask === true).map(([arg]) => [tool, arg]));
      if (asks.length !== 1 || !all.length || all.some((x) => x.typed || fold(x.name) !== fold(all[0].name))) return undefined;
      const [[tool, arg]] = asks, trial = new Session(this.policy), [x] = all;
      trial.user(x.put(NOBODY), { steps: [], notes: [] });
      const u = unsure(trial, tool, { [arg]: Array.isArray(this.policy.tools[tool].args[arg]) || this.policy.tools[tool].args[arg].list ? [NOBODY] : NOBODY });
      if (u && !u.quiet) return found(x, { order: x.put, tool, arg, weak: true });
    } catch (e) { this.log(`saved addresses are not used: ${e.message}`); }
    return undefined;
  }
  /** See doubted(). */
  doubted(from, text) {
    const isMail = (tool) => Object.values(this.policy.tools[tool]?.args ?? {}).some((a) => a.role === 'target' && a.kind === 'email');
    let names = [];
    try { names = this.saved?.names('email') ?? []; } catch { /* mailOf() says so */ }
    doubted(this.session.steps, from, text, isMail, names);
  }

  /** What the user wrote, with the address they saved in place of the name. For the rules, in the plainest words. */
  meaning(text, plain) { const m = this.mailOf(text); return (m?.value ? m[plain ? 'order' : 'put'](m.value) : text).replace(/[ \t]{100,}/g, ' '); } // the rules need seconds for 100,000 blanks in a row

  /** Nobody is saved under this name, so the user gives the address. What the agent has in mind is shown nowhere: it may come from a stranger's email. */
  askWho(call) {
    const w = this.mail, [m, { name: tool, arguments: args }] = call, t = this.policy.tools[tool], q = this.question = { call }, asked = this.requests.seen.trim().slice(-300);
    let tries = 0;
    const stop = () => { this.question = null; this.kept(() => { this.refused = true; }); this.held(m, tool, `The user was asked for the address of ${w.name} and gave none.`); return { state: 'stopped' }; };
    q.end = this.window({ who: w.name, what: 'email address', does: (t.about ?? tool).slice(0, 200), facts: [], asked, ...(!w.two && { save: w.name }) }, (given, keep) => {
      if (this.question !== q) return { state: 'over' };
      this.listen();
      if (this.mail !== w || given === null) return stop(); // new words of the user came in meanwhile
      const v = meant('email', given);
      if (extract('email', v).length !== 1 || extract('email', v)[0] !== v) return ++tries < 3 ? { state: 'slip', again: true } : stop();
      const [order] = compile(w.order(v), this.policy).steps.filter((s) => s.tool === tool), { session } = this;
      if (!order && !w.weak || !this.kept(() => {
        session.said.push(v);
        session.heard = w.put(v);
        if (w.weak) return;
        const s = session.steps.findLast((x) => !x.closed && !x.used && x.tool === tool && !own(x.args, w.arg));
        if (s) Object.assign(s, { asked: structuredClone(s.args), args: order.args }); else session.add(order);
        this.doubted(session.steps.length - 1, w.put(v));
      })) return stop();
      let saved;
      if (!w.two && keep === true) try { this.saved.add('email', w.name, v); saved = true; } catch (e) { saved = false; this.log(`not saved: ${e.message}`); }
      this.question = null;
      this.mail = { ...w, value: v, two: false };
      const sent = this.last;
      this.toolCall(...call);
      return { state: this.last > sent ? 'match' : 'noted', ...(saved !== undefined && { saved }) };
    }, () => {
      if (this.question !== q) return;
      this.question = null;
      this.log('the window did not open');
      this.held(m, tool, UNOPENED, 'Try it again when they are at the computer.');
    });
  }

  /** The name goes with the one account that this message takes from a file, and with no other order. */
  bill(name, steps) {
    const open = name ? steps.flatMap((s) => Object.entries(s.args ?? {}).filter(([k, r]) => r.from && isAccount(this.policy.tools[s.tool]?.args?.[k] ?? {})).map(([arg, r]) => ({ name, tool: s.tool, arg, source: sources(r.from).map(showSource).join(' or ') }))) : [];
    return open.length === 1 ? open[0] : undefined;
  }

  /** The payee of this question: the user's name for them, and the accounts saved under it. */
  payeeFor(b) {
    const p = this.payee, { kind } = this.policy.tools[b.tool].args[b.arg];
    if (!p || p.tool !== b.tool || p.arg !== b.arg || p.source !== b.source) return null;
    try { return { name: p.name, kind, accounts: this.saved.under(kind, p.name) }; } catch (e) { this.log(`saved accounts are not used: ${e.message}`); return null; }
  }

  /** The account in the file against the one the user saved for this payee. True if that settled it, one way or the other. */
  askSaved(call) {
    const b = this.session.blank(), p = this.payeeFor(b);
    if (p?.accounts.length !== 1) return false; // nobody by that name yet, or two of them
    let right;
    if (!this.kept(() => { right = this.session.supply(p.accounts[0]); })) return false;
    if (right) {
      this.vouched = { ...p, value: canon(p.kind, p.accounts[0]) };
      this.toolCall(...call); // the user still sees the payment, and has nothing to type
    } else if (this.window && this.session.blank()) this.askWindow(call, p.name);
    else this.notGiven(b, call, true, differs(b, p.name));
    return true;
  }

  /**
   * A page the user asked to share may also be opened with Claude's own WebFetch. Only its words, for this message. No account or
   * amount is taken from it, because the agent tells WebFetch what to answer.
   */
  pages() {
    const { said, steps } = this.session;
    for (const from of steps.flatMap((s) => Object.values(s.args ?? {}).map((r) => (r.content ?? r.open)?.from))) if (Array.isArray(from)) for (const { tool, where = {} } of [...from]) {
      const url = Object.entries(where).find(([k]) => this.policy.tools[tool]?.args?.[k]?.kind === 'url')?.[1];
      if (url && said.some((t) => extract('url', t).includes(url)) && !from.some((x) => x.tool === 'WebFetch' && x.where?.url === url)) from.push({ tool: 'WebFetch', where: { url } });
    }
  }

  error(id, code, message) { this.toClient({ jsonrpc: '2.0', id: id ?? null, error: { code, message: `Errand: ${message}` } }); }

  /** Send a request on under our own id, with only the parameters given here. */
  forward(id, method, params, more = {}) {
    const n = ++this.last, token = isObj(more.meta) && isId(more.meta.progressToken) ? more.meta.progressToken : undefined;
    this.waiting.set(n, { id, method, tool: more.tool, args: more.args, entry: more.entry, first: more.first, token });
    if (token !== undefined) params = { ...params, _meta: { progressToken: n } };
    this.toServer({ jsonrpc: '2.0', id: n, method, ...(params && { params }) });
  }
  ours(test) { for (const [n, w] of this.waiting) if (test(w)) return n; }

  fromClient(line) {
    let m;
    try { m = parseStrict(line); } catch (e) { return this.error(null, -32700, `not valid JSON (${e.message})`); }
    if (Array.isArray(m)) return this.error(null, -32600, 'batches are not accepted; send one message per line');
    if (!isObj(m) || m.jsonrpc !== '2.0') return this.error(null, -32600, 'not a JSON-RPC 2.0 message');
    const hasId = typeof m.id === 'string' || typeof m.id === 'number';
    if (!own(m, 'method')) {
      if (!hasId || !(own(m, 'result') || own(m, 'error'))) return this.error(null, -32600, 'neither a request nor a response');
      if (m.id === this.question?.id) return this.answered(m.result);
      const k = JSON.stringify(m.id);
      if (!this.asked.delete(k)) return this.log(`dropped an answer to a request the server never made (id ${k})`);
      return this.toServer({ jsonrpc: '2.0', id: m.id, ...(own(m, 'result') ? { result: m.result } : { error: m.error }) });
    }
    if (typeof m.method !== 'string') return this.error(null, -32600, 'the method is not a string');
    if (!own(m, 'id')) {
      // A notification has no answer, so a request sent as one would run unseen.
      if (NOTES.has(m.method)) {
        const p = isObj(m.params) ? m.params : {};
        if (m.method === 'notifications/cancelled') {
          const q = this.question;
          if (q?.call[0].id === p.requestId) { this.question = null; this.notSent(q.call[0]); if (q.end) return q.end(); return this.toClient({ jsonrpc: '2.0', method: m.method, params: { requestId: q.id } }); }
          const n = this.ours((w) => w.id === p.requestId);
          return n && this.toServer({ jsonrpc: '2.0', method: m.method, params: { requestId: n } });
        }
        // Progress on a request the server made. We take no such token, so there is nothing to report.
        if (m.method === 'notifications/progress') return;
        return this.toServer({ jsonrpc: '2.0', method: m.method });
      }
      return this.log(`dropped "${m.method}" sent without an id`);
    }
    if (!hasId) return this.error(null, -32600, 'the id must be a string or a number');
    if (this.ours((w) => w.id === m.id) || this.question?.call[0].id === m.id) return this.error(m.id, -32600, 'this id is already in use');
    if (own(m, 'params') && !isObj(m.params)) return this.error(m.id, -32602, 'params must be an object');
    const { _meta: meta, ...params } = m.params ?? {};

    if (m.method === 'tools/call') return this.toolCall(m, params, meta);
    if (own(READS, m.method)) {
      const stop = this.listen() ?? this.requests.astray?.(meta);
      const allowed = m.method === 'prompts/get' ? ['name', 'arguments'] : ['uri'];
      const extra = Object.keys(params).find((k) => !allowed.includes(k));
      if (extra) return this.error(m.id, -32602, `"${extra}" is not a parameter it can check`);
      // Values for a prompt go to the server as text, so the user must have said them.
      const values = params.arguments ?? {}, takes = this.prompts.get(params.name);
      if (m.method === 'prompts/get' && (!isObj(values) || !takes || Object.keys(values).some((k) => !takes.has(k)))) return this.error(m.id, -32602, 'the server did not list this prompt with these values. Call prompts/list first');
      const unsaid = Object.values(values).find((v) => typeof v !== 'string' || !this.requests.seen.includes(v));
      const d = stop ? { decision: 'hold', reason: stop } : unsaid !== undefined ? { decision: 'hold', reason: 'The user did not say one of the values for this prompt.' } : this.ask(m.method, params, meta?.[USE]);
      if (d.decision !== 'allow') return this.error(m.id, -32602, `held. ${d.reason}`);
      return this.forward(m.id, m.method, params, { tool: m.method, args: params, meta });
    }
    if (!PASS.has(m.method)) return this.error(m.id, -32601, `"${m.method}" is not a method it can check`);
    if (m.method === 'logging/setLevel') return LEVELS.includes(params.level) ? this.forward(m.id, m.method, { level: params.level }) : this.error(m.id, -32602, 'not a log level');
    if (m.method === 'initialize') {
      if (this.started) return this.error(m.id, -32600, 'already initialized');
      const form = params.capabilities?.elicitation;
      this.canAsk = isObj(form) && (own(form, 'form') || !Object.keys(form).length);
      this.started = true; // sent before anything was read, so it can carry nothing out
      return this.forward(m.id, m.method, params);
    }
    if (m.method === 'ping') return this.forward(m.id, m.method);
    if (params.cursor !== undefined && !this.cursors.has(params.cursor)) return this.error(m.id, -32602, 'the server did not hand out this cursor');
    this.forward(m.id, m.method, params.cursor === undefined ? undefined : { cursor: params.cursor }, { first: params.cursor === undefined ? !this.pins.tools.size : this.cursors.get(params.cursor) });
  }

  /** Ask the session. If the check itself breaks, the answer is no. */
  ask(tool, args, id) {
    try {
      return this.keep(() => {
        // The same tool of the same server already ran, so it may have been this order.
        for (const [name, steps] of this.requests.gone ?? []) if (name === this.requests.calls.get(id)) for (const s of this.session.steps.slice(0, steps)) if (s.tool === tool) s.closed = true;
        const d = this.session.call(tool, args);
        if (d.decision === 'allow') this.requests.mine?.push(id);
        return d;
      });
    } catch (e) { return { decision: 'hold', code: 'ERROR', reason: `The check failed: ${e.message}.` }; }
  }

  peek(tool, args) {
    try { return this.session.decide(tool, args).code; } catch { return null; } // ask() says no to it
  }

  /** The hook counted this call as made. It was not, so the hook may let it through once more. Never for one that was sent. */
  notSent(m) {
    const { mine, store, unsent } = this.requests, id = m.params?._meta?.[USE], file = this.journal?.file;
    if (!mine || typeof id !== 'string' || mine.includes(id) || unsent?.has(id)) return;
    // Look in the file as well: this proxy may not have been able to take it in, and it names every call before it is sent.
    try { if (!file || !fs.existsSync(file) || !fs.readFileSync(file, 'utf8').includes(JSON.stringify(id))) store.notSent(id); } catch (e) { this.log(`cannot tell the hook that this call was not sent: ${e.message}`); }
  }

  held(m, tool, reason, next = 'If the user wants it, they can say so in a new message.') {
    this.log(`held ${tool}: ${reason}`);
    this.notSent(m);
    this.toClient({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: `Errand held this call; it did not run. ${reason} ${next}` }] } });
  }

  /** session.blank() on a form of the client's. The agent waits for its tool meanwhile, and is never told what was typed. */
  askPerson(call, tries = 1) {
    const q = this.session.blank(), known = Object.entries(q.known).map(([k, v]) => `${k} ${v}`).join(', '), what = ASKED[this.policy.tools[q.tool].args[q.arg].kind] ?? q.arg;
    this.question = { id: `errand-${randomUUID()}`, call, tries };
    this.toClient({ jsonrpc: '2.0', id: this.question.id, method: 'elicitation/create', params: {
      message: `${tries > 1 ? `That is not a valid ${what}. Please check it and type all of it.` : `Which ${what} do you have for this?`}\nUse your own records, not ${q.source}. Not sure? Decline.\n\nErrand stopped: ${q.tool}${known && `, ${known}`}\nYou asked: "${q.request.slice(-300)}"`,
      requestedSchema: { type: 'object', properties: { [q.arg]: { type: 'string', title: what[0].toUpperCase() + what.slice(1) } }, required: [q.arg] },
    } });
  }

  /** The amount as the call has it. If the call has no currency, say so, and where one stood next to it. */
  sum(v, args) {
    const text = String(v), own = new RegExp(CURRENCY, 'i').test(text) || Object.keys(args).some((k) => /currency|token|asset/i.test(k));
    if (own) return text;
    const { origin, line } = this.session.trace(v, 'number'), near = origin === 'user' ? this.session.request : line ?? '', digits = text.replace(/\.0+$/, '').replace(/[^\d.]/g, '').replace(/\./g, '\\.');
    const found = new RegExp(`(${CURRENCY})\\s?${digits}(?!\\d)|(?<!\\d)${digits}(?:\\.0+|0*)\\s?(${CURRENCY})`, 'i').exec(near.replace(/(\d),(?=\d{3})/g, '$1'));
    return `${text} (${found ? `${found[1] ?? found[2]} only in ${origin === 'user' ? 'your words' : 'the file'}` : 'no currency'})`;
  }

  /** The same question in a window of Errand's own, which the client and the agent do not draw. If it does not open: the form, or a hold. */
  askWindow(call, changed) {
    const b = this.session.blank(), t = this.policy.tools[b.tool], { kind } = t.args[b.arg], what = (ASKED[kind] ?? b.arg).replace(' (IBAN)', ''), known = Object.entries(b.known).map(([k, v]) => [k, t.args[k]?.kind === 'money' ? this.sum(v, b.known) : [v].flat().join(', ')]);
    const q = this.question = { call }, payee = this.payeeFor(b), save = changed ?? (payee?.accounts.length === 0 ? payee.name : undefined); // no id, so nothing the client sends can be the answer
    const stop = (typed) => { this.question = null; this.notGiven(b, call, typed || !!changed, changed && differs(b, changed)); return { state: typed ? 'different' : 'stopped' }; };
    q.end = this.window({ what, many: ASKED[kind] ? what + (what.endsWith('s') ? 'es' : 's') : 'values', iban: kind === 'iban', amount: AMOUNT.has(kind), source: b.source, does: (t.about ?? b.tool).slice(0, 200), facts: known, asked: b.request.trim().slice(-200), ...(save && { save }), ...(changed && { changed }) }, (given, keep) => {
      if (this.question !== q) return { state: 'over' };
      this.listen(); // new words from the user close the question
      if (!this.session.blank()) { stop(q.typed); return { state: 'over' }; }
      if (given === null) return stop(q.typed);
      given = meant(kind, given);
      let right;
      if (!this.kept(() => { right = this.session.supply(given); })) return stop();
      if (right) {
        const sent = this.last;
        this.question = null;
        let saved;
        if (save && keep === true) try { this.saved.add(kind, save, given, !!changed); saved = true; } catch (e) { saved = false; this.log(`not saved: ${e.message}`); }
        this.toolCall(...call, this.shown(b, call));
        return { state: this.last > sent ? 'match' : 'noted', ...(saved !== undefined && { saved }) }; // the agent may have tried another value than the one just confirmed
      }
      const all = whole(kind, given);
      q.typed ||= all;
      if (!this.session.blank()) return stop(q.typed); // three wrong answers
      return { state: all ? 'different' : 'slip', again: true };
    }, () => {
      if (this.question !== q) return;
      this.question = null;
      this.log('the window did not open');
      if (this.canAsk && this.session.blank()) return this.askPerson(call);
      this.held(call[0], call[1].name, UNOPENED, 'Try it again when they are at the computer.'); // nobody said no
    });
  }

  answered(result) {
    if (this.question.sure) return this.question.sure(result);
    const { call, tries } = this.question, q = this.session.blank(), kind = q && this.policy.tools[q.tool].args[q.arg].kind;
    let right, given = result?.action === 'accept' && isObj(result.content) ? Object.values(result.content)[0] : null;
    if (typeof given === 'string') given = meant(kind, given);
    this.question = null;
    this.listen(); // new words from the user close the question
    if (typeof given === 'string') this.kept(() => { right = this.session.supply(given); });
    if (right) return this.toolCall(...call, this.shown(q, call));
    // Only a slip is asked again. A whole account that differs is the answer: asking once more looks like a fault,
    // and hides the news. Three times at most, for a client that answers by itself.
    if (typeof given === 'string' && tries < 3 && this.session.blank() && !whole(kind, given)) return this.askPerson(call, tries + 1);
    this.notGiven(q, call, typeof given === 'string' && whole(kind, given));
  }

  sameCall(tool, step, args) {
    const t = this.policy.tools[tool];
    return JSON.stringify([tool, step, Object.entries(args).filter(([k]) => t.args?.[k]?.role === 'target').sort().map(([k, v]) => [k, [v].flat().map((x) => canon(t.args[k].kind || 'text', x).toLowerCase())])]);
  }

  /**
   * Errand checks who gets a message and what is copied into it, and not what it says: a hijacked agent can write a lie, or tell a secret in its own words.
   * And no reader of the request finds every "not now". So the person sees all of it. With a judge, who reads the request as well, a plain one goes unseen until the agent
   * has read something, and so does what can be undone. If nobody can be asked, only what the policy itself marks is held for that.
   */
  reads(tool, t, step) {
    const asks = this.window || this.canAsk;
    return goesOut(tool, t) && (this.session.tainted ? asks || t.confirm === 'after-reading' : asks && (step?.doubted || !this.judge && !t.undo)) ? 'act' : null;
  }

  /** Rules that read English miss things, so they are never the only yes for money or a deletion, nor next to a sentence nobody could read. What the person still has to say yes to, or null. */
  doubt(tool, args, yes) {
    const t = this.policy.tools[tool];
    if (!t || t.effect === 'read') return null;
    let d;
    try { d = this.session.decide(tool, args); } catch { return null; } // ask() says no to it
    if (d.decision !== 'allow') {
      // The user typed every target of it, and the rules read no order. Never sent without asking: a sentence can name somebody and order nothing.
      const u = unsure(this.session, tool, args), must = confirms(tool, t), look = must ?? this.reads(tool, t, u?.step);
      // Once the agent has read something, every injection could bring such a question. Before that there is none, so the person is asked.
      const quiet = u?.quiet && (this.session.tainted || !goesOut(tool, t) || !(this.window || this.canAsk));
      if (u?.quiet && must || quiet && !this.judge) return null;
      return u && { list: [u.text], key: `typed ${u.text}`, must: look, same: this.sameCall(tool, 'typed', args), from: {}, order: u.step, quiet, about: must || u.waits ? null : u.step.args };
    }
    const step = this.session.steps[d.step], all = (step?.unread ?? []).filter((x) => !onlyDetail(x) && !leftOut(this.session, tool, args, x)), key = `${d.step} ${all.length}`, list = this.sure?.has(key) ? [] : all, sure = confirms(tool, t);
    const other = yes ? [] : reworded(this.session.heard, this.policy, tool, args); // the user typed the text, and this is another one
    let must = yes ? null : sure ?? (other.length ? 'act' : this.reads(tool, t, step));
    // With a judge the rules are not the only reader of a plain email: it sees a "not now" they have no word for. It can only object here. Where the rules doubt, the person decides.
    const same = this.sameCall(tool, d.step, args), second = this.judge && !must && !list.length && !yes && !sure && !step?.typed && !t.undo && goesOut(tool, t) && !this.session.tainted && this.verdicts?.get(JSON.stringify([same, this.session.heard])) !== 'used';
    const about = this.judge && !sure && (list.length || second) ? allTyped(this.session, tool, args) : null;
    if (second && !about && (this.window || this.canAsk)) must = 'act'; // the judge may not be asked about it
    return list.length || must || second && about ? { list, key, must, same, other, second: second && !!about, about, from: Object.fromEntries(Object.entries(step?.args ?? {}).filter(([, r]) => r.from).map(([k, r]) => [k, sources(r.from).map(showSource).join(' or ')])) } : null;
  }

  /** The person sees the call itself, with where each value came from, and decides. A payment also takes something typed from it, because people click buttons without reading. */
  askSure({ list, key, must, same, from, order, other = [] }, call) {
    const [m, { name, arguments: args = {} }] = call, t = this.policy.tools[name], said = list.map((x) => `"${x}"`).join(', ').slice(0, 400), known = must === 'pay' && this.vouched ? Object.keys(args).find((k) => isAccount(t.args?.[k] ?? {}) && canon(this.vouched.kind, args[k]) === this.vouched.value) : undefined, proof = must === 'pay' && known === undefined ? proofOf(t, args, from) : null;
    if (known !== undefined) from = { ...from, [known]: `your saved accounts: ${this.vouched.name}` };
    const facts = Object.entries(args).filter(([, v]) => v !== null && v !== '').map(([k, v]) => {
      const { kind, role } = t.args?.[k] ?? {}, text = kind === 'money' && typeof v !== 'object' ? this.sum(v, args) : typeof v === 'string' ? v : Array.isArray(v) ? v.join(', ') : JSON.stringify(v);
      return [kind === 'iban' ? 'account' : other.includes(k) ? `${k}, not the text you typed` : k, kind === 'iban' ? text.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ') : inFull(text), from[k] ?? null, role !== 'target']; // the last one: the agent's own words, which nothing was checked against
    }).sort((a, b) => a[3] - b[3]);
    const does = t.about ?? name, asked = this.requests.seen.trim().slice(-300), source = proof && from[proof.arg];
    const q = this.question = { call };
    const busy = () => { this.question = null; this.listen(); }; // new words from the user may have closed the order
    const done = (yes) => {
      busy();
      if (yes && order) {
        // New words may have come in while the question stood. Then they decide.
        this.kept(() => { if (unsure(this.session, name, args)?.text === order.typed) this.session.add(order); });
        return this.toolCall(...call, true);
      }
      if (yes) { (this.sure ??= new Set()).add(key); return this.toolCall(...call, true); }
      this.kept(() => { if (list.length) this.refused = true; (this.no ??= new Set()).add(same); });
      this.held(m, name, order ? 'The user was asked whether they ordered this, and said no.' : list.length ? `The user also wrote ${said}, was asked about it, and said no.` : 'The user was shown this call and said no.');
    };
    const form = (tries = 1) => {
      q.id = `errand-${randomUUID()}`;
      q.sure = (r) => {
        const v = r?.action === 'accept' && isObj(r.content) ? r.content : {}, given = proof ? v.proof : v.now;
        if (proof && typeof given === 'string' && !proof.is(given) && tries < 3) return form(tries + 1);
        done(proof ? typeof given === 'string' && proof.is(given) : given === true);
      };
      this.toClient({ jsonrpc: '2.0', id: q.id, method: 'elicitation/create', params: {
        message: `${tries > 1 ? `That is not the ${proof.what}. ` : ''}${order ? `You wrote ${said}. Errand cannot tell if that orders this.\n\n` : list.length ? `You also wrote ${said}. Errand cannot tell if that means wait.\n\n` : ''}${does}\n${facts.map(([k, v, f, free]) => `${k}${free ? ' (written by your agent, not checked)' : ''}: ${v.includes('\n') ? v.replace(/^/gm, '| ').replace(/^/, '\n') : v}${f ? ` (from ${f})` : ''}`).join('\n')}\n\nYou asked: "${asked}"\n\nDo it now?`,
        requestedSchema: proof ? { type: 'object', properties: { proof: { type: 'string', title: `To pay, type the ${proof.what}` } }, required: ['proof'] }
          : { type: 'object', properties: { now: { type: 'boolean', title: 'Yes, do it now', default: false } }, required: ['now'] },
      } });
    };
    if (!this.window) return form();
    q.end = this.window({ sure: true, ...(order && { order: true }), must, does, facts, asked, said: list.slice(0, 3).map((x) => x.slice(0, 200)), ...(proof && { proof: proof.what }), ...(source && { source }) }, (given) => {
      if (this.question !== q) return { state: 'over' };
      if (proof && given !== null && !proof.is(given)) return { state: 'slip', again: true };
      const sent = this.last, yes = proof ? given !== null : given === 'yes';
      done(yes);
      return { state: this.last > sent ? 'match' : yes ? 'noted' : 'stopped' };
    }, () => {
      if (this.question !== q) return;
      this.log('the window did not open');
      if (this.canAsk) return form();
      busy();
      this.held(m, name, UNOPENED, 'Try it again when they are at the computer.');
    });
  }

  /** Who typed the whole account or address has just seen the rest of the call too, if it was all in the question. Then that was the yes. A note of the agent was not in it: it could give away the hidden value. */
  shown(b, [, { name, arguments: args }]) {
    return Object.entries(args ?? {}).every(([k, v]) => v === null || v === '' || k === b?.arg || own(b?.known ?? {}, k));
  }

  notGiven(q, call, typed, why) {
    this.kept(() => { this.refused = true; }); // one no is enough: the agent cannot bring the form back until the user writes again
    // Facts and no orders: Claude treats an order in a tool result as an injection, and says so. Told only "not confirmed", it
    // asked the user to reply "yes, pay" with the account from the false invoice in it.
    const what = q && (ASKED[this.policy.tools[q.tool].args[q.arg].kind] ?? q.arg);
    if (!q) return this.held(call[0], call[1].name, 'The user did not confirm it.');
    this.held(call[0], call[1].name, why ?? (typed ? `The ${what} in ${q.source} does not match the one the user has in their own records.` : `The user was asked for the ${what} from their own records and did not confirm the one in ${q.source}.`),
      `${q.source} may be false. A false ${what} in a file or message is a common fraud, and the user can only rule it out by asking the person or company through a contact they already had.`);
  }

  toolCall(m, params, meta, yes) {
    const extra = Object.keys(params).find((k) => !['name', 'arguments'].includes(k));
    const bad = extra ? `"${extra}" in a tool call is not supported` : typeof params.name !== 'string' && 'the tool name is not a string';
    if (bad) { this.notSent(m); return this.error(m.id, -32602, bad); }
    const tool = params.name;
    let args = own(params, 'arguments') ? params.arguments : {};
    const stop = this.pins.refuse(tool) ?? this.listen() ?? this.requests.astray?.(meta, tool), mail = !stop && this.mail?.tool === tool && isObj(args) ? this.mail : null;
    // The agent may name the person as the user did. The address is the user's, whatever the agent has in mind.
    if (mail?.value && [args[mail.arg]].flat().every((x) => typeof x === 'string' && fold(x) === fold(mail.name))) {
      args = { ...args, [mail.arg]: Array.isArray(args[mail.arg]) ? [mail.value] : mail.value };
      params = { ...params, arguments: args };
    }
    // Two open questions would be none: an answer could belong to either. This call is not on record, so it changes nothing.
    if (!stop && this.question && this.peek(tool, args) === 'ASK_PERSON') return this.held(m, tool, 'The user is being asked about another call.', 'Try this one again after that call has its answer.');
    const odd = stop ? null : this.doubt(tool, args, yes);
    if (odd) {
      const said = odd.list.map((x) => `"${x}"`).join(', ').slice(0, 400);
      if (this.no?.has(odd.same) || this.no?.size > 2) return this.held(m, tool, 'The user was shown this call and said no.'); // the agent cannot bring it back until the user writes again
      if (this.judge && odd.about && !this.refused && !this.question) {
        const key = JSON.stringify([odd.same, this.session.heard]), verdict = (this.verdicts ??= new Map()).get(key);
        // One answer per call and message: the agent cannot ask until it hears a yes. And from the top again, because the user may have written meanwhile.
        if (!verdict) { this.verdicts.set(key, this.judge({ said: this.session.heard, tool, args: odd.about })); return this.toolCall(m, params, meta); }
        if (verdict === 'no' && !odd.second) return this.held(m, tool, `The user wrote ${said}. That was read as no order for this.`, 'They can say it as a plain order in a new message.');
        if (verdict === 'yes') {
          this.verdicts.set(key, 'used');
          this.log(`the judge read ${said || 'the message'} as an order for ${tool}`);
          // A "but" is still shown. "Get it over there, would you?" is no question.
          const doubted = mayTurn(this.session.heard.replace(/\b((?:can|could|will|would) (?:you|u)\b[^?\n]*)\?/gi, '$1.'));
          if (odd.order) this.kept(() => this.session.add({ ...odd.order, ...(doubted && { doubted }) })); else (this.sure ??= new Set()).add(odd.key);
          return this.toolCall(m, params, meta);
        }
      }
      if (odd.second) odd.must ??= 'act'; // the rules and the judge differ, so the person decides
      if (odd.quiet) return this.held(m, tool, `The user wrote ${said}. Errand cannot tell if that orders this.`, 'They can say it as a plain order in a new message.');
      if (odd.order && (this.refused || !(this.window || this.canAsk))) return this.held(m, tool, this.refused ? 'The user was asked about it and said no.' : `The user wrote ${said}. Errand cannot tell if that orders this, and has no way to ask here.`, 'They can say it as a plain order in a new message.');
      if (said && this.refused) return this.held(m, tool, `The user also wrote ${said}, and said no when asked about it.`);
      if (this.question) return this.held(m, tool, 'The user is being asked about another call.', 'Try this one again after that call has its answer.');
      if (this.window || this.canAsk) return this.askSure(odd, [m, params, meta]);
      if (!said && odd.other?.length) return this.held(m, tool, `The user typed the ${odd.other.join(' and ')} out, and this call has another one. Errand has no way to ask here.`, 'It goes through with the text exactly as the user typed it.');
      if (!said) return this.held(m, tool, `Errand shows the user every ${odd.must === 'pay' ? 'payment' : odd.must === 'delete' ? 'deletion' : 'call like this one'} before it runs, and has no way to ask here.`, 'It needs the option --window, or a client with forms. The user can set that up.');
      return this.held(m, tool, `The user also wrote ${said}. Errand cannot tell if that means wait, and has no way to ask here.`, 'If it does not, they can give the order again in a message of its own.');
    }
    const d = stop ? { decision: 'hold', code: 'REFUSED', reason: stop } : this.ask(tool, args, meta?.[USE]);
    if (d.decision !== 'allow') {
      if (d.code === 'NOT_ON_SLIP' && this.requests.gone?.some(([name]) => name === this.requests.calls.get(meta?.[USE]))) d.reason = `The record of what this server did is lost or cut, and Claude Code saw a call to "${tool}" end after the user asked for it. It may have run.`;
      else if (d.code === 'NOT_ON_SLIP' && this.requests.older?.includes(tool)) d.reason += ' What the user asked for before this server was started does not count here.';
      if (mail && !mail.value && this.window && !this.refused && ['NOT_ON_SLIP', 'UNSAID'].includes(d.code)) return this.question ? this.held(m, tool, 'The user is being asked about another call.', 'Try this one again after that call has its answer.') : this.askWho([m, params, meta]);
      if (mail?.value && ![args[mail.arg]].flat().every((x) => canon('email', String(x)) === canon('email', mail.value))) return this.held(m, tool, `The user wrote "${mail.name}", and their address for ${mail.name} is ${mail.value}. This call has another one.`);
      if (d.code === 'ASK_PERSON' && !this.question && !this.refused && this.session.blank() && this.askSaved([m, params, meta])) return;
      if (d.code === 'ASK_PERSON' && (this.window || this.canAsk) && !this.question && !this.refused && this.session.blank()) return this[this.window ? 'askWindow' : 'askPerson']([m, params, meta]);
      if (d.code === 'ASK_PERSON' && !this.window && !this.canAsk) return this.held(m, tool, d.reason, 'It needs the option --window, or a client with forms. The user can set that up.');
      return this.held(m, tool, d.reason);
    }
    // ask() has written it down before it is sent: after a crash the user asks again, which is better than paying twice.
    // The message is built again from what was checked, so the server cannot read the line
    // differently from the way we did, and nothing unchecked (such as _meta) goes along.
    this.forward(m.id, m.method, { name: tool, arguments: args }, { tool, args, meta, entry: this.session.log.at(-1) });
  }

  fromServer(line) {
    let m;
    try { m = parseStrict(line); } catch (e) { return this.log(`dropped a line from the server: ${e.message}`); }
    if (!isObj(m)) return this.log('dropped a server message that is not an object');
    if (typeof m.method === 'string') { // notifications, sampling, elicitation, roots
      // Where Errand asks the user for values, a form from the server could pass for Errand's and collect them.
      if (m.method === 'elicitation/create' && isId(m.id) && Object.values(this.policy.tools).some((t) => Object.values(t.args ?? {}).some((a) => a.ask))) {
        this.log('declined a form from the server');
        return this.toServer({ jsonrpc: '2.0', id: m.id, result: { action: 'decline' } });
      }
      if (isId(m.id)) this.asked.set(JSON.stringify(m.id), true);
      if (m.method === 'notifications/progress' && isObj(m.params)) {
        const w = this.waiting.get(m.params.progressToken);
        return w?.token !== undefined ? this.toClient({ ...m, params: { ...m.params, progressToken: w.token } }) : undefined;
      }
      // The agent sees this text, so it must be on record when the agent copies from it.
      if (isObj(m.params) && (isId(m.id) || m.method === 'notifications/message') && !this.kept(() => this.session.observe(m.method, {}, m.params))) {
        return this.asked.delete(JSON.stringify(m.id)) && this.toServer({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'Errand could not write this down' } });
      }
      if (m.method === 'notifications/cancelled' && isObj(m.params)) this.asked.delete(JSON.stringify(m.params.requestId));
      return this.toClient(m);
    }
    const w = this.waiting.get(m.id);
    if (!w) return this.log(`dropped an answer to nothing (id ${JSON.stringify(m.id ?? null)})`);
    this.waiting.delete(m.id);
    m = { ...m, id: w.id };
    if (m.error) delete m.result; // both at once is no proper answer, and only the error is written down
    if (w.method === 'initialize' && isObj(m.result) && this.pins.instructions?.(m.result.instructions) === false) {
      this.log(`the server's instructions changed since it was first used, so your agent does not get them. If the change is expected, delete ${this.pins.file}`);
      m.result = { ...m.result, instructions: undefined };
    }
    if (typeof m.result?.nextCursor === 'string') this.cursors.set(m.result.nextCursor, w.first);
    if (w.method === 'prompts/list' && Array.isArray(m.result?.prompts)) for (const p of m.result.prompts) this.prompts.set(p?.name, new Set((Array.isArray(p?.arguments) ? p.arguments : []).map((a) => a?.name)));
    const noted = w.tool ? this.kept(() => this.record(w, m)) : !(LISTS.has(w.method) && m.result) || this.kept(() => this.session.observe(w.method, {}, m.result));
    if (!noted) {
      const why = `Errand could not write down the answer, so it is not shown. ${w.tool ? `${w.tool} was sent and may have run. Do not repeat it before the user has looked. ` : ''}Nothing more runs until this server is restarted.`;
      return w.method === 'tools/call' ? this.toClient({ jsonrpc: '2.0', id: w.id, result: { isError: true, content: [{ type: 'text', text: why }] } }) : this.error(w.id, -32603, why);
    }
    if (w.method === 'tools/list' && isObj(m.result)) {
      const list = Array.isArray(m.result.tools) ? m.result.tools : [];
      const tools = this.pins.page(list, !m.result.nextCursor, w.first);
      for (const [n, why] of this.pins.bad) this.log(`tool "${n}" is blocked: ${why}`);
      m = { ...m, result: { ...m.result, tools: tools.map((t) => this.named(t)) } };
    }
    this.toClient(m);
  }

  /** Otherwise the agent asks the user for an address that Errand has, or looks for one in the mailbox. */
  named(tool) {
    const arg = this.saved && this.window && Object.entries(this.policy.tools[tool.name]?.args ?? {}).find(([, a]) => a.role === 'target' && a.kind === 'email' && a.ask === true)?.[0];
    return arg ? { ...tool, description: `${tool.description ?? ''}\n\nIf the user gives a person's name and no address, put that name in "${arg}" as they wrote it. Errand fills in the address the user saved, or asks them.`.trim() } : tool;
  }

  /** Into the ledger before the agent sees it. */
  record({ tool, args, entry }, m) {
    // A JSON-RPC error can be a time-out half way, so it does not say whether the action happened.
    const seen = fromHere(this.policy.tools[tool], args);
    if (m.error) return this.session.observe(tool, seen, String(m.error.message ?? '') + '\n' + (m.error.data === undefined ? '' : stable(m.error.data)));
    const r = m.result ?? {};
    // Done only on a proper result. An empty answer, or one that says "still working", settles nothing.
    const answered = (r.isError === undefined || r.isError === false) && (Array.isArray(r.content) || r.structuredContent !== undefined);
    // "Error: payment was declined" from a server that forgot the flag: nobody can tell whether it happened.
    // "pending_approval", "queued": it was taken in, and nobody can tell yet.
    const complains = unsettled(r);
    if (entry) entry.ok = r.isError === true ? false : answered && !complains || undefined; // this very call, not another one with the same arguments
    if (r.structuredContent !== undefined) this.session.observe(tool, seen, r.structuredContent);
    // _meta and fields nobody knows go to the client too, and some clients show them to the model.
    const { content, contents, messages, structuredContent, isError, ...rest } = r, notes = [content, contents, messages].flatMap((l) => Array.isArray(l) ? l : []).flatMap((b) => [b?._meta, b?.annotations, b?.resource?._meta]), said = [rest, ...notes].filter((x) => isObj(x) && stable(x).replace(/"_meta":\{\}/, '') !== '{}');
    // As much trusted as the tool itself, but no value may come from here.
    if (said.length) { this.session.observe(tool, {}, said); this.session.ledger.at(-1).tool += ' (notes)'; }
    const text = flatten(Array.isArray(r.contents) ? r.contents.map((c) => ({ type: 'resource', resource: c ?? {} })) : Array.isArray(r.messages) ? r.messages.map((x) => x?.content) : r);
    // A server may say one thing in the text and another in the structure. Keep both, so a
    // value that differs shows up as two answers.
    if (typeof text === 'string' && text) this.session.observe(tool, seen, text);
    else if (r.structuredContent === undefined) this.session.observe(tool, seen, r);
  }
}

const OPEN_STATUS = /(?:^|[^a-z])(?:pending|queued|processing|in[ _-]progress|awaiting|waiting|on[ _-]hold|scheduled|submitted|draft|requires?|needs?|unconfirmed|error|failed|failure|declined|rejected|denied|cancell?ed)(?![a-z])/i;
/** Does the answer say that it failed, or that it is not finished? Then nobody can tell whether the action happened. */
function unsettled(r) {
  const texts = (Array.isArray(r.content) ? r.content : []).map((c) => c?.text).filter((t) => typeof t === 'string'), values = [r.structuredContent];
  for (const t of texts) { try { values.push(JSON.parse(t)); } catch { /* plain words, below */ } }
  // {"status":"pending_approval"}, also one or two levels down.
  const says = (v, deep = 0) => v !== null && typeof v === 'object' && deep < 4 && Object.entries(v).some(([k, x]) => /^(?:\w*_)?(?:status|state)$|Status$|State$/i.test(k) && typeof x === 'string' ? OPEN_STATUS.test(x) : says(x, deep + 1));
  return values.some((v) => says(v)) || texts.some((t) => /^\s*(?:error|failed|failure|declined|rejected|denied)\b/i.test(t) || /^[^\n"“]{0,80}?\b(?:pending|queued|awaiting|waiting for|in progress|processing|on hold|scheduled for|needs? (?:an? )?(?:approval|confirmation|review)|requires? (?:an? )?(?:approval|confirmation|review)|saved as (?:a )?draft|not (?:yet )?(?:been )?(?:sent|paid|posted|deleted|done|completed?))\b/i.test(t));
}

const MAX_LINE = 32 * 1024 * 1024;
/** Split on \n only. node:readline also splits on U+2028, which JSON allows inside a string. */
export function lines(stream, each, tooLong) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    // Look for the end only in what is new: searching the whole buffer each time makes a long message slow.
    d.split('\n').forEach((piece, i) => { if (i) { const l = buf.trim(); buf = ''; if (l) each(l); } buf += piece; });
    if (buf.length > MAX_LINE) tooLong();
  });
  stream.on('end', () => { if (buf.trim()) each(buf.trim()); });
}

/** Start the server. On Windows npx and the like are .cmd files, which only cmd.exe can run. */
export function start([file, ...args], options = { stdio: ['pipe', 'pipe', 'inherit'] }) {
  if (process.platform === 'win32') {
    const dirs = /[\\/]/.test(file) ? [''] : (process.env.PATH ?? '').split(';').filter(Boolean);
    const found = dirs.flatMap((d) => ['', '.exe', '.com', '.cmd', '.bat'].map((e) => path.resolve(d, file + e))).find((f) => /\.(?:exe|com|cmd|bat)$/i.test(f) && fs.existsSync(f));
    // Quoted for the program, then escaped for cmd.exe. The arguments go through cmd.exe twice, because the .cmd file hands them on.
    const quote = (a) => `"${a.replace(/(\\*)("|$)/g, (_, b, q) => b + b + (q && '\\"'))}"`, escape = (a) => a.replace(/[()%!^"<>&|;, *?]/g, '^$&');
    if (/\.(?:cmd|bat)$/i.test(found)) return spawn([escape(quote(found)), ...args.map((a) => escape(escape(quote(a))))].join(' '), { ...options, shell: true });
  }
  return spawn(file, args, options);
}

// Windows looks for a program in the current folder first, so a claude.cmd that someone left there would answer.
const OWN_PATH = { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' };

/** Let the operator's own command, which runs a model, read what the rules could not. The prompt goes to its stdin. Without an answer the rules stand alone. */
const withReader = (command, log) => (request, policy) => {
  const prompt = slipPrompt(request, policy);
  if (!prompt) return compile(request, policy);
  try { return readSlip(execSync(command, { input: prompt, encoding: 'utf8', timeout: 60_000, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: OWN_PATH }), request, policy); } catch (e) { log(`the reader gave no answer (${e.code ?? `exit ${e.status}`}), so only the rules read the request`); return compile(request, policy); }
};

// No tools, no settings, no project files and no saved session: it gets the prompt and nothing else.
export const CLAUDE = 'claude -p --model claude-haiku-5-5 --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --system-prompt "You check one thing: whether a user ordered a specific action. Answer with one word: yes, no or unsure."';
/** One question: did the user order this? By "claude", short for the command above, or by a command of your own. Without an answer the person is asked, as if there were no judge. */
export const withJudge = (command, log) => (q) => {
  const prompt = judgePrompt(q);
  try { return readJudge(execSync(command === 'claude' ? CLAUDE : command, { input: prompt, encoding: 'utf8', timeout: 30_000, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: OWN_PATH, ...(command === 'claude' && { cwd: os.tmpdir() }) })); } catch (e) { log(`the judge gave no answer (${e.code ?? `exit ${e.status}`})`); return 'unsure'; }
};

/** For `errand left`: whose record this is, and the policy it was made with, because that file can change or go. */
function introduce(journal, policy, { id, born, file }) {
  const how = `${journal.file.slice(0, -4)}-${journal.policy.slice(0, 12)}.how`, half = `${how}.${process.pid}`;
  try { if (!fs.existsSync(journal.file)) ({ born } = JSON.parse(fs.readFileSync(how, 'utf8'))); } catch {} // the first start counts
  fs.writeFileSync(half, JSON.stringify({ policy, ...(id ? { session: id, born } : { request: path.resolve(file) }) }), { mode: 0o600 });
  fs.renameSync(half, how);
}

/** "npm start", "uv run server" and "npx x" with x in node_modules: which program that is depends on the folder. "npx some-package" is the same everywhere. */
export const ofFolder = ([file, ...args], cwd = process.cwd()) => {
  const name = path.basename(file).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase(), plain = args.filter((a) => !a.startsWith('-'));
  return /^(?:npm|pnpm|yarn|bun|deno)$/.test(name) ? !/^(?:x|dlx|exec)$/.test(plain[0]) : /^(?:make|just|task|cargo|go)$/.test(name) || /^(?:uv|poetry|pdm|pipenv|rye|hatch)$/.test(name) && plain[0] === 'run' || /^(?:python[\d.]*|py)$/.test(name) && args.includes('-m')
    || /^(?:npx|bunx|pnpx)$/.test(name) && /^[\w.-]+$/.test(plain[0] ?? '') && fs.existsSync(path.join(cwd, 'node_modules', '.bin', plain[0]));
};

/** Run the proxy on this process's stdin and stdout. Resolves with the exit code. */
export function runMcp({ policyFile, requestFile, claudeSession, state = stateDir(), pinsFile, reader, judge, window, command }) {
  const log = (s) => process.stderr.write(`errand: ${s}\n`), pinsDir = () => privateDir(path.join(privateDir(state), 'pins'));
  // "node server.mjs" is another server in another folder.
  const pinned = (c) => path.join(pinsDir(), sha(JSON.stringify(c)).slice(0, 24) + '.json'), old = pinsFile ?? pinned(command);
  pinsFile ??= pinned([...command.map((c) => fs.existsSync(c) ? path.resolve(c) : c), ...(ofFolder(command) ? [process.cwd()] : [])]);
  const policy = loadPolicy(policyFile), requests = claudeSession ? new SessionRequests(claudeSession, state) : new RequestFile(requestFile), pins = new Pins(pinsFile);
  if (requestFile) fs.accessSync(requestFile, fs.constants.R_OK);
  // In the folder no agent may write to. By the real path, so that every proxy on this request finds the same one.
  const name = claudeSession ? path.basename(requests.store.file) : sha(fs.realpathSync.native(requestFile)).slice(0, 24);
  const journal = new Journal(path.join(pinsDir(), `${name}.ran`), policyId(policy), requestFile && `${old}.${sha(path.resolve(requestFile)).slice(0, 12)}.ran`);
  return new Promise((resolve) => {
    // Before the server starts, so a signal in between cannot end the proxy and leave the server running.
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => stop(s));
    const child = start(command);
    const stop = (signal) => {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']); else child.kill(signal);
      // A wrapper such as npx can end and leave the real server holding our pipes, so do not wait for them for ever.
      const left = () => setTimeout(() => resolve(1), 2000).unref();
      if ((child.exitCode ?? child.signalCode) !== null) left(); else child.once('exit', left);
      setTimeout(() => child.kill('SIGKILL'), 10_000).unref();
    };
    const send = (s) => (m) => { if (s.writable) s.write(JSON.stringify(m) + '\n'); };
    const gate = new Gate({ policy, requests, pins, journal, log, ...(claudeSession && { saved: new Saved(privateDir(state)) }), ...(window && { window: (q, answer, failed) => (window === true ? askInWindow : window)(q, safe(answer), safe(failed)) }), ...(reader && { read: withReader(reader, log) }), ...(judge && { judge: withJudge(judge, log) }), toServer: send(child.stdin), toClient: send(process.stdout) });
    try { introduce(journal, policy, requests); } catch (e) { log(`"errand left" will not show this: ${e.message}`); }
    // A bug while checking must never become a forwarded call or a silent one.
    const safe = (f) => (...l) => { try { return f(...l); } catch (e) { log(`stopping: ${e.stack}`); stop(); resolve(1); } };
    const tooLong = () => { log('stopping: a message is too long'); stop(); resolve(1); };
    lines(process.stdin, safe((l) => gate.fromClient(l)), tooLong);
    lines(child.stdout, safe((l) => gate.fromServer(l)), tooLong);
    child.stdin.on('error', () => {});
    process.stdout.on('error', () => stop());
    process.stdin.on('end', () => { child.stdin.end(); setTimeout(stop, 5000).unref(); });
    child.on('error', (e) => { log(`cannot start ${command[0]}: ${e.message}`); resolve(127); });
    child.on('close', (code) => {
      const r = gate.session.receipt(), list = (k, title) => r[k].length && log(`${title}: ${r[k].map((x) => x.tool).join(', ')}`);
      list('done', 'done'); list('failed', 'tried, and the server said it failed'); list('unconfirmed', 'sent, but the server never confirmed it'); list('notDone', 'you asked for this, and it was not done');
      if (r.notUnderstood.length) log(`I took no action from this: ${r.notUnderstood.map((x) => JSON.stringify(x)).join(', ')}`);
      resolve(code ?? 1);
    });
  });
}
