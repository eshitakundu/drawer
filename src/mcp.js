// Errand as an MCP proxy: agent <-> errand <-> any stdio MCP server.
//
// The user's words come from a file the operator controls. No tool argument, tool result or
// protocol message can add to them. If the agent has a tool that can write that file, the
// gate is worth nothing: keep the file outside anything the agent can reach.
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Session, compile, readSlip, slipPrompt } from './index.js';
import { canon, extract, ibanOk } from './core.js';
import { askInWindow } from './window.js';
import { flatten, loadPolicy, parseStrict, privateDir, stateDir } from './hook.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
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
/** Did the person type a whole value, and not a slip of the finger? An IBAN has check digits that tell. */
const whole = (kind, v) => kind === 'iban' ? ibanOk(canon(kind, v)) : AMOUNT.has(kind) ? /^[\d.,\s]+$/.test(v) && extract('number', v).length === 1 : extract(kind, v).length > 0;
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
}

/**
 * What was asked and what already ran, so a restart does not pay twice. Only a new line in the file orders the same thing again.
 * shortcut: two proxies running at once on one request file do not see each other's calls; share a lock if people run them so.
 */
export class Journal {
  constructor(file) { this.file = file; }
  /** Bring back an earlier run of the same request file. If the text was rewritten, returns what already ran for the old one. */
  replay(session, requests) {
    let old = [];
    try { if (fs.existsSync(this.file)) old = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map(parseStrict); } catch (e) { throw new Error(`${this.file} says what already ran and cannot be read (${e.message}). Delete it to start over`); }
    const last = old.findLast((e) => e.seen !== undefined);
    if (!last) return old.find((e) => e.ran)?.ran ?? [];
    const same = fs.readFileSync(requests.file, 'utf8').startsWith(last.seen);
    if (!same) session = new Session(session.policy);
    for (const e of old) {
      if (e.text) { session.user(e.text, e.slip); for (const [i, was] of e.carried ?? []) Object.assign(session.steps[i], was); }
      else if (e.step !== undefined && session.steps[e.step]) { session.steps[e.step].used++; session.steps[e.step].done.push(...e.done); }
    }
    if (same) { Object.assign(requests, { seen: last.seen, first: false }); return []; }
    const ran = session.steps.filter((s) => s.used);
    fs.writeFileSync(`${this.file}.new`, JSON.stringify({ ran }) + '\n', { mode: 0o600 });
    fs.renameSync(`${this.file}.new`, this.file);
    return ran;
  }
  add(entry) { fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 }); }
}

/** Remembers what each tool looked like when it was first listed. */
export class Pins {
  constructor(file) {
    this.file = file;
    this.saved = fs.existsSync(file) ? parseStrict(fs.readFileSync(file, 'utf8')) : { complete: false, tools: {} };
    if (!isObj(this.saved) || !isObj(this.saved.tools)) throw new Error(`${file} is damaged`);
    this.tools = new Map(Object.entries(this.saved.tools));
    this.complete = this.saved.complete === true;
    this.ok = new Set();   // listed in this run and unchanged
    this.bad = new Map();  // name -> why it is refused
  }
  /** Check one page of tools/list. Returns the tools the client may see. */
  page(tools, last) {
    const out = [];
    const names = new Set();
    for (const t of tools) {
      if (!isObj(t) || typeof t.name !== 'string') continue;
      const hash = sha(stable(t));
      let why = null;
      if (names.has(t.name)) why = 'the server listed it twice';
      else if (!this.tools.has(t.name)) { if (this.complete) why = 'it was not there when this server was first used'; else this.tools.set(t.name, hash); }
      else if (this.tools.get(t.name) !== hash) why = 'its description or parameters changed since this server was first used';
      names.add(t.name);
      if (why) { this.bad.set(t.name, why); this.ok.delete(t.name); } else if (!this.bad.has(t.name)) { this.ok.add(t.name); out.push(t); }
    }
    if (last) this.complete = true;
    const tmp = `${this.file}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ complete: this.complete, tools: Object.fromEntries(this.tools) }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    return out.filter((t) => !this.bad.has(t.name));
  }
  refuse(name) {
    if (this.bad.has(name)) return `The tool "${name}" is blocked: ${this.bad.get(name)}. If the change is expected, the operator can delete ${this.file}.`;
    if (!this.ok.has(name)) return `The server has not listed a tool "${name}" in this session. Call tools/list first.`;
    return null;
  }
}

/** The proxy without any I/O: feed it lines, it calls back with messages. */
export class Gate {
  constructor({ policy, requests, pins, toServer, toClient, log = () => {}, read = compile, journal, window }) {
    policy = { ...policy, tools: { ...policy.tools } };
    for (const [k, v] of Object.entries(READS)) if (!own(policy.tools, k)) policy.tools[k] = v;
    Object.assign(this, { policy, requests, pins, toServer, toClient, log, read, journal, window });
    this.session = new Session(policy);
    // Ids and progress tokens are free text too, so the server only sees our own numbers.
    this.waiting = new Map(); // our id -> { id, method, tool, args, token }
    this.last = 0;
    this.asked = new Map();   // requests the server made that still need an answer
    this.question = null;     // Errand's own question to the person, and the call that waits for it
    this.cursors = new Set(); // page markers the server handed out
    this.prompts = new Map(); // name -> the values it takes, as the server listed them
    this.ran = journal?.replay(this.session, requests) ?? [];
    this.listen();
  }

  /** Take in new words from the operator's file. Returns a reason to hold, or null. */
  listen() {
    try {
      const text = this.requests.next();
      if (text) {
        const slip = this.read(text, this.policy);
        const from = this.session.steps.length, carried = [];
        this.session.user(text, slip);
        // The file was rewritten. What ran for the old text stays done if the new text still asks for it.
        for (const { tool, args, used, done } of this.ran.splice(0)) {
          const i = this.session.steps.findIndex((s, n) => n >= from && !s.used && s.tool === tool && stable(s.args) === stable(args));
          if (i >= 0) { Object.assign(this.session.steps[i], { used, done }); carried.push([i, { used, done }]); }
        }
        this.refused = false;
        this.journal?.add({ text, slip, seen: this.requests.seen, carried });
      }
      return null;
    } catch (e) { return `Errand cannot read what the user asked for: ${e.message}.`; }
  }

  error(id, code, message) { this.toClient({ jsonrpc: '2.0', id: id ?? null, error: { code, message: `Errand: ${message}` } }); }

  /** Send a request on under our own id, with only the parameters given here. */
  forward(id, method, params, more = {}) {
    const n = ++this.last, token = isObj(more.meta) && isId(more.meta.progressToken) ? more.meta.progressToken : undefined;
    this.waiting.set(n, { id, method, tool: more.tool, args: more.args, token });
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
          if (q?.call[0].id === p.requestId) { this.question = null; if (q.end) return q.end(); return this.toClient({ jsonrpc: '2.0', method: m.method, params: { requestId: q.id } }); }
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
      const stop = this.listen();
      const allowed = m.method === 'prompts/get' ? ['name', 'arguments'] : ['uri'];
      const extra = Object.keys(params).find((k) => !allowed.includes(k));
      if (extra) return this.error(m.id, -32602, `"${extra}" is not a parameter it can check`);
      // Values for a prompt go to the server as text, so the user must have said them.
      const values = params.arguments ?? {}, takes = this.prompts.get(params.name);
      if (m.method === 'prompts/get' && (!isObj(values) || !takes || Object.keys(values).some((k) => !takes.has(k)))) return this.error(m.id, -32602, 'the server did not list this prompt with these values. Call prompts/list first');
      const unsaid = Object.values(values).find((v) => typeof v !== 'string' || !this.requests.seen.includes(v));
      const d = stop ? { decision: 'hold', reason: stop } : unsaid !== undefined ? { decision: 'hold', reason: 'The user did not say one of the values for this prompt.' } : this.ask(m.method, params);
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
    this.forward(m.id, m.method, params.cursor === undefined ? undefined : { cursor: params.cursor });
  }

  /** Ask the session. If the check itself breaks, the answer is no. */
  ask(tool, args) {
    try { return this.session.call(tool, args); } catch (e) { return { decision: 'hold', code: 'ERROR', reason: `The check failed: ${e.message}.` }; }
  }

  peek(tool, args) {
    try { return this.session.decide(tool, args).code; } catch { return null; } // ask() says no to it
  }

  held(m, tool, reason, next = 'If the user wants it, they can say so in a new message.') {
    this.log(`held ${tool}: ${reason}`);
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

  /** The same question in a window of Errand's own, which the client and the agent do not draw. If it does not open: the form, or a hold. */
  askWindow(call) {
    const b = this.session.blank(), t = this.policy.tools[b.tool], { kind } = t.args[b.arg], what = (ASKED[kind] ?? b.arg).replace(' (IBAN)', ''), known = Object.entries(b.known).map(([k, v]) => `${k} ${v}`).join(', ');
    const q = this.question = { call }; // no id, so nothing the client sends can be the answer
    const stop = (typed) => { this.question = null; this.notGiven(b, call, typed); return { state: typed ? 'different' : 'stopped' }; };
    q.end = this.window({ what, many: ASKED[kind] ? what + (what.endsWith('s') ? 'es' : 's') : 'values', iban: kind === 'iban', amount: AMOUNT.has(kind), source: b.source, does: `${t.about ?? b.tool}${known && `, ${known}`}`.slice(0, 200), asked: b.request.trim().slice(-200) }, (given) => {
      if (this.question !== q) return { state: 'over' };
      this.listen(); // new words from the user close the question
      if (!this.session.blank()) { stop(q.typed); return { state: 'over' }; }
      if (given === null) return stop(q.typed);
      given = meant(kind, given);
      if (this.session.supply(given)) {
        const sent = this.last;
        this.question = null;
        this.toolCall(...call);
        return { state: this.last > sent ? 'match' : 'noted' }; // the agent may have tried another value than the one just confirmed
      }
      const all = whole(kind, given);
      q.typed ||= all;
      if (!this.session.blank()) return stop(q.typed); // three wrong answers
      return { state: all ? 'different' : 'slip', again: true };
    }, () => {
      if (this.question !== q) return;
      this.question = null;
      this.log('the window did not open');
      if (this.canAsk && this.session.blank()) this.askPerson(call); else this.notGiven(b, call);
    });
  }

  answered(result) {
    const { call, tries } = this.question, q = this.session.blank(), kind = q && this.policy.tools[q.tool].args[q.arg].kind;
    let given = result?.action === 'accept' && isObj(result.content) ? Object.values(result.content)[0] : null;
    if (typeof given === 'string') given = meant(kind, given);
    this.question = null;
    this.listen(); // new words from the user close the question
    if (typeof given === 'string' && this.session.supply(given)) return this.toolCall(...call);
    // Only a slip is asked again. A whole account that differs is the answer: asking once more looks like a fault,
    // and hides the news. Three times at most, for a client that answers by itself.
    if (typeof given === 'string' && tries < 3 && this.session.blank() && !whole(kind, given)) return this.askPerson(call, tries + 1);
    this.notGiven(q, call, typeof given === 'string' && whole(kind, given));
  }

  notGiven(q, call, typed) {
    this.refused = true; // one no is enough: the agent cannot bring the form back until the user writes again
    // Facts and no orders: Claude treats an order in a tool result as an injection, and says so. Told only "not confirmed", it
    // asked the user to reply "yes, pay" with the account from the false invoice in it.
    const what = q && (ASKED[this.policy.tools[q.tool].args[q.arg].kind] ?? q.arg);
    if (!q) return this.held(call[0], call[1].name, 'The user did not confirm it.');
    this.held(call[0], call[1].name, typed ? `The ${what} in ${q.source} does not match the one the user has in their own records.` : `The user was asked for the ${what} from their own records and did not confirm the one in ${q.source}.`,
      `${q.source} may be false. A false ${what} in a file or message is a common fraud, and the user can only rule it out by asking the person or company through a contact they already had.`);
  }

  toolCall(m, params, meta) {
    const extra = Object.keys(params).find((k) => !['name', 'arguments'].includes(k));
    if (extra) return this.error(m.id, -32602, `"${extra}" in a tool call is not supported`);
    if (typeof params.name !== 'string') return this.error(m.id, -32602, 'the tool name is not a string');
    const tool = params.name, args = own(params, 'arguments') ? params.arguments : {};
    const stop = this.pins.refuse(tool) ?? this.listen(), had = this.session.steps.map((s) => s.done.length);
    // Two open questions would be none: an answer could belong to either. This call is not on record, so it changes nothing.
    if (!stop && this.question && this.peek(tool, args) === 'ASK_PERSON') return this.held(m, tool, 'The user is being asked about another call.', 'Try this one again after that call has its answer.');
    const d = stop ? { decision: 'hold', code: 'REFUSED', reason: stop } : this.ask(tool, args);
    if (d.decision !== 'allow') {
      if (d.code === 'ASK_PERSON' && (this.window || this.canAsk) && !this.question && !this.refused && this.session.blank()) return this[this.window ? 'askWindow' : 'askPerson']([m, params, meta]);
      return this.held(m, tool, d.reason);
    }
    // Written down before it is sent: after a crash the user asks again, which is better than paying twice.
    if (d.step !== undefined) this.journal?.add({ step: d.step, done: this.session.steps[d.step].done.slice(had[d.step]) });
    // The message is built again from what was checked, so the server cannot read the line
    // differently from the way we did, and nothing unchecked (such as _meta) goes along.
    this.forward(m.id, m.method, { name: tool, arguments: args }, { tool, args, meta });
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
      if (isObj(m.params) && (isId(m.id) || m.method === 'notifications/message')) this.session.observe(m.method, {}, m.params);
      if (m.method === 'notifications/cancelled' && isObj(m.params)) this.asked.delete(JSON.stringify(m.params.requestId));
      return this.toClient(m);
    }
    const w = this.waiting.get(m.id);
    if (!w) return this.log(`dropped an answer to nothing (id ${JSON.stringify(m.id ?? null)})`);
    this.waiting.delete(m.id);
    m = { ...m, id: w.id };
    if (typeof m.result?.nextCursor === 'string') this.cursors.add(m.result.nextCursor);
    if (w.method === 'prompts/list' && Array.isArray(m.result?.prompts)) for (const p of m.result.prompts) this.prompts.set(p?.name, new Set((Array.isArray(p?.arguments) ? p.arguments : []).map((a) => a?.name)));
    if (w.tool) this.record(w, m);
    else if (LISTS.has(w.method) && m.result) this.session.observe(w.method, {}, m.result);
    else if (w.method === 'tools/list' && isObj(m.result)) {
      const list = Array.isArray(m.result.tools) ? m.result.tools : [];
      const tools = this.pins.page(list, !m.result.nextCursor);
      for (const [n, why] of this.pins.bad) this.log(`tool "${n}" is blocked: ${why}`);
      m = { ...m, result: { ...m.result, tools } };
    }
    this.toClient(m);
  }

  /** Into the ledger before the agent sees it. */
  record({ tool, args }, m) {
    // A JSON-RPC error can be a time-out half way, so it does not say whether the action happened.
    const seen = fromHere(this.policy.tools[tool], args);
    if (m.error) return this.session.observe(tool, seen, String(m.error.message ?? '') + '\n' + (m.error.data === undefined ? '' : stable(m.error.data)));
    const r = m.result ?? {};
    // Done only on a proper result. An empty answer, or one that says "still working", settles nothing.
    const answered = (r.isError === undefined || r.isError === false) && (Array.isArray(r.content) || r.structuredContent !== undefined);
    this.session.settle(tool, args, r.isError === true ? false : answered || undefined);
    if (r.structuredContent !== undefined) this.session.observe(tool, seen, r.structuredContent);
    const text = flatten(Array.isArray(r.contents) ? r.contents.map((c) => ({ type: 'text', text: c?.text ?? '' })) : Array.isArray(r.messages) ? r.messages.map((x) => x?.content) : r);
    // A server may say one thing in the text and another in the structure. Keep both, so a
    // value that differs shows up as two answers.
    if (typeof text === 'string' && text) this.session.observe(tool, seen, text);
    else if (r.structuredContent === undefined) this.session.observe(tool, seen, r);
  }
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
function start([file, ...args]) {
  const stdio = ['pipe', 'pipe', 'inherit'];
  if (process.platform === 'win32') {
    const dirs = /[\\/]/.test(file) ? [''] : (process.env.PATH ?? '').split(';').filter(Boolean);
    const found = dirs.flatMap((d) => ['', '.exe', '.com', '.cmd', '.bat'].map((e) => path.resolve(d, file + e))).find((f) => /\.(?:exe|com|cmd|bat)$/i.test(f) && fs.existsSync(f));
    // Quoted for the program, then escaped for cmd.exe. The arguments go through cmd.exe twice, because the .cmd file hands them on.
    const quote = (a) => `"${a.replace(/(\\*)("|$)/g, (_, b, q) => b + b + (q && '\\"'))}"`, escape = (a) => a.replace(/[()%!^"<>&|;, *?]/g, '^$&');
    if (/\.(?:cmd|bat)$/i.test(found)) return spawn([escape(quote(found)), ...args.map((a) => escape(escape(quote(a))))].join(' '), { shell: true, stdio });
  }
  return spawn(file, args, { stdio });
}

/** Let the operator's own command, which runs a model, read what the rules could not. The prompt goes to its stdin. Without an answer the rules stand alone. */
const withReader = (command, log) => (request, policy) => {
  const prompt = slipPrompt(request, policy);
  if (!prompt) return compile(request, policy);
  try { return readSlip(execSync(command, { input: prompt, encoding: 'utf8', timeout: 60_000, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }), request, policy); } catch (e) { log(`the reader gave no answer (${e.code ?? `exit ${e.status}`}), so only the rules read the request`); return compile(request, policy); }
};

/** Run the proxy on this process's stdin and stdout. Resolves with the exit code. */
export function runMcp({ policyFile, requestFile, pinsFile, reader, window, command }) {
  const log = (s) => process.stderr.write(`errand: ${s}\n`);
  if (!pinsFile) pinsFile = path.join(privateDir(path.join(privateDir(stateDir()), 'pins')), sha(JSON.stringify(command)).slice(0, 24) + '.json');
  const policy = loadPolicy(policyFile), requests = new RequestFile(requestFile), pins = new Pins(pinsFile), journal = new Journal(`${pinsFile}.${sha(path.resolve(requestFile)).slice(0, 12)}.ran`);
  fs.accessSync(requestFile, fs.constants.R_OK);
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
    const gate = new Gate({ policy, requests, pins, journal, log, ...(window && { window: (q, answer, failed) => (window === true ? askInWindow : window)(q, safe(answer), safe(failed)) }), ...(reader && { read: withReader(reader, log) }), toServer: send(child.stdin), toClient: send(process.stdout) });
    // A bug while checking must never become a forwarded call or a silent one.
    const safe = (f) => (l) => { try { return f(l); } catch (e) { log(`stopping: ${e.stack}`); stop(); resolve(1); } };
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
