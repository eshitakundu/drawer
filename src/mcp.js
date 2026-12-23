// Errand as an MCP proxy: agent <-> errand <-> any stdio MCP server.
//
// The user's words come from a file the operator controls. No tool argument, tool result or
// protocol message can add to them. If the agent has a tool that can write that file, the
// gate is worth nothing: keep the file outside anything the agent can reach.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Session, compile } from './index.js';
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
// Notifications the client may send, and the only fields that go along. Free text stays here.
const id = (v) => typeof v === 'string' && v.length <= 64 || typeof v === 'number', num = (v) => typeof v === 'number';
const NOTES = {
  'notifications/initialized': {}, 'notifications/roots/list_changed': {},
  'notifications/cancelled': { requestId: id }, 'notifications/progress': { progressToken: id, progress: num, total: num },
};
const LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency'];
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
    const fresh = text.slice(this.seen.length, end);
    this.seen = text.slice(0, end);
    this.first = false;
    return fresh.trim();
  }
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
  constructor({ policy, requests, pins, toServer, toClient, log = () => {} }) {
    policy = { ...policy, tools: { ...policy.tools } };
    for (const [k, v] of Object.entries(READS)) if (!own(policy.tools, k)) policy.tools[k] = v;
    Object.assign(this, { policy, requests, pins, toServer, toClient, log });
    this.session = new Session(policy);
    this.waiting = new Map(); // id -> { method, tool, args }
    this.listen();
  }

  /** Take in new words from the operator's file. Returns a reason to hold, or null. */
  listen() {
    try {
      const text = this.requests.next();
      if (text) this.session.user(text, compile(text, this.policy));
      return null;
    } catch (e) { return `Errand cannot read what the user asked for: ${e.message}.`; }
  }

  error(id, code, message) { this.toClient({ jsonrpc: '2.0', id: id ?? null, error: { code, message: `Errand: ${message}` } }); }

  fromClient(line) {
    let m;
    try { m = parseStrict(line); } catch (e) { return this.error(null, -32700, `not valid JSON (${e.message})`); }
    if (Array.isArray(m)) return this.error(null, -32600, 'batches are not accepted; send one message per line');
    if (!isObj(m) || m.jsonrpc !== '2.0') return this.error(null, -32600, 'not a JSON-RPC 2.0 message');
    const hasId = typeof m.id === 'string' || typeof m.id === 'number';
    if (!own(m, 'method')) return hasId && (own(m, 'result') || own(m, 'error')) ? this.toServer(m) : this.error(null, -32600, 'neither a request nor a response');
    if (typeof m.method !== 'string') return this.error(null, -32600, 'the method is not a string');
    if (!own(m, 'id')) {
      // A notification has no answer, so a request sent as one would run unseen.
      if (own(NOTES, m.method)) {
        const fields = Object.entries(NOTES[m.method]).filter(([k, ok]) => isObj(m.params) && own(m.params, k) && ok(m.params[k])).map(([k]) => [k, m.params[k]]);
        return this.toServer({ jsonrpc: '2.0', method: m.method, ...(fields.length && { params: Object.fromEntries(fields) }) });
      }
      return this.log(`dropped "${m.method}" sent without an id`);
    }
    if (!hasId) return this.error(null, -32600, 'the id must be a string or a number');
    const key = JSON.stringify(m.id);
    if (this.waiting.has(key)) return this.error(m.id, -32600, 'this id is already in use');
    if (own(m, 'params') && !isObj(m.params)) return this.error(m.id, -32602, 'params must be an object');
    const params = m.params ?? {};

    if (m.method === 'tools/call') return this.toolCall(m, params, key);
    if (own(READS, m.method)) {
      const { _meta, ...args } = params;
      const stop = this.listen();
      const d = stop ? { decision: 'hold', reason: stop } : this.ask(m.method, args);
      if (d.decision !== 'allow') return this.error(m.id, -32602, `held. ${d.reason}`);
      this.waiting.set(key, { method: m.method, tool: m.method, args });
      return this.toServer(m);
    }
    if (!PASS.has(m.method)) return this.error(m.id, -32601, `"${m.method}" is not a method it can check`);
    if (m.method === 'logging/setLevel' && !(LEVELS.includes(params.level) && Object.keys(params).length === 1)) return this.error(m.id, -32602, 'not a log level');
    this.waiting.set(key, { method: m.method });
    this.toServer(m);
  }

  /** Ask the session. If the check itself breaks, the answer is no. */
  ask(tool, args) {
    try { return this.session.call(tool, args); } catch (e) { return { decision: 'hold', code: 'ERROR', reason: `The check failed: ${e.message}.` }; }
  }

  toolCall(m, params, key) {
    const extra = Object.keys(params).find((k) => !['name', 'arguments', '_meta'].includes(k));
    if (extra) return this.error(m.id, -32602, `"${extra}" in a tool call is not supported`);
    if (typeof params.name !== 'string') return this.error(m.id, -32602, 'the tool name is not a string');
    const tool = params.name, args = own(params, 'arguments') ? params.arguments : {};
    const stop = this.pins.refuse(tool) ?? this.listen();
    const d = stop ? { decision: 'hold', code: 'REFUSED', reason: stop } : this.ask(tool, args);
    if (d.decision !== 'allow') {
      this.log(`held ${tool}: ${d.reason}`);
      return this.toClient({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: `Errand held this call; it did not run. ${d.reason} If the user wants it, they can say so in a new message.` }] } });
    }
    // _meta is not checked, so only the part the protocol needs goes through.
    if (own(params, '_meta')) {
      const token = params._meta?.progressToken;
      if (typeof token === 'string' || typeof token === 'number') params._meta = { progressToken: token }; else delete params._meta;
    }
    this.waiting.set(key, { method: m.method, tool, args });
    // m is the object that was just checked. Serialising it again means the server cannot
    // read the line differently from the way we did.
    this.toServer(m);
  }

  fromServer(line) {
    let m;
    try { m = parseStrict(line); } catch (e) { return this.log(`dropped a line from the server: ${e.message}`); }
    if (!isObj(m)) return this.log('dropped a server message that is not an object');
    if (typeof m.method === 'string') return this.toClient(m); // notifications, sampling, elicitation, roots
    const key = JSON.stringify(m.id ?? null), w = this.waiting.get(key);
    if (!w) return this.log(`dropped an answer to nothing (id ${key})`);
    this.waiting.delete(key);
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
    if (m.error) return this.session.observe(tool, args, String(m.error.message ?? '') + '\n' + (m.error.data === undefined ? '' : stable(m.error.data)));
    const r = m.result ?? {};
    if (r.structuredContent !== undefined) this.session.observe(tool, args, r.structuredContent);
    const text = flatten(r.contents ? r.contents.map((c) => ({ type: 'text', text: c?.text ?? '' })) : r.messages ? r.messages.map((x) => x?.content) : r);
    // A server may say one thing in the text and another in the structure. Keep both, so a
    // value that differs shows up as two answers.
    if (typeof text === 'string' && text) this.session.observe(tool, args, text);
    else if (r.structuredContent === undefined) this.session.observe(tool, args, r);
  }
}

const MAX_LINE = 32 * 1024 * 1024;
function lines(stream, each, tooLong) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) each(l); }
    if (buf.length > MAX_LINE) tooLong();
  });
}

/** Run the proxy on this process's stdin and stdout. Resolves with the exit code. */
export function runMcp({ policyFile, requestFile, pinsFile, command }) {
  const log = (s) => process.stderr.write(`errand: ${s}\n`);
  if (!pinsFile) pinsFile = path.join(privateDir(path.join(privateDir(stateDir()), 'pins')), sha(JSON.stringify(command)).slice(0, 24) + '.json');
  const policy = loadPolicy(policyFile), requests = new RequestFile(requestFile), pins = new Pins(pinsFile);
  fs.accessSync(requestFile, fs.constants.R_OK);
  const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });
  return new Promise((resolve) => {
    const send = (s) => (m) => { if (s.writable) s.write(JSON.stringify(m) + '\n'); };
    const gate = new Gate({ policy, requests, pins, log, toServer: send(child.stdin), toClient: send(process.stdout) });
    // A bug while checking must never become a forwarded call or a silent one.
    const safe = (f) => (l) => { try { f(l); } catch (e) { log(`stopping: ${e.stack}`); child.kill(); resolve(1); } };
    const tooLong = () => { log('stopping: a message is too long'); child.kill(); resolve(1); };
    lines(process.stdin, safe((l) => gate.fromClient(l)), tooLong);
    lines(child.stdout, safe((l) => gate.fromServer(l)), tooLong);
    child.stdin.on('error', () => {});
    process.stdout.on('error', () => child.kill());
    process.stdin.on('end', () => { child.stdin.end(); setTimeout(() => child.kill(), 5000).unref(); });
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => child.kill(s));
    child.on('error', (e) => { log(`cannot start ${command[0]}: ${e.message}`); resolve(127); });
    child.on('close', (code) => resolve(code ?? 1));
  });
}
