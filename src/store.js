/** The record of a session. Apart from state.js, which the check command loads before it can catch a broken file. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isObj } from './core.js';
import { privateDir, remove, stateDir, withLock } from './state.js';

// What a line of a session record can be.
const KINDS = new Set(['start', 'user', 'machine', 'agent-text', 'pending', 'observe', 'batch', 'call', 'end', 'task', 'mcp', 'over', 'bring', 'brought']);
/** One append-only JSONL file per session. */
export class Store {
  constructor(sessionId, dir = stateDir()) {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 4096) throw new Error('bad session_id');
    this.dir = privateDir(dir);
    const slug = sessionId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
    this.file = path.join(this.dir, `${slug}-${createHash('sha256').update(sessionId).digest('hex').slice(0, 16)}.jsonl`);
  }
  exists() { return fs.existsSync(this.file); }
  #marks() { const name = `${path.basename(this.file)}.missed`; return fs.readdirSync(this.dir).filter((f) => f.startsWith(name)); }
  /** Is there a prompt that is not recorded? It may have said "do not", so everything is held until the user writes again. */
  missed() { return this.#marks().length > 0; }
  /**
   * Record a prompt. Each has a mark of its own, there before the try, so it also stays if this process is killed.
   * fn says if there were words of the user in it. Only those make up for a prompt that was lost earlier.
   */
  hear(fn) {
    const before = this.#marks(), mark = `${path.basename(this.file)}.missed-${Date.now()}-${Math.random()}`, set = () => fs.writeFileSync(path.join(this.dir, mark), '', { mode: 0o600 });
    set();
    try {
      return this.lock(() => { const { typed, out = null } = fn(); for (const m of [mark, ...typed ? before : []]) remove(path.join(this.dir, m)); return out; });
    } catch (e) { set(); throw e; }
  }
  /** Calls a proxy did not send on. In one file for all sessions: after /clear the proxy does not know which session asked. */
  unsent() {
    try { return new Set(fs.readFileSync(path.join(this.dir, 'unsent'), 'utf8').split('\n').slice(0, -1)); } catch (e) { if (e.code === 'ENOENT') return new Set(); throw e; }
  }
  /** The proxy held this call, so the use the hook counted for it is given back. Only a proxy may say so, never the text of a result. */
  notSent(id) { if (/^[\w-]{1,200}$/.test(id)) fs.appendFileSync(path.join(this.dir, 'unsent'), `\n${id}\n`, { mode: 0o600 }); }
  lock(fn) { return withLock(this.file + '.lock', fn); }
  read() {
    let fd;
    try { fd = fs.openSync(this.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    let text;
    try { text = fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
    if (text && !text.endsWith('\n')) throw new Error('the session record is cut short');
    // The proxy reads again and again, so it parses only what is new.
    const { was = '', events = [] } = this.known ?? {}, old = text.startsWith(was) ? events : [], unsent = this.unsent();
    const all = [...old, ...text.slice(old.length && was.length).split('\n').filter(Boolean).map((l, n) => {
      const i = old.length + n;
      let e;
      try { e = JSON.parse(l); } catch { /* below */ }
      if (!isObj(e) || !KINDS.has(e.t)) throw new Error(`the session record is damaged at line ${i + 1}`);
      return e;
    })];
    this.known = { was: text, events: all };
    return all.map((e) => e.t === 'call' && e.id !== undefined && unsent.has(e.id) ? { t: 'call', at: e.at, tool: e.tool, args: e.args, decision: 'hold', code: 'NOT_SENT', reason: 'The proxy in front of this server held it.' } : e);
  }
  append(...events) {
    if (!events.length) return;
    const c = fs.constants;
    const fd = fs.openSync(this.file, c.O_WRONLY | c.O_APPEND | c.O_CREAT | (c.O_NOFOLLOW || 0), 0o600);
    try { fs.writeFileSync(fd, events.map((e) => JSON.stringify({ ...e, at: new Date().toISOString() }) + '\n').join('')); } finally { fs.closeSync(fd); }
  }
}
