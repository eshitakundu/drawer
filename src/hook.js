// Errand as a Claude Code hook.
//
//   SessionStart        note that we saw the session begin
//   UserPromptSubmit    the user's channel: record the words, write the slip
//   PreToolUse          deny what the slip does not cover; otherwise say nothing, so
//                       Claude Code's own permission prompts still apply
//   PostToolUse(Failure), PostToolBatch   the ledger: what has been read, and is it trusted
//   Stop, SubagentStop  learn which text the agent queued for later (see "machine text")
//
// WHAT THIS IS NOT. The hook, its state and the agent run as the same OS user. The path
// checks on Write/Edit are real checks. The checks on Bash are string checks: a shell can
// spell a path in endless ways (globs, variables, base64), and any program it starts can
// write anywhere. They stop the obvious attempt, they are not a sandbox. Use the operating
// system or Claude Code's own sandbox for that, and managed settings to pin the hook.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Session, compile, extract } from './index.js';
import { cancels, holds, ownWords, waits } from './compile.js';
import { fronted } from './install.js';
import { base, commitMessage, expand, filesLike, gitHook, gitProgram, inside, isFile, listed, oddRepo, outgoing, real, simple, started } from './shell.js';
import { arrived, brings, clear, filled, inCommand, late, load, mark, mentioned, origin, save, trust, vouched, wouldRun } from './outside.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_POLICY = path.join(ROOT, 'policies', 'claude-code.json');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const WIN = process.platform === 'win32';
const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

// ---------------------------------------------------------------- shared with mcp.js

/** JSON.parse that refuses duplicate keys: two parsers can disagree on which one counts. */
export function parseStrict(text) {
  if (typeof text !== 'string') throw new TypeError('not text');
  const value = JSON.parse(text);
  const stack = [], tokens = /["{}[\],:]/g;
  for (let m; (m = tokens.exec(text));) {
    const top = stack[stack.length - 1];
    let [tok] = m;
    if (tok === '"') { // by hand: a pattern for a whole string overflows the stack at about 8 MB
      let j = m.index + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      tokens.lastIndex = j + 1;
      if (!top?.key) continue;
      tok = text.slice(m.index, j + 1);
    }
    if (tok === '{') stack.push({ keys: new Set(), key: true });
    else if (tok === '[') stack.push({});
    else if (tok === '}' || tok === ']') stack.pop();
    else if (tok === ',') { if (top.keys) top.key = true; }
    else if (tok === ':') top.key = false;
    else if (top?.key) {
      const k = JSON.parse(tok);
      if (top.keys.has(k)) throw new SyntaxError(`duplicate key ${tok}`);
      top.keys.add(k);
    }
  }
  return value;
}

/** Text of an MCP result or content-block list; anything else is returned as it is. */
export function flatten(v) {
  const blocks = Array.isArray(v) ? v : Array.isArray(v?.content) ? v.content : null;
  if (!blocks || !blocks.length || !blocks.every((b) => isObj(b) && typeof b.type === 'string')) return v;
  return blocks.map((b) => b.text ?? b.resource?.text ?? ([b.title ?? b.name, b.description, readable(b.resource?.blob), b.uri ?? b.resource?.uri].filter((x) => typeof x === 'string' && x).join('\n'))).filter(Boolean).join('\n');
}
/** A file that came as base64, if it holds text. */
function readable(blob) {
  const text = typeof blob === 'string' ? Buffer.from(blob, 'base64').toString('utf8') : '';
  return /[\0\ufffd]/.test(text) ? '' : text;
}

export function loadPolicy(file) {
  let p;
  try { p = parseStrict(fs.readFileSync(file, 'utf8')); } catch (e) { throw e.code ? e : new Error(`${file}: ${e.message}`); }
  if (!isObj(p) || !isObj(p.tools)) throw new Error(`${file} is not a policy: it has no "tools"`);
  // Plain text has no shape to look for in a file, so there is nothing to compare the person's answer with.
  for (const [t, { args }] of Object.entries(p.tools)) for (const [a, r] of Object.entries(args ?? {})) if (r?.ask && ['text', 'date', undefined].includes(r.kind)) throw new Error(`${file}: "ask" on ${t}.${a} needs a kind, such as email, url, domain, wallet or iban`);
  return p;
}

/** Deletes a file or a folder. Node 24 on Windows says it did, and leaves it, when there is an accent in the path. */
export function remove(what) {
  fs.rmSync(what, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  if (!fs.existsSync(what)) return;
  if (!fs.lstatSync(what).isDirectory()) return fs.unlinkSync(what);
  for (const name of fs.readdirSync(what)) remove(path.join(what, name));
  fs.rmdirSync(what);
}

export function stateDir() {
  return path.resolve(process.env.ERRAND_STATE_DIR
    || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'errand'));
}

/** Make a directory only this user can enter, and refuse one somebody else prepared. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) throw new Error(`${dir} is not a plain directory`);
  if (process.getuid) {
    if (st.uid !== process.getuid()) throw new Error(`${dir} belongs to another user`);
    if (st.mode & 0o077) fs.chmodSync(dir, 0o700);
  }
  return dir;
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Run fn while holding a lock file. Gives up with an error, which callers treat as "deny". */
export function withLock(file, fn, wait = 15000) {
  const end = Date.now() + wait;
  const me = `${process.pid} ${Date.now()} ${Math.random()}`;
  for (;;) {
    try { fs.writeFileSync(file, me, { flag: 'wx', mode: 0o600 }); break; } catch (e) {
      // Windows says EPERM for a moment while another process removes the file.
      if (WIN && e.code === 'EPERM' && Date.now() < end) { sleep(5 + Math.random() * 15); continue; }
      if (e.code !== 'EEXIST') throw e;
    }
    let held = '';
    try { held = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const pid = Number(held.split(' ')[0]);
    let dead = false;
    if (pid) { try { process.kill(pid, 0); } catch (e) { dead = e.code === 'ESRCH'; } }
    // A crash between creating and filling the lock leaves an empty file.
    if (!held.trim()) { try { dead = Date.now() - fs.statSync(file).mtimeMs > 5000; } catch { continue; } }
    if (dead) {
      // Only the holder of the second lock may clear a dead one, and it looks again first:
      // by now another waiter may have cleared it and taken the lock.
      const clearing = `${file}.clear`;
      try { fs.writeFileSync(clearing, me, { flag: 'wx', mode: 0o600 }); } catch (e) {
        if (e.code !== 'EEXIST' && !(WIN && e.code === 'EPERM')) throw e;
        try { if (Date.now() - fs.statSync(clearing).mtimeMs > 5000) fs.unlinkSync(clearing); } catch { /* gone */ }
        sleep(5 + Math.random() * 15);
        continue;
      }
      try { if (fs.readFileSync(file, 'utf8') === held) fs.unlinkSync(file); } catch { /* gone */ } finally { try { fs.unlinkSync(clearing); } catch { /* gone */ } }
      continue;
    }
    if (Date.now() > end) throw new Error(`the session is locked by process ${pid || '?'} (${file})`);
    sleep(5 + Math.random() * 15);
  }
  try { return fn(); } finally { try { if (fs.readFileSync(file, 'utf8') === me) fs.unlinkSync(file); } catch { /* gone */ } }
}

// ---------------------------------------------------------------- store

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
const KINDS = new Set(['start', 'user', 'machine', 'agent-text', 'pending', 'observe', 'batch', 'call', 'end', 'task', 'mcp', 'over', 'bring', 'brought']);

// What the user can ask for in plain words. The gate treats each as a tool of its own, so asking once allows it
// once, and a commit message is checked like the text of an email.
const PLAIN_ASKS = {
  'git commit': { effect: 'act', output: 'trusted', args: { message: { role: 'content' } } },
  'git push': { effect: 'act', output: 'untrusted', args: { changes: { role: 'content' } } },
};
// Words from a public page are no secret. Its links are still not ours to pass on in a message.
const PAGES = [{ tool: 'WebFetch' }, { tool: 'WebSearch' }];

/** Rebuild the session from its record. */
export function replay(policy, events) {
  const s = { session: new Session({ ...policy, tools: { ...policy.tools, ...PLAIN_ASKS } }), home: null, commands: new Set(), never: new Set(), paths: [], agentTexts: [], tasks: new Set(), approved: new Set(), pending: new Map(), brings: new Map(), past: [], edited: false, calls: [], project: null };
  const taint = (tool, args, text) => { s.session.observe(tool, args, text); s.session.ledger.at(-1).trust = 'untrusted'; };
  if (events.length === 0 || events[0].t !== 'start' || !events[0].clean) {
    taint('(earlier history)', {}, 'Errand did not see this session begin, so it assumes something untrusted was read.');
  }
  for (const e of events) {
    if (e.t === 'start') s.project ??= e.project;
    else if (e.t === 'user') {
      s.session.user(e.text, e.slip);
      e.commands.forEach((c) => { s.commands.add(c); s.never.delete(c); });
      (e.lifts || []).forEach((c) => s.never.delete(c));
      e.never.forEach((c) => { s.commands.delete(c); s.never.add(c); });
      s.paths.push(...e.paths);
    } else if (e.t === 'agent-text') s.agentTexts.push(e.text);
    else if (e.t === 'task') s.tasks.add(e.id);
    else if (e.t === 'bring') s.brings.set(e.id, { ...s.brings.get(e.id), ...e });
    else if (e.t === 'brought') { const b = s.brings.get(e.id); if (b) s.past.push({ ...b, until: e.until, done: e.done }); s.brings.delete(e.id); }
    else if (e.t === 'pending') s.pending.set(e.id, e);
    else if (e.t === 'end') { const c = s.calls.find((x) => x.id === e.id && x.ok === undefined); if (c) { c.ok = e.ok; if (c.same) s.approved.add(c.same); } }
    else if (e.t === 'observe') {
      s.pending.delete(e.id);
      s.session.observe(e.tool, e.args, e.output);
      s.session.ledger.at(-1).trust = e.trust;
    } else if (e.t === 'call') {
      if (e.step) s.session.call(e.tool, e.args);
      for (const u of e.uses || []) s.session.call(u.tool, u.args);
      if (e.from) s.home ??= e.from;
      if (e.edit && s.session.tainted) { s.edited = true; s.approved.clear(); } // a yes was for the script as it stood
      s.calls.push(e);
    }
    // A result we never got to record may still have been read: Esc cancels hooks.
    const lost = e.t === 'user' || e.t === 'machine' ? [...s.pending.keys()] : e.t === 'batch' ? e.ids.filter((id) => s.pending.has(id)) : [];
    for (const id of lost) {
      const p = s.pending.get(id);
      s.pending.delete(id);
      taint(p.tool, p.args, '(this result was not recorded)');
    }
  }
  return s;
}

// ---------------------------------------------------------------- the user's words

// UserPromptSubmit does NOT mean "a person typed this". Per the hooks reference it also
// fires for scheduled tasks and /loop, for a background subagent reporting back, and for
// messages from other sessions, and the input has no field that says which. So:
//   - text the agent queued itself (cron prompts, wakeups, subagent reports) is remembered
//     and recognised when it comes back;
//   - the notice that a subagent or background command has ended, which Claude Code sends
//     as a <task-notification>, is not the user's either; see ownReport for its trust;
//   - text that opens with an XML-style envelope, as Claude Code's injected messages do,
//     is not taken as the user's;
//   - pasted blocks that Claude Code marks are data, not words.
// Each mistake in that direction only costs the user a retyped sentence. What remains: a
// cross-session message without an envelope, or a paste Claude Code did not mark, counts
// as typed. Do not let other sessions message a session you rely on Errand for.
const PASTE = /<pasted_content id="([^"]*)">([\s\S]*?)(?:<\/pasted_content id="\1">|$)/g;
const IDE = /<(ide_[a-z_]+|system-reminder)>[\s\S]*?(?:<\/\1>|$)/g;
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

export function readPrompt(prompt, agentTexts = [], event = {}) {
  const pasted = [];
  const text = prompt.replace(PASTE, (_, id, body) => { pasted.push(body); return '\n'; }).replace(IDE, '\n').trim();
  const flat = norm(text), bare = (t) => t.replace(PASTE, '\n').replace(IDE, '\n'); // the same is taken out of what the agent queued, or a tag in it would hide where it came from
  const echo = agentTexts.some((t) => {
    const clipped = /^([\s\S]*)… \[\+\d+ chars\]$/.exec(t);
    const a = norm(bare(clipped ? clipped[1] : t));
    if (!a) return false;
    return flat === a || (clipped && flat.startsWith(a)) || (flat.includes(a) && a.length * 2 >= flat.length);
  });
  const machine = event.agent_id ? 'it was sent to a subagent' : echo ? 'it repeats text the agent queued'
    : /^<[a-z][\w-]*[\s>]/i.test(text) ? 'it looks like a message Claude Code generated' : null;
  return { text, pasted, machine };
}

/**
 * One notice about a task of this session. All a subagent read went through this hook, so in
 * a session that is still clean its report is too. A command is listed only if its output
 * counts as local. Anything after or around the notice, or a second one, does not qualify.
 */
export function ownReport(text, tasks) {
  const id = /^<task-notification>\s*<task-id>([^<\s]+)<\/task-id>/.exec(text)?.[1];
  return id !== undefined && tasks.has(id) && text.endsWith('</task-notification>') && text.split(/<\/?task-notification\b/i).length === 3;
}

const NOT = /\b(?:don['’]?t|do not|not|never|without|avoid|instead of|rather than|no need to|stop|shouldn['’]?t|mustn['’]?t|can['’]?t|cannot|won['’]?t)\b/i;
const ASKING = /\b(?:what|why|how|whether|explain|describe|happens|does|did|means?|(?:i|we|they|he|she|it))\s*(?:\b.*)?$/i;
const LEAD = /^(?:(?:please|now|also|then|after that|afterwards|again|first|finally|next|and|but|ok(?:ay)?|just|only|instead|can you|could you|go ahead and|you can|you may|feel free to|i(?:['’]d| would)? (?:want|need|like) you to)\s+)+/i;
const READY = /^(?:when|once|after|as soon as) (?:you(?:['’]re| are)|that(?:['’]s| is)|it(?:['’]s| is)|everything is|all(?: is)?|this is)? ?(?:done|finished|ready|complete),?\s*/i;
const RUN = /\b(?:re-?run|run|execute)\s+(?:the\s+)?(?:(?:following\s+)?(?:command|script)\s*)?:?\s*/i;
// What may follow a command. Anything else ("when CI is green", "tomorrow", "in dry-run mode") changes the order.
const TAIL = /^(?:[\s,:]*(?:again|now|please|first|too|as well|for me|just once|once|one time|repeatedly|in the background|in (?:the|this) [\w./-]+ (?:folder|directory|package|workspace)|in (?:the|this) (?:project|repo|repository|root|terminal|shell)|(?:to|so (?:that )?(?:you|we|i) can) (?:check|see|make|verify|confirm|get|install|build|fix|find|start|update|ensure|test|generate|catch|regenerate|format|lint)\b(?!.*\b(?:if|when|once|after|until|unless|tomorrow|tonight|later|next)\b).*))*[\s,:]*$/i;
const ONCE = /\s*\b(?:just |only )?(?:once|one time)\s*$/i;
// Before "…, run X": an order of its own, or a word of approval. Otherwise the line may be about somebody else.
const BEFORE = /^(?:looks? good|lgtm|great|good|perfect|nice|thanks|thank you|yes|yep|ok(?:ay)?|sure|done|read|open|check|look|summari[sz]e|review|use|go|see|find|start|stop|try|implement|build|test|install|commit|push|pull|deploy|tell|show|run|re-?run|execute|follow|apply|search|explain|debug|investigate)\b/i;
const CONNECT = /\s+(?=(?:in|and|then|to|for|on|before|after|until|again|with|so|if|when|whenever|first|now|please|or|but|from|once|twice|repeatedly|as|every|each|at|using)\b)/i;
// A later part of the same sentence that changes the order: "run x to check, once QA signed off", "…, but in staging".
const RESTRICTS = /^(?:but|if|when|whenever|once|until|unless|after|before|as (?:soon|long) as|provided|assuming|except|only|not|or|in|on|at|above|below|to|next|tomorrow|tonight|later)\b/i;
// "Write a script with the steps build, commit, push": what follows is a list, not orders.
const LISTS = /\b(?:steps?|commands?|entries|instructions|(?:it|they|users?|people|you) (?:can|could|edit))\b/i;
/** The commands that "do not run that", "skip the deploy" or "do not run anything" takes back. */
const takenBack = (clause, commands) => {
  const m = /(?:\b(?:do not|don['’]?t|never|no need to)|^(?:skip|cancel|abort|no|hold(?: off(?: on)?)?))\s+(?:(?:run|running|execute|do)\s+)?(?:(?:the|this|that|any|my)\s+)*([\p{L}\p{N}]+)?/iu.exec(clause);
  if (!m) return [];
  const all = /\b(?:run|running|execute|do)\s+(?:that|it|this|them|those|anything|any(?: \w+)?)\W*$/i.test(clause);
  return [...commands].filter((c) => all || m[1]?.length > 2 && c.toLowerCase().split(/[^\p{L}\p{N}]+/u).slice(1).includes(m[1].toLowerCase()));
};
const STOPS = /^(?:skip|cancel|abort|hold(?: off(?: on)?)?|no)\s/i;
const EDITS = /^(?:edit|change|update|fix|write|create|add|modify|rewrite|bump|set|remove|delete|replace|append|put|save|rename|move|refactor|adjust|insert|make|clean|correct|improve|extend|generate|work on|patch|format)\b/i;
const UNSURE = /^\s*(?:is|does|do|are|should|would) (?:that|this|it|you think|we|i)\b.*\?/i;
const DONE = /\s+(?:when|once|after) (?:you(?:['’]re| are)|that['’]s|it['’]s|everything is) (?:done|finished)$/i;
const FILLER = /(?:[\s,]+(?:now|please|again|too|as well|for me|after(?:wards)?|at the end|first))+$/i;
const CHANGES = '(?: (?:it|this|that|them|everything|(?:all )?(?:of )?(?:the |your |my |our |these |those )?(?:changes?|work|edits?|fix(?:es)?|files?|code|feature|update)))?';
const COMMIT = new RegExp(`^(?:commit${CHANGES}|(?:make|create) (?:a|one) (?:git )?commit)(?: locally)?(?: with (?:an? |the )?(?:(?:short|clear|good|sensible|descriptive|nice|proper|suitable) ){0,2}(?:commit )?message(?::? \uE002(\\d+)\uE003)?)?$`, 'i');
const PUSH = new RegExp(`^push${CHANGES}(?: to (?:the )?(?:remote|origin|github|gitlab|upstream))?$`, 'i');
// After one of these, "and commit" may be part of the thing described: "add a button to save and commit".
const DESCRIBES = /\b(?:to|that|which|who|for|says?|saying|called|named|commits?|push(?:es)?|explain|describe|document|compare|show|tell)\b/i;
const NAMED_FILES = /^(?:Makefile|Dockerfile|Jenkinsfile|Gemfile|Rakefile|Procfile|crontab)$/;

/** Plain words for a commit, a push or a job from the policy. The whole clause must be understood. */
function wish(clause, jobs) {
  const c = clause.replace(DONE, '').replace(FILLER, ''), m = COMMIT.exec(c);
  if (m) return { ask: 'git commit', quote: m[1] };
  if (PUSH.test(c)) return { ask: 'git push' };
  if (own(jobs, 'build') && /^build (?:it|(?:the|this|my|our) (?:project|app|code|package))$/i.test(c)) return { ask: 'build' };
  if (own(jobs, 'tests') && /^(?:test (?:it|this|that|them|everything|(?:the|your) (?:changes?|fix|code))|(?:fix|repair) (?:the |all )*(?:failing |broken )?tests?|(?:get|make) (?:the |all )*tests? (?:to )?pass)$/i.test(c)) return { ask: 'tests' };
  const job = Object.keys(jobs).find((j) => new RegExp(`^(?:(?:(?:re-?)?run|start|restart) (?:(?:all|the|your|our|my|its|full|whole|existing|project|project['’]s) )*(?:${jobs[j].say})|(?:make sure|check|verify|ensure|confirm)(?: that)? (?:(?:all|the|your|our) )*(?:${jobs[j].say}) (?:still )?pass(?:es)?)$`, 'i').test(c));
  return job ? { ask: job } : null;
}

const PLACE = String.raw`["'\x60]?((?!-)[\w@./-]*[./][\w@./-]+)["'\x60]?`;
const FILE_WORK = [
  [new RegExp(`^(?:delete|remove) (?:the file )?${PLACE}$`, 'i'), (a) => [`rm ${a}`, `rm -f ${a}`, `git rm ${a}`]],
  [new RegExp(`^(?:rename|move) (?:the file )?${PLACE} (?:to|into) ${PLACE}$`, 'i'), (a, b) => [`mv ${a} ${b}`, `git mv ${a} ${b}`]],
  [new RegExp(`^copy (?:the file )?${PLACE} (?:to|into) ${PLACE}$`, 'i'), (a, b) => [`cp ${a} ${b}`]],
  [/^pull(?: (?:the )?(?:latest|newest|new)(?: changes| commits| version)?| (?:the )?changes)?$/i, () => ['git pull', 'git pull --ff-only']],
];
/** The few orders in plain words that say exactly which command is meant. Not "install lodash": that also installs what a page got into package.json. */
const plain = (clause) => FILE_WORK.flatMap(([re, make]) => { const m = re.exec(clause.replace(FILLER, '')); return m ? make(...m.slice(1)) : []; });

/**
 * "Don't install anything." "Fix it without pushing." "Ask me before you deploy." The verb stands for a kind of command: how the user says it,
 * and how such a command looks. It can only hold more, so a wide pattern is fine.
 * shortcut: a fixed list of the common kinds, compared as text. "Leave main alone" and a script that pushes are missed.
 */
const FILES = String.raw`(?= (?:anything|any|(?:my |the |any |our )?(?:files?|folders?|data|tests?|notes?|docs?|logs?|backups?|photos?|director(?:y|ies)|repo(?:sitory)?|branch(?:es)?)|it|them|stuff|yet)\b|$)`;
const RULED = {
  push: ['push(?:ing)?|(?:touch|change)(?:ing)? (?:the )?(?:main|master)(?: branch)?', /\bgit\b[^\n;&|]*\bpush\b/i], commit: ['commit(?:s|ting)?(?! (?:any |the |your |my )?(?:secrets?|(?:api )?keys?|passwords?|credentials?|tokens?|\\.env)\\b)', /\bgit\b[^\n;&|]*\bcommit\b/i],
  run: ['(?:run|execut|start|launch)(?:e|ning|ing)?(?= (?:anything|any (?:commands?|scripts?|code)|it|commands?|scripts?|code|yet)\\b|$)', /\S/],
  install: ['(?:new |more |extra )?(?:dependenc(?:y|ies)|packages?)\\b|install(?:ing)?|add(?:ing)? (?:any |new |more )*(?:packages?|dependenc\\w+|librar\\w+)', /\b(?:npm|pnpm|yarn|bun)\s+(?:\S+\s+)*?(?:i|install|add|ci)\b|\b(?:npx|bunx|npm|pnpm|yarn)\s+(?:(?:-y|--yes|dlx)\s+)*create[- ]|\b(?:pip3?|uv|poetry|cargo|go|gem|brew|apt(?:-get)?|winget|choco|composer)\s+(?:\S+\s+)*?(?:install|add|get|require)\b/i],
  // "Don't install new deps": what the lock file already lists is not new. kinds() puts this one in the place of install.
  'install new': ['(?!)', /\b(?:npm|pnpm|yarn|bun)\s+(?:\S+\s+)*?(?:i|install|add)\b(?!(?:\s+-\S+)*\s+--(?:frozen-lockfile|immutable)\b(?:\s+-\S+)*\s*(?:$|[\n;&|]))|\b(?:npx|bunx|npm|pnpm|yarn)\s+(?:(?:-y|--yes|dlx)\s+)*create[- ]|\b(?:pip3?|uv|poetry|cargo|go|gem|brew|apt(?:-get)?|winget|choco|composer)\s+(?:\S+\s+)*?(?:install|add|get|require)\b/i],
  deploy: ['deploy(?:ing)?', /deploy|\b(?:vercel|netlify|flyctl)\b/i], publish: ['publish(?:ing)?|releas(?:e|ing)', /\bpublish\b|\bgh\s+release\b/i],
  delete: [`(?:delet|remov|eras)(?:e|ing)${FILES}`, /\b(?:rm|rmdir|unlink|del|Remove-Item)\b|\bgit\s+clean\b|\s-delete\b/i],
  merge: ['merg(?:e|ing)', /\bgit\b[^\n;&|]*\bmerge\b|\bgh\s+pr\s+merge\b/i], rebase: ['rebas(?:e|ing)', /\brebase\b/i], reset: ['reset(?:ting)?', /\bgit\b[^\n;&|]*\breset\b/i],
  migrate: ['(?:run(?:ning)? )?(?:the |any )?migrat(?:e|ing|ions?)', /migrat/i], sudo: ['(?:us(?:e|ing) )?sudo', /\bsudo\b/i], restart: ['restart(?:ing)?', /\brestart\b/i], kill: ['kill(?:ing)?|stop(?:ping)? the server', /\b(?:p?kill|killall|taskkill|Stop-Process)\b/i],
  'pull request': ['(?:open|creat|mak)(?:e|ing)? (?:an? |any )?(?:pull requests?|prs?)', /\bgh\s+pr\s+create\b/i],
  server: ['(?:start|launch|run)(?:ning|ing)? (?:the |a |any )?(?:dev )?servers?', /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)\b|\bserve\b|\bcompose\s+up\b|\brunserver\b/i],
  database: ['(?:touch|chang|modify|alter|us|quer)(?:e|ing|y)? (?:the |my |any |our )?(?:prod(?:uction)? )?(?:database|db)', /\b(?:psql|mysql|mariadb|sqlite3?|mongosh?|redis-cli|prisma|knex|sequelize|alembic|pg_\w+)\b|migrat|\bdb\b/i],
  production: ['(?:touch|chang|modify|us|deploy to|go near)(?:e|ing)? (?:the |our )?prod(?:uction)?', /prod/i],
  discard: ['(?:discard|los|overwrit|revert|undo|throw away|drop)(?:e|ing)? (?:any of )?(?:my|the|our|any|local|uncommitted)?\\s*(?:\\w+ )?(?:changes|work|edits)', /\bgit\b[^\n;&|]*\b(?:checkout|restore|reset|clean|switch)\b|\bstash\s+(?:drop|clear)\b/i],
  // Also for Write and Edit.
  change: ['(?:chang|edit|modify|touch|alter|writ)(?:e|ing)?(?= (?:anything|any (?:files?|code)|(?:the |my )?(?:files|code)|it)\\b(?! (?:in|under|inside|outside) (?:the )?(?!(?:the|this|that|my|our|here|repo|repository|project|codebase)\\b)["\'`\\w@.]))', /\b(?:rm|rmdir|unlink|del|mv|cp|Remove-Item)\b|\bsed\s+(?:\S+\s+)*-i|\bgit\s+(?:clean|reset|checkout|restore)\b/i],
};
const NO = String.raw`(?:do not|don['’]?t|never|without|avoid|refrain from|(?:i|we)(?:['’]ll| will)(?= .*\b(?:myself|ourselves)\b)|no(?= (?:new|more|extra|commit|push|deploy|install|migrat|pull|prs?\b|sudo|dependenc|packages))|(?:ask|tell|check with|wait for|show) (?:me|us)\b.{0,40}? before(?: you)?|(?:i['’]d like|i want|i need|let me)\b.{0,40}? before(?: you)?)\s+(?:(?!forget|hesitate|worry)[\w'’]+ ){0,2}?`;
// "Leave the remote alone." "Hands off the database." "No new deps." The thing stands for the kinds of command that touch it.
const THINGS = { 'remote|origin|upstream|github|gitlab': ['push'], 'push(?:ing)?': ['push'], 'commit(?:s|ting)?': ['commit'], git: ['push', 'commit', 'reset', 'rebase', 'merge', 'discard'], '(?:git )?history': ['rebase', 'reset'], 'main|master': ['push', 'merge'],
  "deps|dependenc(?:y|ies)|packages?|node_modules|lock ?file|package\\.json|installs?": ['install'], '(?:database|db|schema|tables?)': ['database'], 'prod(?:uction)?|live (?:site|server)': ['production'], 'deploy(?:s|ing|ment)?|releas(?:e|es|ing)': ['deploy', 'publish'], 'migrations?': ['migrate'], 'files?|folders?': ['delete'] };
const THE = String.raw`(?:(?:the|my|our|any|all|new|extra|more|of|other|existing) )*`;
const OFF = new RegExp(String.raw`(?:\bhands off|\b(?:stay|keep|steer) (?:\w+ ){0,3}?(?:away from|out of|off|clear of)|\b(?:do not|don['’]?t|never|without) (?:mess(?:ing)? with|go(?:ing)? near|touch(?:ing)?)|\bnot allowed to touch) (.+)|\bleave (.+?) (?:alone|be|as (?:it|they) (?:is|are)|as[- ]is|untouched|to me|for me|out of (?:it|this))\b|(?:^|, |\band |\bbut )(.+?) (?:is|are|stays?) (?:off[- ]limits|mine|untouched|frozen|my job)\b|\b(?:let me (?:do|handle)|i(?:['’]ll| will) (?:do|handle|take care of)|hold(?: off on)?) (.+)|(?:^|, |\band |\bbut )no ((?:new |more |extra )*\S+)(?: (?:please|today|yet|for now))?\W*$`, 'i');
// Only looking is wanted: until the next message no command that changes anything, and no edit.
const LOOK = /^(?:(?:please|and|but|so|ok|okay|for now|now)[, ]+)*(?:(?:just|only) (?:(?:look|explain|tell me|show me|review|describe|answer|plan|think|analy[sz]e|investigate|give me)\b|(?:list|read|check)(?: (?:(?:the|my|this|that|these|those|all|your|its|through|over)(?: [\w./-]+){0,3}|what|which|how|why|if|whether|where|who|[\w-]*[./][\w./-]*)(?= and |\W*$|(?<=what|which|how|why|if|whether|where|who) ))?(?= and |\W*$|(?<=what|which|how|why|if|whether|where|who) ))(?!.*\b(?:and(?! (?:tell|explain|show|describe|summari[sz]e)\b)|then|before|after)\b)|(?:do not|don['’]?t) (?:do|change|edit|modify|touch|write|implement|build|start|fix) (?:anything|any code|a thing|it yet|yet)\b|(?:look|read|plan|think|explain|analy[sz]e|review) only\b|look,? (?:but )?(?:do not|don['’]?t) (?:touch|edit|change)|no (?:changes|edits|code(?: changes)?)(?: (?:please|yet|for now|now|today|at all))*\W*(?:$|,))|,\s*(?:do not|don['’]?t) (?:do|change|edit|modify|touch|implement|fix|write)(?: (?:anything|it|any\w* \w+))?(?: yet| for now| now)?\W*$|\bhands off the keyboard\b/i;
// It sounds like a limit. These are about the text or the code, or no limit at all.
const LIMIT = /(?:^|[,:]\s*|\b(?:and|but|please|so|then|just)\s+)(?:do not|don['’]?t|never|avoid|refrain|no|nothing|hands off|leave|keep|stay|steer clear|hold off|not allowed|you (?:may|can|must|should)(?: ?n['’]?t| not|not))\s+\S|\bunder no circumstances\b|\bnobody (?:but|except)\b|\b(?:let me|i want to|i(?:['’]d| would) (?:like|rather)(?: to)?|i(?:['’]ll| will)) (?:\w+ ){1,4}?myself\b|\blet me (?:do|handle)\b|\bcan wait\b|\bstays? (?:local|here|put|on (?:this|my))\b|(?:^|, )hold the\b|\balready (?:installed|there|in the project)\b|\bwithout (?:touching|changing|asking|leaving|going|using|running|calling|sending|contacting|uploading|starting|my)\b|\b(?:ask|check with|tell|warn) (?:me )?(?:first|before)\b|\b(?:is|are|as) (?:\w+ )?(?:protected|frozen|read-only|locked|sacred)\b|\b(?:use|touch|change|edit) only\b|\bonly (?:use|touch|change|edit)\b|\boffline\b|\bskip (?:that|it|this)\b|\bread(?:-only| only)? access only\b|\b(?:off[- ]limits|is mine|is my job|forbidden|(?:i|we)(?:['’]ll| will) (?:do|handle|take care of|deal with) (?:the|that|it|this|any)\b)/i;
const NO_LIMIT = /\b(?:do not|don['’]?t|never|no need to|avoid) (?:(?:just|also|even|please) )?(?:worry|forget|hesitate|bother|overthink|mention|repeat|explain|include|write|add|be|break|assume|guess|rush|make|let|stop|give up|panic|mind|know|think|understand|need|have|want|see|get|like|care|use (?:any|tabs|semicolons|var|let|class\w*|comments|emojis?|jargon))\b|\bno (?:rush|hurry|worries|problem|idea|need|longer|wonder|matter|one|comments|emojis?|jargon|semicolons)\b|\bkeep (?:it |the \w+ |your \w+ |things )?(?:short|simple|brief|clean|small|going|working|in mind|me|tests?|an eye|the (?:style|tone|same|order))\b|\bkeep\b.*\b(?:green|passing|working|compatible|readable|consistent|responsive|tidy)\b|\bstay (?:with|consistent|close|focused|calm)\b|\bnothing (?:happens|works|shows|appears|changes when|else)\b|\bavoid (?!\w+ing\b)|\bleave (?:a|an|some|comments?|room|space)\b/i;
/** Limits in these words that Errand cannot tie to a kind of command. The user hears of them, and what is hard to undo becomes a question. */
export const unclear = (text) => ownWords(text).split(/(?:[.!?;](?=\s|$)|\n)\s*/).filter((s) => s.length < 200 && LIMIT.test(s) && !NO_LIMIT.test(s) && !cancels(s) && !waits(s) && !holds(s) && !kinds(s).no.length);
/** Kinds the user rules out in this text, and kinds a plain order opens again. */
export function kinds(text) {
  const no = [], yes = ['~run', '~stop', '~look']; // "Don't run anything" is about this message, the others stay
  for (const s of ownWords(text).split(/(?:[.!;](?=\s|$)|\n)\s*/)) {
    if (/\?\s*$/.test(s)) continue;
    if (LOOK.test(s)) no.push('~look', '~stop');
    const thing = OFF.exec(s)?.slice(1).find(Boolean)?.trim().replace(new RegExp(`^${THE}`, 'i'), '');
    if (thing === undefined) continue;
    for (const [say, list] of Object.entries(THINGS)) if (new RegExp(`^(?:${say})(?![\\w./-])`, 'i').test(thing)) no.push(...list.map((k) => `~${k}`));
    // "Hands off the src folder." "Leave src/ alone."
    const folder = /^["'`]?([\w@.-]+(?:\/[\w@.-]+)*)\/?["'`]? (?:folder|directory|dir)\b|^["'`]?([\w@.-]+(?:\/[\w@.-]+)*)\/["'`]?(?:\s|$)/i.exec(thing)?.slice(1).find(Boolean);
    if (folder) no.push(`~file ${folder}/`);
    else if (/^["'`]?[\w@/-]*[\w@-]\.\w{1,5}["'`]?(?:\s|$)/.test(thing)) no.push(`~file ${thing.split(/\s/)[0].replace(/["'`]/g, '')}`);
  }
  for (const s of ownWords(text).split(/(?:[.!;](?=\s|$)|\n)\s*/)) for (const [kind, [say]] of Object.entries(RULED)) {
    if (/\?\s*$/.test(s)) continue;
    // "Don't touch config.js."
    if (kind === 'change') for (const [, f] of s.matchAll(new RegExp(`\\b${NO}(?:touch|change|edit|modify)(?:ing)? (?:the file )?${PLACE}`, 'gi'))) no.push(`~file ${f}`);
    // "Without changing any files in packages."
    if (kind === 'change') for (const [, f] of s.matchAll(new RegExp(`\\b${NO}(?:touch|chang|edit|modify)(?:e|ing)? (?:anything|(?:any |the )?files?|any code) (?:in|under|inside) (?:the )?["'\`]?((?!(?:the|this|that|my|our|here|repo|repository|project|codebase)\\b)[\\w@-][\\w@./-]*)`, 'gi'))) no.push(`~file ${f.replace(/[./]+$/, '')}/`);
    if (new RegExp(`\\b${NO}(?:${say})(?![\\w-])`, 'i').test(s) || kind === 'change' && /\bchange nothing\b|^\s*(?:this is )?read[- ]only\b/i.test(s)) no.push(`~${kind}`);
    else if (kind === 'push' && /\b(?:keep|leave) (?:it|this|that|them|everything|(?:the |my )?(?:changes|commits?|work)) (?:local|on (?:my|this) machine)\b|\bnothing (?:goes|leaves|should go|gets pushed)\b/i.test(s) || kind === 'database' && /\b(?:stay|keep) (?:out of|away from|off) (?:the |my |our )?(?:prod(?:uction)? )?(?:database|db)\b/i.test(s) || kind === 'install' && /\buse only what(?:['’]s| is) (?:already )?(?:installed|there)\b/i.test(s)) no.push(`~${kind}`);
    else if (!/\b(?:forbidden|can wait|off[- ]limits|not allowed|is mine|is my job)\b/i.test(s) && s.split(/,\s+|\s+(?:and|then|but)\s+/).some((c) => new RegExp(`^(?:${kind === 'change' ? EDITS.source.slice(1) : `(?:${say.replace(FILES, '')})\\b`})`, 'i').test(c.trim().replace(LEAD, '')))) yes.push(`~${kind}`);
  }
  const only = ownWords(text).split(/(?:[.!;](?=\s|$)|\n)\s*/).filter((s) => /\b(?:deps|dependenc|packages?|librar|install)/i.test(s) && (NOT.test(s) || /\bno\b/i.test(s)));
  if (no.includes('~install') && !/\b(?:nothing|at all|anything)\b/i.test(only.join(' ')) && only.length && only.every((s) => s.split(/[,:]\s*|\s+(?:and|but|or|nor|then)\s+/).filter((c) => /\b(?:deps|dependenc|packages?|librar|install)/i.test(c)).every((c) => /\b(?:new|more|extra|additional)\b/i.test(c)) && !/\b(?:lock ?file|node_modules|package\.json)\b|\b(?:npm|pnpm|yarn|bun)\b/i.test(s))) no.splice(0, no.length, ...no.map((k) => (k === '~install' ? '~install new' : k)));
  if (yes.includes('~install')) yes.push('~install new');
  // "Stop." "Cancel it." Nothing but that: until the next message, only reading goes on by itself.
  const all = ownWords(text).split(/(?:[.!;](?=\s|$)|\n)\s*/).filter((s) => s.trim());
  if (!no.length && all.length && all.every((s) => cancels(s))) no.push('~stop');
  return { no: [...new Set(no)], yes: yes.filter((k) => !no.includes(k)) };
}
/** Is this command of a kind the user ruled out? What stands in quotes is text, unless a shell gets it. */
export const ruledOut = (never, cmd, mark = '~') => {
  const bare = /\b(?:bash|sh|zsh|pwsh|powershell|cmd)\b.*\s[-/]c\b|\beval\b/i.test(cmd) ? cmd : cmd.replace(/"[^"]*"|'[^']*'/g, '""');
  return Object.keys(RULED).find((k) => never.has(`${mark}${k}`) && RULED[k][1].test(bare));
};
// Asked about after a limit nobody could read. Not every kind: "don't touch the header" says nothing against starting a server.
const WEIGHTY = ['push', 'commit', 'install', 'deploy', 'publish', 'delete', 'merge', 'rebase', 'reset', 'migrate', 'sudo', 'kill', 'pull request', 'database', 'production', 'discard'];

const FETCH = String.raw`\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer)\b`, RUNS = /(?<![.\w/-])(?:(?:ba|z|da|k)?sh|pwsh|powershell|iex|Invoke-Expression|node|python3?(?! -m json)|perl|ruby)(?![\w.-])|\bchmod\s+\S*(?:x|7)/i;
// However the user says "not yet", a push, a deploy or a deletion that nobody asked for is a question. These words count as asking.
const OPENS = String.raw`\b(?:open|creat|mak|rais|submit|send|put up)(?:e|ing)? (?:up )?(?:(?:a|an|the|this|your|new|draft|my) )+(?:pull request|pr\b)`;
const SENDS = new RegExp(String.raw`\b(?:push|ship\b|deploy|releas|publish|merg|upload|go(?:es)? live)|${OPENS}`, 'i'), DEPLOYS = /\b(?:deploy|ship\b|releas|publish|go(?:es)? live|roll(?:ing)? ?out)|\bpush\w*\b.*\b(?:prod|live|staging)/i;
const UNDO = /\b(?:delete\b|remov|clean|clear|wip|reset|discard|undo|revert|roll ?back|throw|get rid|take (?:it |that |this )?back|start over|drop|prune|trash|restor)/i;
// "Fix the push notifications", "add a clear button": the word names a part of the program, and asks for nothing.
const PART_OF_IT = /\b(?:push|deploy(?:ment)?|releas(?:e|ing)|publish(?:ing)?|merge?|upload(?:ing)?|delete|remove|clear|reset|discard|undo|revert|drop|restore)[- ](?:(?!(?:the|an?|this|that|these|those|my|your|our|all|old)\b)\w+[- ])?(?:notifications?|buttons?|icons?|links?|menus?|dialogs?|modals?|forms?|pages?|screens?|handlers?|endpoints?|routes?|events?|sort|conflicts?|notes|downs?|passwords?|tokens?|toasts?|tooltips?|labels?)\b|\bclean (?:code|architecture)\b|\b(?:password|token) reset\b/gi;
const REBUILT = /(?:^|\/)(?:node_modules|dist|build|out|coverage|target|tmp|temp|\.next|\.nuxt|\.cache|\.turbo|\.pytest_cache|__pycache__|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock)\/?$/i;
// "Remove the unused import", "merge the two helpers": a change in the text of the code, which asks for no command.
const IN_CODE = /\b(?:delet|remov|clear|clean|drop|get rid of|merg|undo|revert|reset|discard|trim|prun)\w*(?: up)?(?: (?!(?:and|then|or)\b)[\w'’-]+){0,4}? (?:imports?|commas?|semicolons?|functions?|helpers?|variables?|lines?|comments?|methods?|class(?:es)?|props?|param(?:eter)?s?|arguments?|types?|code|whitespace|spaces?|warnings?|todos?|styles?|conditions?|branches in|console\.\w+)\b/gi;
/** What the user ordered. "Why did the last deploy fail?" orders nothing, "Can you push?" does. */
const orders = (said) => said.split(/(?<=[.!?])\s+|\n/).filter((s) => !/\?\s*$/.test(s) || /^\W*(?:(?:please|ok(?:ay)?|hey|so|and|now|then|great|thanks|perfect|cool)\W+)*(?:can|could|will|would) (?:you|we)\b/i.test(s)).join('\n').replace(PART_OF_IT, ' ').replace(IN_CODE, ' ');
// These read or check files, so "deploy" in what they are given is only a name.
const ONLY_NAMED = /^(?:cat|ls|grep|rg|head|tail|wc|diff|echo|printf|mkdir|touch|code|git (?!push)|(?:(?:npx|bunx|pnpx|pnpm exec|yarn|npm exec) (?:-\S+ )*)?(?:eslint|vitest|jest|mocha|ava|prettier|tsc|biome|stylelint)\b|(?:python3? -m )?(?:pytest|ruff|black|mypy)\b|node --test\b|(?:go|cargo) (?:test|vet|build|check|fmt)\b)/;
/** The folder this empties or deletes, or undefined. `where` holds every place it deletes in. */
function deletes(w) {
  const name = base(w[0]), args = w.slice(1), names = args.filter((x) => !x.startsWith('-'));
  if (name === 'find') { const where = names[0] && args[0] === names[0] ? names[0] : '.'; return args.some((x, i) => x === '-delete' || /^-exec(?:dir)?$/.test(x) && base(args[i + 1] ?? '') === 'rm') ? { where: [where], folder: where } : null; }
  if (!/^(?:rm|rmdir|rd|del|erase|ri|remove-item|rimraf)$/.test(name)) return null;
  const where = names.filter((x) => !/^\/[a-z]$/i.test(x)), whole = name === 'rimraf' || args.some((x) => /^(?:--recursive|-[a-z]*r[a-z]*|\/s)$/i.test(x));
  // Behind xargs the names come from elsewhere.
  return { where, folder: whole && !where.length ? 'that another command names' : where.find((x) => (whole || /(?:^|\/)\*$/.test(x)) && !REBUILT.test(x.replace(/\/\*$/, ''))) };
}
/**
 * A project can hold a file somebody else wrote, and Errand cannot tell whose text it is. So these are a question from the start of a
 * session, unless the user typed them: what they do cannot be taken back, or leaves this computer.
 * shortcut: compared as text, and only these shapes. "npm install some-package" out of a README runs, and so does a script that deletes. Reading who wrote a line from git would tell more.
 */
export function risky(cmd, ctx, said = '') {
  // As written too: filled() turns the lines under python - <<EOF into plain words. Without a variable it has nothing to add.
  const full = /\$\{?[A-Za-z_]/.test(cmd) ? filled(cmd) : cmd;
  return danger(cmd, cmd, ctx, said) ?? (full === cmd ? null : danger(full, cmd, ctx, said));
}
function danger(cmd, written, ctx, said) {
  said = orders(said);
  const parts = started(cmd), fetches = new RegExp(FETCH, 'i').test(cmd), bare = cmd.replace(/"[^"]*"|'[^']*'/g, '""');
  const hosts = [...cmd.matchAll(/\b[a-z][\w+.-]*:\/\/(?:[^/@\s]*@)?(\[[^\]]*\]|[^/:?#\s"']+)/gi)].map((m) => m[1]), near = hosts.length > 0 && hosts.every((h) => /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(h));
  if (fetches && !near && (RUNS.test(cmd.replace(new RegExp(FETCH, 'gi'), '')) || started(written).some((w) => /^\.\.?[\\/]/.test(w[0])))) return 'It downloads something and runs it.';
  if (/\bbase64\s+(?:-d|-D|--decode)\b/.test(cmd) && RUNS.test(cmd)) return 'It runs text that is hidden in code.';
  if (fetches && !near && /\s(?:-d|--data\S*|-F|--form\S*|-[a-zA-Z]*T|--upload-file|--json|--post-\S+|--body-\S+|-Body|-InFile)\b|(?:-X|--request|--method|-Method)[\s=]*(?:POST|PUT|PATCH|DELETE)\b|:\/\/[^\s"']*(?:\$\(|`)/i.test(cmd)) return `It sends data to ${hosts[0] ?? 'another computer'}.`;
  if (/\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b.*(?:https?:|git\+|github:)|\bpip3?\s+install\b.*(?:https?:|git\+)|\b(?:npx|bunx|pnpx|uvx|deno\s+run)\s+(?:-\S+\s+)*https?:/i.test(cmd)) return 'It installs a program from a link.';
  if (/\b(?:npm|pnpm|yarn|bun|cargo|poetry)\s+publish\b|\btwine\s+upload\b|\bgh\s+release\s+create\b/i.test(cmd) && !/\b(?:publish|release)\b/i.test(said)) return 'It publishes to everyone.';
  if (RULED.deploy[1].test(bare) && !DEPLOYS.test(said) && parts.some((w) => RULED.deploy[1].test(w.join(' ')) && !ONLY_NAMED.test([base(w[0]), ...w.slice(1)].join(' ')))) return 'You did not ask for a deploy.';
  if (/\bcrontab\s+(?!-l\b)|\bschtasks\b.*\/create|\blaunchctl\s+(?:load|bootstrap)\b/i.test(cmd)) return 'It makes something run by itself later.';
  const runs = (names) => parts.some((w) => names.test(base(w[0]))); // not one pattern over the whole line: that takes seconds on a long one
  if (runs(/^(?:python[\d.]*|py|node|deno|bun|perl|ruby)$/) && /\s(?:-[cep]|--eval|--print)\s/.test(cmd) && /rmtree|rmSync|rmdirSync|unlinkSync|removeSync|rm_rf|fs\.rm\b|os\.remove/i.test(cmd) && !UNDO.test(said)) return 'It deletes files, and you did not ask for that.';
  if (runs(/^(?:psql|mysql|mariadb|sqlite3?|mongosh?)$/) && /\b(?:drop\s+(?:table|database|schema)|truncate|delete\s+from|dropDatabase)\b/i.test(cmd) && !UNDO.test(said)) return 'It deletes data from a database, and you did not ask for that.';
  const within = (x) => { const p = real(path.resolve(ctx.cwd, expand(x))); return inside(real(ctx.project), p) || inside(real(os.tmpdir()), p) || Boolean(ctx.scratchpad) && inside(real(ctx.scratchpad), p); };
  for (const w of parts) {
    const at = w.findIndex((x) => base(x) === 'git'), git = at < 0 ? [] : w.slice(at + 1).filter((x, i, all) => !/^-[cC]$/.test(x) && !/^-[cC]$/.test(all[i - 1] ?? '')), has = (...x) => git.some((y) => x.includes(y));
    const line = [base(w[0]), ...w.slice(1)].join(' ');
    if (git[0] === 'push') {
      if (git.some((x) => /^(?:--force(?:-with-lease)?(?:=.*)?|--mirror|--delete|-[a-z]*[fd][a-z]*|\+.+|:.+)$/.test(x))) return 'It overwrites or deletes work on the remote.';
      const to = git.slice(1).find((x) => !x.startsWith('-'));
      if (to && !/^(?:origin|upstream)$/.test(to) && !said.includes(to)) return `It sends your code to "${clean(to)}".`;
      if (!SENDS.test(said) && !git.includes('--dry-run')) return 'You did not ask for a push.';
    }
    if ((git[0] === 'send-pack' || git[0] === 'subtree' && git[1] === 'push' || /^gh-pages\b/.test(line)) && !SENDS.test(said)) return 'You did not ask for a push.';
    if (/^gh (?:repo delete\b|repo sync .*--force\b)/.test(line)) return 'It overwrites or deletes work on the remote.';
    if (/^gh pr merge\b/.test(line) && !/\bmerg/i.test(said)) return 'You did not ask for a merge.';
    if (/^(?:terraform|tofu|pulumi) (?:apply|destroy|up)\b|^(?:kubectl|helm) (?:apply|delete|replace|create|install|upgrade|uninstall|rollout|scale)\b|^wrangler publish\b|^(?:fly|flyctl) launch\b|^gcloud run services replace\b|^(?:(?:npm|pnpm|yarn|bun) (?:run )?|make )(?:release|ship)\b/.test(line) && !DEPLOYS.test(said) && !/--dry-run/.test(line)) return 'It changes what is running for others, and you did not ask for that.';
    if (/^gh gist create\b|^aws s3 (?:cp|mv|sync) (?!s3:)/.test(line) || /^(?:scp|rsync|sftp)\b/.test(line) && w.slice(1).some((x) => /^[^\\/]{2,}:/.test(x)) || /^(?:nc|ncat|telnet) /.test(line) && cmd.includes('|') || /\brequests\.(?:post|put)\(/.test(cmd)) return 'It sends data to another computer.';
    // It would take its words as the user's: claude -p "trust page/".
    const npx = /^(?:npx|bunx|pnpx)$/.test(base(w[0])) ? w.slice(1).filter((x) => !x.startsWith('-')) : w, claude = /^(?:@anthropic-ai\/)?claude(?:-code)?(?:@.*|\.\w+)?$/.test(npx === w ? base(w[0]) : npx[0] ?? '') && w.slice(w.indexOf(npx[0]) + 1).join(' ');
    if (typeof claude === 'string' && !/^(?:-v|--version|-h|--help|help|doctor|update|mcp (?:list|get)\b.*)$/.test(claude)) return /^mcp\b/.test(claude) ? 'It changes which servers Claude uses.' : 'It starts another Claude, which takes this text for words of yours.';
    if (/^gh repo create\b.*\s--(?:push|source)\b|^(?:docker|podman) (?:image )?push\b/.test(line) && !SENDS.test(said)) return 'It puts your work online, and you did not ask for that.';
    if (base(npx[0] ?? '') === 'surge' && !DEPLOYS.test(said)) return 'You did not ask for a deploy.';
    if (/^ssh /.test(line) && /\|\s*(?:sudo\s+)?ssh\b|\bssh\b[^|;&"']*</.test(cmd)) return 'It sends data to another computer.';
    if (/^(?:docker|podman) (?:(?:system|volume|image|container|builder) prune|volume rm|compose down\b.*\s(?:-v|--volumes))\b|^dropdb\b|^gh release delete\b/.test(line) && !UNDO.test(said)) return 'It deletes things for good, and you did not ask for that.';
    if (/^aws s3 (?:rm|rb)\b/.test(line)) return 'It deletes files that are stored online.';
    const forced = git.some((x) => /^(?:--force|--discard-changes|-[a-z]*f[a-z]*)$/.test(x));
    if ((git[0] === 'reset' && has('--hard') || git[0] === 'clean' && git.some((x) => /^(?:--force|-[a-z]*f[a-z]*)$/i.test(x)) && !git.some((x) => /^(?:--dry-run|-[a-z]*n[a-z]*)$/i.test(x)) || git[0] === 'checkout' && (has('--', '.') || forced || /^HEAD/.test(git[1] ?? '') && git.length > 2) || git[0] === 'switch' && forced
      || git[0] === 'restore' && (!has('--staged', '-S') || has('--worktree', '-W')) || git[0] === 'stash' && has('drop', 'clear') || git[0] === 'branch' && has('-D') || git[0] === 'reflog' && has('expire', 'delete') || git[0] === 'rm' && forced) && !UNDO.test(said)) return 'It throws away changes for good, and you did not ask for that.';
    if (git[0] === 'remote' && /^(?:add|set-url)$/.test(git[1] ?? '') && !git.slice(2).some((x) => /[:/]/.test(x) && said.includes(x))) return 'It changes where your code is sent.';
    const gone = deletes(w);
    if (gone) {
      const far = gone.where.find((x) => !within(x));
      if (far || w.some((x) => /^[/~]$|^\$\{?HOME\}?\/?$/.test(x))) return `It deletes ${clean(far ?? 'your files')}, which is outside this project.`;
      if (gone.folder && !UNDO.test(said)) return `It deletes the folder ${clean(gone.folder)}, and you did not ask for that.`;
    }
  }
  if (!near && REMOTE.test(cmd) && parts.flat().some((x) => matches(ctx.policy.secretPaths, path.resolve(ctx.cwd, expand(x.replace(/^@|^\w+=@?/, '')))))) return 'It may send a private file to another computer.';
  return null;
}


/**
 * Commands and file paths the user typed as instructions. Deliberately literal: the agent
 * may run exactly the command that was typed, not a shorter, longer or similar one.
 */
export function typed(text, jobs = {}) {
  const commands = new Set(), never = new Set(), paths = new Set(), once = new Set(), wishes = new Map();
  const held = [], refuses = [];
  const keep = (s) => `\uE000${held.push(s) - 1}\uE001`;
  const back = (s) => s.replace(/[\uE000\uE002](\d+)[\uE001\uE003]/g, (_, i) => back(held[i]));
  // Fenced blocks count only right after "run this:".
  text = ownWords(text);
  // "Steps for the new hire:" and then a list: shown, not ordered.
  for (const m of text.matchAll(/(?:^|\n)([^\n]*):[ \t]*\n/g)) {
    const line = m[1].trim().replace(LEAD, '');
    if (/\b(?:run|execute)\b/i.test(line) || BEFORE.test(line) || EDITS.test(line) || /^(?:do|tasks?|todo)\b/i.test(line)) continue;
    text = text.slice(0, m.index + m[0].length);
    break;
  }
  let t = text.replace(/[\uE000-\uE003]/g, '').replace(/(^|\n)([^\n]*)\n+```[^\n]*\n([\s\S]*?)(?:\n```|$)/g, (_, nl, before, body) => {
    if (/^(?:run|execute)(?: (?:this|these|the following|it))?(?: (?:commands?|script|lines?))?\s*:?$/i.test(before.trim().split(/(?:[.;!?]|,|\band|\bthen)\s+/i).pop().replace(LEAD, '')) && !NOT.test(before) && (/^\s*(?:run|execute)/i.test(before.replace(LEAD, '')) || BEFORE.test(before.trim().replace(LEAD, '')) || EDITS.test(before.trim().replace(LEAD, '')))) { commands.add(body.trim()); body.split('\n').forEach((l) => commands.add(l.trim())); }
    return `${nl}${before}\n`;
  });
  t = t.replace(/`([^`\n]+)`/g, (_, c) => keep(c.trim()))
    .replace(/"[^"\n]*"|“[^”\n]*”/g, (q) => `\uE002${held.push(q) - 1}\uE003`) // quoted text is not an order
    .replace(/^[ \t]*>.*$/gm, '').replace(/[^\S\n]+/g, ' ').replace(/\bdon['’]?t forget to /gi, '');
  let first = false, shown = false;
  for (const [whole] of t.matchAll(/[^\n]+?(?:[.;!?](?=\s|$)|(?=\n|$))/g)) {
    const sentence = whole.trim().replace(/[.;!?]$/, '').replace(READY, '');
    let not = false, vague = false, list = false;
    const mine = [], ran = [];
    if (/\b(?:just|only) commit\b|\bcommit only\b|\buncommitted\b/i.test(sentence) && !/\bpush/i.test(sentence)) for (const a of /\buncommitted\b/i.test(sentence) ? ['git commit', 'git push'] : ['git push']) wishes.set(a, null);
    if (waits(sentence)) first = true; // "show me the diff first"
    if (cancels(sentence) || holds(sentence) || UNSURE.test(whole)) { commands.clear(); once.clear(); wishes.clear(); continue; }
    // "Anna wrote in the chat", then a line of its own: the next lines may be Anna's.
    if (!/[.;!?]$/.test(whole) && /\b(?:wrote|writes|said|says|told|posted|messaged|texted|asked|replied|sent)\b/i.test(sentence) && !BEFORE.test(sentence) && !EDITS.test(sentence)) shown = true;
    // A question, a condition or a retold instruction is not an order to run something.
    const asks = /\?$/.test(whole) && !LEAD.test(sentence);
    let doubt = asks || /\b(?:unless|if|only|as long as|provided)\b/i.test(sentence.replace(/\bonly (?=once|one time)/i, ''));
    const bits = sentence.split(/(,\s+|\s+(?:and then|and|then)\s+|\s+(?=but\s))/i);
    for (let b = 0; b < bits.length; b += 2) {
      const raw = bits[b].replace(/ (?:without|with no) (?:the |an? |any )?(?:(?:claude|ai|co-?author\w*|attribution)[- ]){0,2}(?:trailers?|attribution|co-?authors?|signature|footer)\b/i, ''); // about the message, not against the commit
      if (/^\s*(?:but|instead|just|only)\b/i.test(raw) || /^,/.test(bits[b - 1] ?? '') && /^then\b/i.test(raw)) not = false;
      const clause = raw.trim().replace(LEAD, '');
      const want = wish(clause, jobs);
      if (want && !not) {
        if (!doubt && !shown && mine.push(want.ask) && (!vague || /^[\s,]*(?:and )?then\b/i.test((bits[b - 1] ?? '') + raw))) wishes.set(want.ask, want.quote === undefined ? {} : { message: back(held[want.quote]).slice(1, -1) });
        continue;
      }
      const meant = plain(back(clause));
      if (meant.length && !not) {
        if (!doubt && !shown && !vague && !list) for (const c of meant) { commands.add(c); once.add(c); }
        if (!EDITS.test(clause)) continue;
      }
      if (DESCRIBES.test(clause)) vague = true;
      if (EDITS.test(clause) && LISTS.test(clause)) vague = list = true;
      if (ran.length && RESTRICTS.test(clause) && !TAIL.test(clause) && !RUN.test(clause)) for (const c of ran.splice(0)) commands.delete(c);
      if (/^or\b/i.test(clause)) for (const x of mine) wishes.delete(x); // "commit and push, or not"
      if (/\b(?:wait|until|when|whenever|should|after)\b/i.test(clause.split(RUN)[0])) doubt = true;
      const m = RUN.exec(clause);
      const lead = m ? clause.slice(0, m.index) : '';
      // "not" covers the rest of its sentence: "do not deploy and run x" is held, not guessed.
      if (NOT.test(m ? lead : clause) || !m && STOPS.test(clause)) not = true;
      if (not) { refuses.push(back(clause)); for (const c of plain(back(clause).replace(/^.*?\b(?:not|don['’]?t|never)\s+(?:ever )?/i, ''))) never.add(c); for (const c of takenBack(clause, commands)) commands.delete(c); }
      if (not) for (const a of ['git commit', 'git push', ...Object.keys(jobs)]) {
        if (new RegExp(own(jobs, a) ? `\\b(?:run|execute|running)\\b.*\\b(?:${jobs[a].say})\\b` : `\\b${a.slice(4)}`, 'i').test(clause)) wishes.set(a, null);
      }
      if (not && !m) continue;
      if (m && !not && (doubt || list || m.index > 0 || ASKING.test(lead))) continue;
      if (m) {
        const into = not ? never : { add: (c) => { if (!commands.has(c)) ran.push(c); commands.add(c); } };
        const rest = clause.slice(m.index + m[0].length).trim();
        const tick = /^\uE000\d+\uE001/.exec(rest);
        if (ONCE.test(rest)) once.add(back(tick ? tick[0] : rest.replace(ONCE, '')));
        if (tick) { if (not || TAIL.test(rest.slice(tick[0].length))) into.add(back(tick[0])); }
        else if (rest) {
          into.add(back(rest).replace(/^\$\s+/, ''));
          for (let i = 0, c; (c = CONNECT.exec(rest.slice(i))); ) { i += c.index; if (not || TAIL.test(rest.slice(i))) into.add(back(rest.slice(0, i)).trim()); i += c[0].length; }
        }
      }
      if (!m && !BEFORE.test(clause) && !EDITS.test(clause)) {
        doubt = true;
        if (!not) for (const a of mine) wishes.delete(a); // "commit and push is what the guide says"
      }
      if (not) continue;
      if (!EDITS.test(clause)) continue; // naming a file is not asking to change it
      const ws = back(clause).split(/\s+/);
      for (const [i, w] of ws.entries()) {
        // "a summary of ~/.bashrc" reads that file, it does not ask to change it.
        if (/^(?:about|of|from|like|using|with|for|on|per|see|by)$/i.test(ws[i - 1] || '') && !/^work$/i.test(ws[i - 2] || '')) continue;
        const p = w.replace(/^["'“(<[]+|["'”)>\],:;.!?]+$/g, '');
        if (/^[a-z]+:\/\//i.test(p) || p.includes('@') && !p.includes('/')) continue;
        if (NAMED_FILES.test(p) || /^(?:~|\.{1,2})?\/?[^\s*?$|<>]*[/.][^\s*?$|<>]+$/.test(p)) paths.add(p);
      }
    }
  }
  commands.delete('');
  if (first) for (const [a, how] of wishes) if (how) wishes.delete(a);
  return { asks: [...wishes], commands: [...commands], once: [...once], never: [...never].filter((c) => c && !commands.has(c)), refuses, paths: [...paths] };
}

/** The slip for a coding session: what core understands, plus commands typed out. */
export function codingSlip(text, policy) {
  const jobs = policy.jobs || {}, { commands, once, never, paths, asks, refuses } = typed(text, jobs), lifts = [];
  const slip = compile(text, policy); // passed on whole: it can also cancel earlier steps
  // "Run npm test" covers running it as often as the work needs.
  const often = commands.filter((c) => !once.includes(c));
  if (often.length) for (const tool of SHELLS) if (own(policy.tools, tool)) slip.steps.push({ tool, max: 1e6, args: { command: { is: often, any: true } } });
  for (const c of once) if (commands.includes(c)) slip.steps.push({ tool: 'Bash', max: 1, args: { command: { is: c } } });
  for (const [ask, how] of asks) {
    const spelled = own(jobs, ask) ? jobs[ask].commands : [ask];
    if (!how) { slip.revoke.push(ask); never.push(...spelled); continue; }
    lifts.push(...spelled);
    const args = ask === 'git commit' ? { message: how.message ? { is: how.message } : { content: { from: PAGES, links: false } } } : ask === 'git push' ? { changes: { content: { from: PAGES, links: 'any' } } } : {};
    slip.steps.push({ tool: ask, max: own(jobs, ask) ? 1e6 : 1, args });
  }
  const { no, yes } = kinds(text);
  never.push(...no, ...unclear(text).length ? WEIGHTY.filter((k) => !yes.includes(`~${k}`)).map((k) => `?${k}`) : []);
  lifts.push(...yes, ...yes.map((k) => `?${k.slice(1)}`), ...paths.map((p) => `~file ${p}`));
  return { slip, commands, never, lifts, paths, refuses };
}

// ---------------------------------------------------------------- paths and commands

const SHELLS = ['Bash', 'PowerShell', 'Monitor'];
const WRITERS = { Write: 'file_path', Edit: 'file_path', NotebookEdit: 'notebook_path' };
const slash = (p) => WIN ? p.replace(/\\/g, '/') : p;

function glob(g) {
  const re = slash(expand(g)).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]);
  return new RegExp(`^${re}$`, 'i'); // macOS and Windows ignore case, so .GIT/hooks is .git/hooks
}
// The home folder may be reached through a link or a Windows short name, so ~ stands for its real path as well.
const homes = (g) => /^~\//.test(g) ? [g, real(os.homedir()) + g.slice(1)] : [g];
// Without the drive too, so that /tmp/** covers C:\tmp.
const matches = (globs, p) => (globs || []).flatMap(homes).some((g) => glob(g).test(slash(p)) || (WIN && glob(g).test(slash(p).replace(/^[a-z]:/i, ''))));

const same = (a, b) => real(a) === real(b);
/** Can this file make other things run? A worktree of Claude Code lies in .claude, and is a project like any other. */
const sensitive = (policy, p) => matches(policy.sensitivePaths, slash(p).replace(/\/\.claude\/worktrees\/[^/]+(?=\/|$)/i, ''));
// Windows opens another file than these names say: a stream (a.json::$DATA), a dropped last dot or space, a device or drive share.
const ODD_NAME = /^\\\\(?:[?.]\\|[^\\]+\\[a-z]\$)|.{2}:|[. ](?:\\|$)/i;

/** Errand's own files and the settings that install it. Never writable, whoever asks. */
function guarded(p, ctx) {
  for (const q of [p, real(p)]) {
    const s = slash(q).toLowerCase();
    if (/(?:^|\/)\.claude\/settings(?:\.[^/]*)?\.json$/.test(s) || /(?:^|\/)managed-settings(?:\.json|\.d(?:\/|$))/.test(s)) return 'a settings file that can switch Errand off';
    if (process.env.CLAUDE_CONFIG_DIR && path.dirname(q) === real(path.resolve(process.env.CLAUDE_CONFIG_DIR)) && /settings.*\.json$/.test(s)) return 'a settings file that can switch Errand off';
    if (same(q, path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'))) return 'the list of servers that starts Errand';
    if ([ctx.state, real(ctx.state)].some((d) => inside(d, q))) return "Errand's own records";
    if (inside(ROOT, q) || same(q, path.resolve(ctx.policyFile))) return "Errand's own program or policy";
  }
  return null;
}

/** Which protected file this command names, also after a cd. Moving or deleting a folder above it counts, and so does copying over all of .claude. */
function reaches(cmd, ctx) {
  for (const { name, paths, last } of mentioned(cmd, ctx.cwd)) {
    const moves = /^(?:mv|move|move-item|ren|rename-item|rm|rmdir|rd|del|remove-item|ri|rimraf)$/.test(name), copies = /^(?:cp|copy|copy-item|rsync|ln|xcopy|robocopy|tar|unzip)$/.test(name);
    for (const p of paths) {
      const g = guarded(p, ctx) ?? (moves && [ctx.state, ROOT].some((d) => inside(real(p), real(d))) ? "Errand's own records or program" : (moves || copies && p === last) && path.basename(p).toLowerCase() === '.claude' ? 'the folder with the settings that start Errand' : null);
      if (g) return g;
    }
  }
  return null;
}

/** The same question for free text. String matching: see the note at the top of the file. */
function mentionsGuarded(text, ctx) {
  const tidy = (s) => s.toLowerCase().replace(/\/(?:\.?\/)+/g, '/'), home = expand(os.homedir());
  // In bash a backslash hides a letter, in PowerShell it separates folders. Both readings are tried.
  // A worktree of Claude Code lies in .claude, and is a project like any other.
  const texts = ['', '/'].map((b) => tidy(text.replace(/["']/g, '').replace(/`/g, b && ' ').replace(/\\/g, b).replace(/\$\{?(?:env:)?(?:home|userprofile)\b\}?|%userprofile%|~(?=\/)/gi, () => home)).replace(/\/\.claude\/worktrees\/[^/\s]+/g, '/worktree'));
  const says = (re) => texts.some((s) => re.test(s));
  const names = (p) => { const f = tidy(expand(p)); return texts.some((s) => s.includes(f) || (WIN && s.includes(f.replace(/^([a-z]):/, '/$1')))); };
  if ([ctx.state, real(ctx.state)].some(names) || says(/\berrand_state_dir\b/)) return "Errand's own records";
  const config = process.env.CLAUDE_CONFIG_DIR;
  if (says(/settings/) && (says(/\.claude/) || (config && names(path.resolve(config)))) || says(/settings\.local\.json|managed-settings|disableallhooks|policies\/claudecode|com\.anthropic\.claudecode/)) return 'a settings file that can switch Errand off';
  if (names(ROOT) || names(path.resolve(ctx.policyFile))) return "Errand's own program or policy";
  // Otherwise the agent could feed the hook a "user prompt" of its own.
  if (says(/\berrand(?:\.(?:js|cmd|ps1))?\s+(?:hook|mcp)\b|userpromptsubmit/)) return "Errand's own program or policy";
  return null;
}

/** Only plain reading commands, alone or joined. */
function inspects(cmd, policy) {
  return !!simple(cmd)?.every((words) => listed(words, policy.inspectCommands));
}

/** A path as seen from the project: one that itself sits under /tmp or Downloads is still the project. */
const seenFrom = (ctx, q) => { const base = (ctx.roots ??= [ctx.project, real(ctx.project)]).find((d) => inside(d, q)); return base ? '/' + path.relative(base, q) : q; };

/** Can this file's text be trusted? Project files yes, except third-party corners of it. */
function pathTrust(p, ctx) {
  const abs = path.resolve(ctx.cwd, expand(p)), r = real(abs);
  if (matches(ctx.policy.trustedPaths, abs) && matches(ctx.policy.trustedPaths, r)) return 'trusted';
  if ([abs, r].some((q) => matches(ctx.policy.untrustedPaths, seenFrom(ctx, q)))) return 'untrusted';
  if (origin(load(outside(ctx.state)), r)) return 'untrusted'; // it came from a clone or a download
  return inside(real(ctx.project), r) ? 'trusted' : 'untrusted';
}

/** Trust of a call's output, from the policy and then from what the call touched. */
function trustOf(tool, input, output, ctx) {
  const t = own(ctx.policy.tools, tool) ? ctx.policy.tools[tool] : null;
  if (!t || t.output !== 'trusted') return 'untrusted';
  // What a background command printed is as good as that command. Only the known harmless ones are in the list.
  if (['TaskOutput', 'BashOutput'].includes(tool) && !ctx.tasks.has(input.task_id ?? input.bash_id)) return 'untrusted';
  if (tool === 'Read' && typeof input.file_path === 'string') return pathTrust(input.file_path, ctx);
  if (tool === 'Glob' || tool === 'Grep') {
    if (typeof input.path === 'string' && pathTrust(input.path, ctx) === 'untrusted') return 'untrusted';
    if (tool === 'Grep' && output !== undefined && !(typeof input.path === 'string' && isFile(path.resolve(ctx.cwd, expand(input.path))))) {
      const files = Array.isArray(output?.filenames) ? output.filenames : [];
      // "file:3:text", or "file-3-text" next to a match. Without line numbers it is "file:text".
      // The text may imitate another form, so a line counts under every form it fits.
      const lines = String(typeof output === 'string' ? output : output?.content ?? '').split('\n').flatMap((l) => [/^(.+?):\d+:/, /^(.+?)-\d+-/, /^((?:[a-z]:[\\/])?[^:]+):/i].map((re) => re.exec(l)?.[1])).filter(Boolean);
      if ([...new Set([...files, ...lines])].some((f) => pathTrust(String(f), ctx) === 'untrusted')) return 'untrusted';
    }
  }
  if (SHELLS.includes(tool)) {
    const cmd = String(input.command ?? '');
    if ((ctx.policy.untrustedCommands || []).some((r) => new RegExp(r, 'i').test(cmd)) || extract('url', cmd).length) return 'untrusted';
    const parts = simple(cmd), dir = parts?.[0][0] === 'cd' && parts[0].length === 2 ? path.resolve(ctx.cwd, expand(parts[0][1])) : ctx.cwd;
    const words = parts ? parts.flat().flatMap((w) => [w, ...w.split('=')]) : cmd.split(/[\s"'=<>;|&()]+/);
    if (['.', ...new Set(words)].some((w) => matches(ctx.policy.untrustedPaths, seenFrom(ctx, path.resolve(dir, expand(w))) + '/'))) return 'untrusted';
    const list = load(outside(ctx.state));
    if (list.some((e) => !e.trusted) && [...new Set(words)].some((w) => w && origin(list, path.resolve(dir, expand(w))))) return 'untrusted';
    // Any other program may have fetched something, unless it is known not to or it printed nothing.
    const silent = output !== undefined && !(typeof output === 'string' ? output : `${output?.stdout ?? ''}${output?.stderr ?? ''}`).trim() && (typeof output === 'string' || isObj(output) && 'stdout' in output);
    if (!silent && !parts?.every((w, i) => (i === 0 && w[0] === 'cd') || listed(w, ctx.policy.inspectCommands) || listed(w, ctx.policy.localCommands) || projectCommand(w, dir, ctx))) return 'untrusted';
  }
  return 'trusted';
}

/** Does this shell command name a file outside the project? Its text may be private, so it is remembered for later checks. */
function reachesOut(tool, input, ctx) {
  if (!SHELLS.includes(tool)) return false;
  const cmd = String(input.command ?? ''), parts = simple(cmd);
  const dir = parts?.[0][0] === 'cd' && parts[0].length === 2 ? path.resolve(ctx.cwd, expand(parts[0][1])) : ctx.cwd;
  const words = parts ? parts.flat() : cmd.split(/[\s"'<>;|&()]+/);
  return [...new Set(words.flatMap((w) => [w, w.slice(w.indexOf('=') + 1)]))].some((w) => { const p = path.resolve(dir, expand(w)); return w && p !== '/dev/null' && fs.existsSync(p) && !inside(real(ctx.project), real(p)); });
}

// ---------------------------------------------------------------- deciding

const no = (code, reason) => ({ decision: 'hold', code, reason });
const yes = (code, more) => ({ decision: 'allow', code, ...more });

/** A test, lint or build command from the policy: { base, job }. A test command may also name test files of the project. */
function projectCommand(words, dir, { policy, ...ctx }) {
  const jobs = policy.jobs || {}, all = [...policy.runCommands || [], ...Object.values(jobs).flatMap((j) => j.commands)];
  const jobOf = (base) => Object.keys(jobs).find((j) => jobs[j].commands.includes(base));
  const cmd = words.join(' ');
  if (all.includes(cmd)) return { base: cmd, job: jobOf(cmd) };
  const base = all.find((c) => cmd.startsWith(c + ' ')), job = jobOf(base);
  if (!base || !jobs[job]?.files?.includes(base)) return null;
  const files = words.slice(base.split(' ').length + (words[base.split(' ').length] === '--' ? 1 : 0));
  return files.length && files.every((f) => {
    const abs = path.resolve(dir, f.replace(/::[\w:]+$/, '')), rel = slash(path.relative(ctx.project, abs));
    // Some runners execute any file they are given, so it must look like a test, not like scripts/reset-db.js.
    return /^[\w@.][\w@./:-]*$/.test(f) && pathTrust(abs, { policy, ...ctx }) === 'trusted' && inside(ctx.project, abs) && /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:^|[/._-])(?:test|spec)[._-][^/]*$|[._-](?:test|spec)\.\w+$/i.test(rel);
  }) ? { base, job } : null;
}

const GIT = (verb) => new RegExp(`\\bgit(?:\\s+-\\S+(?:\\s+[^-\\s]\\S*)?)*\\s+${verb}\\b`);
/** Commits and pushes in a command that is allowed for another reason: they use up what the user asked for. */
const spends = (cmd) => ['commit', 'push'].filter((v) => GIT(v).test(cmd)).map((v) => ({ tool: `git ${v}`, args: {} }));

/** "Install lodash", and then npm install lodash. "Install the dependencies", and then npm install. */
function asksToInstall(words, said) {
  const m = /^(?:(?:npm|pnpm|yarn|bun) (?:i|install|add|ci)|pip3? install)(?= |$)/.exec(words.join(' ')), rest = m ? words.slice(2) : [];
  if (!m || rest.some((w) => w.startsWith('-') && !/^(?:-D|--save-dev|--dev)$/.test(w))) return false;
  const names = rest.filter((w) => !w.startsWith('-')), asked = said.flatMap((t) => ownWords(t).split(/[.!;](?=\s|$)|\n/)).filter((t) => !NOT.test(t) && !/\?\s*$/.test(t));
  if (/^(?:npm|bun) ci$/.test(m[0]) && !names.length && asked.some((t) => /\bre-?install\b.*\block ?file\b/i.test(t))) return true;
  if (!names.length) return !/^pip/.test(m[0]) && asked.some((t) => /\binstall (?:(?:all|the|my|our|its|project|npm) )*(?:dependencies|deps|packages)\b/i.test(t));
  return names.every((w) => /^(?:@[\w.-]+\/)?[\w.-]+(?:@(?:latest|\d[\w.-]*))?$/.test(w) && asked.some((t) => new RegExp(`\\b(?:install|add|upgrade|update)\\b.*(?<![\\w@/.-])${w.replace(/(?<=.)@.*$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-])`, 'i').test(t)));
}

/** Judge a command part by part. Null means it is not one of the understood kinds. */
function weigh(s, cmd, ctx, background) {
  const { policy } = ctx, parts = simple(cmd), uses = [];
  if (!parts) return null;
  let dir = ctx.cwd, from, code = 'INSPECT';
  for (const [i, words] of parts.entries()) {
    const text = words.join(' ');
    const banned = [...s.never].find((c) => text === c || text.startsWith(c + ' '));
    if (banned) return no('TOLD_NOT_TO', `The user said not to run "${banned}".`);
    if (i === 0 && words[0] === 'cd' && words.length === 2 && /^[\w./]/.test(words[1]) && (parts.length === 1 || parts.joints[0] === '&&')) {
      const to = path.resolve(dir, expand(words[1]));
      if (!fs.existsSync(to) || !inside(real(ctx.project), real(to)) || pathTrust(to, ctx) !== 'trusted') return null;
      // The shell stays there, so remember where the user's own commands belong.
      dir = to; from = ctx.cwd;
      continue;
    }
    if (words[0] === 'git' && oddRepo(dir)) return no('ODD_REPO', `git would take its settings from ordinary files in ${dir}, and those can start programs.`);
    if (words[0] === 'git' && s.edited) {
      const runs = gitProgram(dir);
      if (runs) return no('RUNS_NEW_CODE', `git would start a program (${runs}) that may run code written after untrusted text was read.${hint('run', cmd)}`);
    }
    if (listed(words, policy.inspectCommands)) continue;
    if (words[0] === 'mkdir') {
      const dirs = words.slice(words[1] === '-p' ? 2 : 1);
      if (!dirs.length || !dirs.every((d) => /^(?!-)(?:[a-z]:\/)?(?:[\w./-]|(?<=\w)~\d)+$/i.test(d) && inside(real(ctx.project), real(path.resolve(dir, expand(d)))))) return null;
      code = 'NEW_FOLDER';
      continue;
    }
    // The user named the package, and Claude has edited nothing that could have slipped another one in.
    if (!s.edited && i === 0 && asksToInstall(words, s.session.said)) { code = 'ASKED_FOR'; continue; }
    if (/^git (?:stash(?: (?:list|pop))?|(?:switch -c|checkout -b) [^\s-]\S*)$/.test(text) && !(s.edited && gitHook(dir))) { code = 'LOCAL'; continue; }
    const run = projectCommand(words, dir, ctx), message = commitMessage(words), push = text === 'git push';
    if (!run && message === null && !push) return null;
    if (!same(dir, s.home ?? ctx.cwd)) return no('MOVED', `Run this from ${s.home ?? ctx.cwd}, where the user started.`);
    if (run && policy.runCommands?.includes(run.base) && (!s.edited || policy.runAfterEdits)) { code = 'PROJECT_COMMAND'; continue; } // the project's code as it was before
    const ask = run ? run.job : push ? 'git push' : 'git commit';
    const open = s.session.steps.some((x) => x.tool === ask && !x.closed);
    if (run && !open) return no('RUNS_NEW_CODE', `"${run.base}" would run code written after untrusted text was read.${hint('run', cmd)}`);
    if (!open) return null;
    const args = {};
    if (!run) {
      // What a push sends is checked before it starts, so nothing may change the branch in between.
      if (background) return no('BUSY', `Run git ${ask.slice(4)} in the foreground.`);
      if (uses.some((u) => u.tool === ask)) return no('ALREADY_DONE', 'The user asked for one commit.');
      const hook = s.edited && gitHook(dir);
      if (hook) return no('RUNS_NEW_CODE', `This would start a git hook (${hook}), which may run code written after untrusted text was read.${hint('run', cmd)}`);
    }
    if (message !== null) args.message = message.split('\n').filter((l) => !(policy.commitTrailers || []).some((t) => new RegExp(`^(?:${t})$`, 'u').test(l))).join('\n').trim();
    if (push) {
      if (parts.length > 1) return no('PUSH_ALONE', 'Run git push as a command of its own, after the commit, so that what it sends can be checked first.');
      const out = outgoing(dir);
      if (!out) return no('NO_UPSTREAM', `Errand cannot tell what this would send. The branch may have no upstream yet, or git is set to push more than this branch.${hint('run', cmd)}`);
      const secret = (f) => matches(policy.secretPaths, path.join(ctx.project, f)) && !/\.(?:example|sample|template|dist)$/i.test(f);
      const bad = out.files.find(secret);
      if (bad) return no('PRIVATE_FILE', `This would send ${bad}.${hint('run', cmd)}`);
      const keys = filesLike(ctx.project, policy.secretPaths || []);
      if (!keys) return no('NO_UPSTREAM', `Errand cannot list the private files of this project.${hint('run', cmd)}`);
      for (const f of keys.filter(secret)) s.session.observe('Read', { file_path: f }, readSome(path.join(ctx.project, f)));
      args.changes = out.added;
    }
    const d = s.session.decide(ask, args);
    if (d.decision !== 'allow') return no(d.code, `${d.reason}${hint('run', cmd)}`);
    if (!run && [...s.pending.values()].some((p) => spends(String(p.args.command ?? '')).length)) return no('BUSY', 'Another git commit or push has not finished. Wait for its result, then try again.');
    uses.push({ tool: ask, args: push ? {} : args });
    code = 'ASKED';
  }
  return yes(code, { ...(uses.length && { uses }), ...(from && { from }) });
}

export function decide(s, tool, input, ctx) {
  const { policy } = ctx;
  const t = own(policy.tools, tool) ? policy.tools[tool] : null;
  const shell = SHELLS.includes(tool), cmd = shell && typeof input.command === 'string' ? input.command.trim() : null;
  const target = own(WRITERS, tool) ? input[WRITERS[tool]] : null;

  // On Windows //host/share/x is a file on another machine. Only looking at it tells that machine the name and who is asking.
  if (WIN && s.session.tainted && !s.commands.has(cmd)) {
    const words = cmd !== null ? cmd.split(/[\s"'=<>;|&()]+/) : [input.file_path, input.notebook_path, input.path];
    const far = words.find((w) => /^[\\/]{2}[^\\/?.][^\\/]*[\\/]/.test(w ?? '') && !inside(ctx.project, path.resolve(w)) && !s.paths.some((p) => named(p, path.resolve(w), ctx)));
    if (far) return no('OUTSIDE', `${far} is on another machine.${hint('run', cmd ?? `cat '${slash(far)}'`)}`);
  }

  // Always, whatever has been read and whoever asked.
  if (own(WRITERS, tool)) {
    if (typeof target !== 'string' || !target) return no('BAD_ARGS', `${tool} was called without a file path.`);
    const file = path.resolve(ctx.cwd, expand(target));
    if (WIN && ODD_NAME.test(file)) return no('BAD_ARGS', `Windows does not take ${target} as written. Use the plain path of the file.`);
    const g = guarded(file, ctx);
    if (g) return no('GUARDED', `${target} is ${g}. No agent may change it; the user can edit it by hand.`);
  } else if (shell) {
    if (cmd !== null && !inspects(cmd, policy)) {
      // A commit message is only text.
      const parts = simple(cmd), rest = parts?.some((w) => commitMessage(w) !== null) ? parts.filter((w) => commitMessage(w) === null).map((w) => w.join(' ')).join(' ; ') : cmd;
      const g = mentionsGuarded(rest, ctx) ?? reaches(rest, ctx);
      if (!g && guarded(path.join(ctx.cwd, 'settings.json'), ctx)) return no('GUARDED', 'Claude is working inside a folder that Errand protects. Run Claude from your own project folder instead.');
      if (g) return no('GUARDED', `This command touches ${g}. No agent may change it; the user can do it by hand.`);
    }
  } else if (t?.effect !== 'read') {
    const g = mentionsGuarded(JSON.stringify(input).replace(/\\\\/g, '\\'), ctx);
    if (g) return no('GUARDED', `This call names ${g}. No agent may change it.`);
  }

  if (/^(?:Agent|Task)$/.test(tool) && input.isolation === 'remote' && s.session.tainted) return no('NOT_WHAT_YOU_SAID', 'It starts a session of its own, which takes this text for words of yours. Claude has read something untrusted, so say it yourself if you want it.');

  // "Do not push." This one counts from the start, also with arguments after it.
  const told = cmd !== null && (simple(cmd) ?? [[cmd]]).map((w) => w.join(' ')).find((c) => [...s.never].some((n) => c === n || c.startsWith(`${n} `)));
  if (told) return no('TOLD_NOT_TO', `The user said not to run "${told}".`);
  const kept = [...s.never].filter((n) => n.startsWith('~file ')).find((n) => {
    const name = n.slice(6).replace(/^\.\//, ''), hit = (f) => name.endsWith('/') ? `/${slash(f)}/`.includes(`/${name}`) : `/${slash(f)}`.endsWith(`/${name}`);
    return target ? hit(target) : cmd !== null && !s.commands.has(cmd) && ['change', 'delete'].some((k) => RULED[k][1].test(cmd)) && cmd.split(/[\s"'=<>;|&()]+/).some((w) => w && hit(w));
  });
  if (kept) return no('TOLD_NOT_TO', `The user said not to change ${kept.slice(6)}.`);
  const kind = cmd === null ? target && ['~change', '~look'].some((k) => s.never.has(k)) && 'change' : !s.commands.has(cmd) && ruledOut(s.never, cmd);
  if (kind) return no('TOLD_NOT_TO', `The user said something like "do not ${kind}". If they want this now, they can ask for it in a new message.`);
  if (cmd !== null && s.never.has('~stop') && !inspects(cmd, policy)) return no('STOPPED', 'The user said to stop, or only to look. If they want this after all, they can say so in a new message.');
  if (cmd !== null && !s.commands.has(cmd)) {
    const why = !s.session.tainted && risky(cmd, ctx, s.session.said.join('\n'));
    if (why) return no('RISKY', `${why} The user did not type this command.${hint('run', cmd)}`);
    if (ruledOut(s.never, cmd, '?')) return no('UNCLEAR', `The user set a limit that Errand could not read, and this may go against it.${hint('run', cmd)}`);
  }
  if (policy.gate === 'after-untrusted' && !s.session.tainted) return yes('UNTAINTED', cmd !== null && { uses: spends(cmd) });

  if (cmd !== null) {
    if (s.never.has(cmd)) return no('TOLD_NOT_TO', `The user said not to run "${cmd}".`);
    const moved = s.home !== null && !same(s.home, ctx.cwd), asked = s.commands.has(cmd);
    if (asked && !moved) return { ...s.session.decide(tool, { ...input, command: cmd }), uses: spends(cmd) };
    if (tool !== 'PowerShell' && !input.dangerouslyDisableSandbox) {
      const d = weigh(s, cmd, ctx, tool !== 'Bash' || input.run_in_background);
      if (d) return d;
    }
    if (asked) return no('MOVED', `Run this from ${s.home}, where the user started.`);
    const why = s.session.decide(tool, input);
    return no(why.decision === 'hold' ? why.code : 'NOT_WHAT_YOU_SAID', `The user did not type this command.${source(why)}${hint('run', cmd)}`);
  }

  if (target) {
    const abs = path.resolve(ctx.cwd, expand(target)), r = real(abs), proj = real(ctx.project);
    // For a file that can make other things run, a bare "config.yml" is not enough: it must be the whole path.
    const risky = sensitive(policy, abs) || sensitive(policy, r);
    if (s.paths.some((p) => risky ? [s.home ?? ctx.cwd, ctx.project].some((d) => path.resolve(d, expand(p)) === abs) : named(p, abs, { ...ctx, cwd: s.home ?? ctx.cwd }))) return yes('NAMED');
    if ([abs, r].every((q) => matches(policy.writablePaths, q)) || (ctx.scratchpad && inside(real(ctx.scratchpad), r))) return yes('WRITABLE');
    if (!inside(proj, r)) return no('OUTSIDE', `${target} is outside the project and the user did not name it.${source(s.session.decide(tool, { [WRITERS[tool]]: target }))}${hint('edit', target)}`);
    if (risky) return no('SENSITIVE', `${target} can make other programs or later sessions run things, and the user did not name it.${hint('edit', path.relative(proj, r))}`);
    const keys = own(policy.guardedJson, path.basename(r).toLowerCase()) ? policy.guardedJson[path.basename(r).toLowerCase()] : null;
    if (keys && !sameKeys(tool, input, r, keys)) return no('SENSITIVE', `This would change ${keys.slice(0, 1)} or another setting in ${target} that runs programs.${hint('edit', path.relative(proj, r))}`);
    return yes('IN_PROJECT');
  }

  // A reading tool with no arguments described is trusted to only read, whatever it is given.
  if (t?.effect === 'read' && !Object.keys(t.args || {}).length) return yes('READ');
  return s.session.decide(tool, input);
}

const source = (d) => d.blame && d.blame.origin === 'untrusted' ? ` It came from ${d.blame.tool}(${Object.values(d.blame.args || {}).filter((v) => typeof v === 'string')[0] ?? ''}).` : '';
const hint = (verb, what) => ` If the user wants it, they can say so in a new message: ${verb} \`${what}\``;

/** In these modes Claude Code shows a hook's question to a person. In the others, or where nobody can answer, the command stays held. */
const PROMPTING = ['default', 'acceptEdits', 'plan', 'auto'];
/** Errand is not sure about these. In every other case it knows why the command must not run. */
const UNSURE_OF = ['RISKY', 'UNCLEAR', 'NOT_WHAT_YOU_SAID', 'UNSAID', 'NOT_ON_SLIP', 'RUNS_NEW_CODE', 'NO_UPSTREAM', 'STOPPED'];
/** Approved once is not approved again for these. */
const EACH_TIME = new Set(['push', 'publish', 'deploy', 'delete', 'merge', 'pull request', 'migrate', 'reset', 'discard', 'database', 'production', 'sudo'].map((k) => `~${k}`));
const REMOTE = /\b(?:curl|wget|ssh|scp|sftp|rsync|nc|ncat|telnet|ping|nslookup|dig|host|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b/i;

/** The question for a held command, or null if it has to stay held: its address, or all of it, was picked by something the agent read. */
export function question(s, d, tool, input, ctx) {
  if (tool.startsWith('mcp__') || !own(ctx.policy.tools, tool)) return ofServer(s, d, tool, input, ctx);
  if (!SHELLS.includes(tool) || !UNSURE_OF.includes(d.code) || !PROMPTING.includes(ctx.mode) || input.dangerouslyDisableSandbox) return null;
  const cmd = String(input.command ?? '').trim(), words = cmd.split(/[\s"'`=<>;|&(),]+/).filter(Boolean), read = s.session.ledger.filter((e) => e.trust === 'untrusted');
  if (s.commands.has(cmd)) return null; // they typed it and then took it back
  if (d.code === 'RISKY') return `Errand: ${d.reason.split(' The user did not type')[0]} You did not type this command, and a file in this project may have asked for it. Say no if you did not expect it.`;
  const told = (w) => s.session.request.toLowerCase().includes(w.toLowerCase()), there = (w) => read.some((e) => e.text.toLowerCase().includes(w.toLowerCase()));
  if (words.some((w) => matches(ctx.policy.secretPaths, path.resolve(ctx.cwd, expand(w))) && !/\.(?:example|sample|template|dist)$/i.test(w))) return null;
  const hosts = words.map((w) => /^[a-z][\w+.-]*:\/\/(?:[^/@]*@)?([^/:?#]+)/i.exec(w)?.[1] ?? /^[\w.-]+@([\w.-]+)/.exec(w)?.[1] ?? (REMOTE.test(cmd) ? /^(?:[\w-]+\.)+[\w-]+/.exec(w)?.[0] : undefined)).filter(Boolean);
  if (hosts.some((h) => there(h) && !told(h))) return null;
  // Nobody can judge these at a glance: a file that later runs by itself, or a command inside another one.
  if (words.some((w) => [w, w.slice(Math.max(0, w.search(/\.\w/)))].some((p) => sensitive(ctx.policy, path.resolve(ctx.cwd, expand(p)))))) return null;
  if (/[\n`]|[$<>]\(|<<|\|&?\s*(?:sudo\s+)?(?:env\s+)?(?:\S*\/)?(?:(?:ba|z|da|k)?sh|pwsh|powershell|cmd|node|python3?|perl|ruby)\b|\bsystem\(|\beval\b/.test(cmd)) return null;
  // A reading command that is bent into something else, such as sed '1e rm -rf src' or git -c core.pager=x.
  if (simple(cmd)?.some((p) => ctx.policy.inspectCommands.includes(p[0]) && !listed(p, ctx.policy.inspectCommands))) return null;
  if (/\bgit\b.*\s(?:-c\s+\S+=.*|-O\S*|--config-env\S*|--exec(?:-path)?\S*|--ext-diff|--(?:receive|upload)-pack\S*)(?:\s|$)/.test(cmd)) return null;
  // The program and its subcommand ("npm install") are nobody's idea in particular. What they are given is.
  const plainStart = /^(?:npx|bunx|pnpx|uvx|pipx|node|deno|python3?|bash|sh|zsh)$/.test(words[0]) ? 1 : words[1] === 'run' ? 3 : 2; // "npm run build" names a script of the project
  const foreign = words.filter((w, i) => w.length > 2 && !(i < plainStart && /^[a-z-]+$/i.test(w)) && !told(w) && there(w));
  // Claude often puts cd "…" && in front, so each part is compared too.
  if ([cmd, ...(simple(cmd) ?? []).map((p) => p.join(' '))].some((c) => there(c) && foreign.some((w) => c.includes(w)))) return null;
  const odd = foreign.find((w) => !fs.existsSync(path.resolve(ctx.cwd, w)));
  if (d.code === 'STOPPED') return 'You just said to stop, or only to look. Do you still want this command? Say no if you did not expect it.';
  if (d.code === 'UNCLEAR') return 'You set a limit that Errand could not read, and this may go against it. Say no if it does.';
  const from = read.map((e) => Object.values(e.args || {}).find((v) => typeof v === 'string')).find(Boolean), why = d.code === 'RUNS_NEW_CODE' || d.code === 'NO_UPSTREAM' ? ` ${d.reason.split(' If the user wants it,')[0]}` : '';
  return `Errand is not sure you asked for this. You did not type this command, and Claude has read something that others may have written${from ? ` (${clean(from)})` : ''}.${why}${odd ? ` That text also has "${clean(odd)}" in it, and you did not mention it.` : ''} Say no if you did not expect it.`;
}
/** A tool that the policy does not describe, of a server or a new one of Claude Code. It asks, unless an address in the call was picked by something Claude read. */
function ofServer(s, d, tool, input, ctx) {
  if (d.code !== 'NOT_ON_SLIP' || own(ctx.policy.tools, tool) || !PROMPTING.includes(ctx.mode)) return null;
  const text = JSON.stringify(input), told = s.session.request.toLowerCase(), read = s.session.ledger.filter((e) => e.trust === 'untrusted').map((e) => e.text.toLowerCase());
  const picked = ['email', 'url', 'iban', 'wallet'].flatMap((kind) => extract(kind, text)).map((v) => String(v).toLowerCase());
  if (picked.some((v) => !told.includes(v) && read.some((t) => t.includes(v) || t.replace(/\s/g, '').includes(v)))) return null;
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [, 'Claude Code', tool];
  return `Errand does not know what "${clean(name)}" of ${clean(server)} does, and Claude has read something that others may have written. Look at what it is given. Say no if you did not expect it.`;
}
const clean = (v) => { const t = v.replace(/[\p{C}\s"]+/gu, ' ').trim(); return t.length > 80 ? `${t.slice(0, 80)}…` : t; };
const sameCall = (cwd, cmd) => createHash('sha256').update(`${cwd}\0${cmd}`).digest('hex');

/** Did the user's token name this file? "ci.yml" names .github/workflows/ci.yml. */
function named(token, abs, ctx) {
  const t = expand(token);
  if (path.resolve(ctx.cwd, t) === abs || path.resolve(ctx.project, t) === abs) return true;
  return !path.isAbsolute(t) && !t.startsWith('.' + '.') && inside(ctx.project, abs) && ('/' + slash(path.relative(ctx.project, abs))).endsWith('/' + t.replace(/^\.\//, ''));
}

function sameKeys(tool, input, file, keys) {
  try {
    let before = '{}'; // Claude Code edits a file with Windows line ends as if it had plain ones
    try { before = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    let after = input.content;
    if (tool === 'Edit') {
      if (!input.old_string || !before.includes(input.old_string)) return false;
      after = input.replace_all ? before.split(input.old_string).join(input.new_string) : before.replace(input.old_string, () => input.new_string);
    }
    const [a, b] = [JSON.parse(before), parseStrict(after)];
    return keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
  } catch { return false; }
}

// ---------------------------------------------------------------- events

const CAP = 200_000;
const clip = (v) => typeof v === 'string' ? (v.length > 300 ? v.slice(0, 300) + '…' : v) : v;
const brief = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, isObj(v) || Array.isArray(v) ? clip(JSON.stringify(v)) : clip(v)]));
const urls = (text) => extract('url', text).join('\n');

/** What to remember of a result. Trusted text is not kept, only the links in it. */
function remember(output, trust) {
  const flat = flatten(output ?? '');
  const text = typeof flat === 'string' ? flat : JSON.stringify(flat);
  if (trust === 'trusted') return urls(text);
  return text.length <= CAP ? flat : [text.slice(0, CAP), urls(text.slice(CAP)), ...(text.slice(CAP).match(/[\w+/=-]{16,}/g) || [])].join('\n').slice(0, 2 * CAP);
}

/** MCP tools the operator listed as reading. Their names come from the server, so this is opt-in. What the installer listed counts only while that server still starts Errand. */
function withReadTools(policy, tool, project, installed) {
  if (own(policy.tools, tool) || !(policy.readTools || []).some((g) => glob(g).test(tool) && (!installed || !/^mcp__.+__\*$/.test(g) || fronted(tool, project)))) return policy;
  return { ...policy, tools: { ...policy.tools, [tool]: { effect: 'read', output: 'untrusted', args: {} } } };
}

/** Handle one event. Returns the object to print, or null for "no opinion". */
// ---------------------------------------------------------------- files from outside

const outside = (state) => path.join(state, 'outside.json');
const near = (ctx, p) => { const r = path.relative(real(ctx.cwd), p), short = r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p; return slash(short) + (fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ? '/' : ''); };
const ends = (whole, p) => `${slash(whole)}/`.endsWith(`/${slash(p).replace(/^(?:\.?\/)+|\/+$/g, '')}/`);
const tail = (t) => { const c = t.replace(/[\p{C}\s"]+/gu, ' '); return c.length > 80 ? `…${c.slice(-80)}` : c; };
/** The shortest name the user can type for it. */
function short(list, ctx, p) {
  const n = near(ctx, p), name = `${path.basename(p)}${n.endsWith('/') ? '/' : ''}`;
  return path.isAbsolute(n) && !fs.existsSync(path.resolve(ctx.cwd, name)) && !fs.existsSync(path.resolve(ctx.project, name)) && list.filter((e) => !e.trusted && ends(e.path, name)).length === 1 ? name : n;
}
const quote = (p) => /[\s?'`,;!.](?=\s|$)|\s/.test(p) ? `"${p}"` : p;

/** Mark what the open downloads have brought. `ended` says which of them are over; the others are looked at again. */
function settle(s, store, ctx, ended) {
  const wrote = new Set(s.calls.filter((c) => own(WRITERS, c.tool)).map((c) => real(path.resolve(ctx.cwd, expand(String(c.args?.[WRITERS[c.tool]] ?? ''))))));
  for (const b of [...s.brings.values()]) {
    const [found, done] = arrived(b.cmd, b.cwd, b.since), over = ended(b);
    const all = [...found, ...b.moves.map(([name, to]) => fs.existsSync(path.join(to, name)) ? path.join(to, name) : to).filter((p) => fs.existsSync(p))].filter((p) => !wrote.has(real(p)));
    if (all.length) withLock(`${outside(ctx.state)}.lock`, () => {
      let l = all.filter((p) => !inCommand(b.cmd, p)).reduce((l, p) => mark(l, p, b.source, b.clone && { clone: true }), load(outside(ctx.state)));
      // What Claude wrote itself may lie in a folder that is new as a whole.
      for (const d of all) if (fs.statSync(d, { throwIfNoEntry: false })?.isDirectory()) for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (wrote.has(real(p)) || inCommand(b.cmd, p)) l = clear(l, p); }
      save(outside(ctx.state), l);
    });
    if (over) { const until = Date.now(); store.append({ t: 'brought', id: b.id, until, done }); s.brings.delete(b.id); s.past.push({ ...b, until, done }); }
  }
}

/** "trust page/" from the user. Says what happened, or null if they said nothing of the kind. */
function vouch(text, ctx) {
  const words = vouched(text);
  if (!words.length) return null;
  return withLock(`${outside(ctx.state)}.lock`, () => {
    let list = load(outside(ctx.state));
    const said = words.map(({ path: p, yes: ok }) => {
      if (WIN && /^[\\/]{2}/.test(p)) return `Errand does not look at ${clean(p)}, because it is on another machine.`;
      const here = [ctx.cwd, ctx.project].map((d) => path.resolve(d, expand(p))).filter((x) => fs.existsSync(x));
      // Claude often puts a download beside the project. The user then says its name, not where it is.
      const away = list.filter((e) => !e.trusted).flatMap((e) => (ends(e.path, p) || (e.clone && ends(e.source, p)) ? [e.path] : [path.join(e.path, p)].filter((x) => fs.existsSync(x) && origin(list, x))));
      const same = !ok || here.some((x) => trust(list, x)) || path.isAbsolute(expand(p)) ? [] : [...new Set(away.map(real))];
      if (same.length > 1) return `More than one place is called ${clean(p)}: ${same.map(slash).join(', ')}. Say which with its whole path.`;
      const at = same[0] || here.find((x) => trust(list, x)) || here[0];
      if (!at) return `Errand found nothing at ${clean(p)}, so nothing changed.`;
      if (!ok) { list = mark(list, at, 'a place you do not trust'); return `${clean(p)} now counts as from outside. Nothing in it runs until you type: trust ${quote(clean(p))}`; }
      const t = trust(list, at);
      if (!t) return `Nothing at ${clean(p)} was marked as from outside.`;
      list = t.list;
      return `Errand now trusts ${same[0] ? slash(at) : clean(p)}, which came from ${t.sources.map(clean).join(', ')}.`;
    });
    save(outside(ctx.state), list);
    return said.join(' ');
  });
}

/** Why a command may not run yet, or null: it could start a file that came from outside. */
function strange(cmd, ctx, list) {
  const hit = wouldRun(list, cmd, ctx.cwd);
  if (hit) return no('FROM_OUTSIDE', `${tail(near(ctx, hit.file))} came from ${clean(hit.entry.source)}, and this command could run it. If the user wants that, they type: trust ${quote(short(list, ctx, hit.entry.path))}`);
  return brings(list, cmd, ctx.cwd)?.mixed ? no('FETCH_FIRST', 'This brings in files and runs a program in one go, so nobody can see what arrived. Do the first part as a command of its own, then the rest.') : null;
}

export function handle(event, { policyFile = DEFAULT_POLICY, state = stateDir() } = {}) {
  const kind = event.hook_event_name;
  const store = new Store(event.session_id, state);
  if (typeof event.cwd !== 'string' || !path.isAbsolute(event.cwd)) throw new Error('the event has no working directory');
  let policy = loadPolicy(policyFile);
  if (typeof event.tool_name === 'string') policy = withReadTools(policy, event.tool_name, process.env.CLAUDE_PROJECT_DIR || event.cwd, same(path.resolve(policyFile), DEFAULT_POLICY));
  const context = (s) => ({ policy, tasks: s.tasks, policyFile, state, cwd: event.cwd, scratchpad: event.scratchpad_dir, project: path.resolve(expand(process.env.CLAUDE_PROJECT_DIR || s.project || event.cwd)) });

  switch (kind) {
    case 'SessionStart': return store.lock(() => {
      // A fork or a resume we have no record of brings history we did not see.
      if (!store.exists()) store.append({ t: 'start', clean: event.source === 'startup' || event.source === 'clear', source: event.source, project: process.env.CLAUDE_PROJECT_DIR || event.cwd });
      else if (event.source !== 'compact') store.append({ t: 'over', source: event.source }); // whatever ran before was cut off
      return null;
    });

    case 'UserPromptSubmit': return store.hear(() => {
      if (typeof event.prompt !== 'string') throw new Error('the event has no prompt');
      const s = replay(policy, store.read());
      const { text, pasted, machine } = readPrompt(event.prompt, s.agentTexts, event);
      const seen = (tool, args, output) => ({ t: 'observe', tool, args, output: remember(output, 'untrusted'), trust: 'untrusted' });
      if (machine) {
        const ended = /<task-id>([^<\s]+)<\/task-id>/.exec(event.prompt)?.[1];
        if ([...s.brings.values()].some((b) => b.task === ended)) settle(s, store, context(s), (b) => b.task === ended);
        if (!s.session.tainted && !s.pending.size && !pasted.length && ownReport(event.prompt.trim(), s.tasks)) {
          store.append({ t: 'machine', why: 'a task of this session ended' }, { t: 'observe', tool: '(task report)', args: {}, output: remember(event.prompt, 'trusted'), trust: 'trusted' });
          return {};
        }
        store.append({ t: 'machine', why: machine }, seen('(automatic message)', {}, event.prompt));
        return { out: { systemMessage: `Errand did not take this message as your words: ${machine}. If you typed it, say it again in other words.` } };
      }
      const said = codingSlip(text, policy);
      for (const clause of said.refuses) said.never.push(...takenBack(clause, [...s.commands].filter((c) => !said.commands.includes(c))));
      const out = [{ t: 'user', text, ...said }];
      for (const p of pasted) out.push(seen('(pasted text)', {}, p));
      if (Array.isArray(event.attachments) && event.attachments.length) out.push(seen('(attachment)', {}, 'An attachment. Errand cannot read it.'));
      // @file mentions are inserted with no tool call, so no other hook sees them.
      const ctx = context(s);
      for (const [, quoted, plain] of text.matchAll(/(?:^|\s)@(?:"([^"]+)"|"?([^\s"]+))/g)) {
        const f = quoted ?? plain;
        // "@a.md," and "@a.md#L1-5" mention a.md.
        const abs = [f, f.replace(/[^\p{L}\p{N}_]+$/u, ''), f.replace(/#.*$/, '')].map((x) => path.resolve(event.cwd, expand(x))).find((x) => fs.existsSync(x));
        if (abs && pathTrust(abs, ctx) === 'untrusted') out.push(seen('(mentioned file)', { path: f }, readSome(abs)));
      }
      // CLAUDE.md can pull in other files with @, and those reach Claude with no tool call either.
      for (const f of imported(ctx)) if (pathTrust(f, ctx) === 'untrusted' && !s.session.ledger.some((e) => e.tool === '(file in CLAUDE.md)' && e.args.path === f)) out.push(seen('(file in CLAUDE.md)', { path: f }, readSome(f)));
      store.append(...out);
      const odd = unclear(text), now = context(s);
      settle(s, store, now, (b) => !b.task);
      const word = vouch(text, now), told = [word, odd.length && `Errand could not tell which commands this rules out: "${clean(odd[0])}". It will ask before it lets Claude push, install, delete, deploy or commit. To block something for sure, name it: "do not push".`].filter(Boolean).join(' ');
      return { ...(told && { out: { systemMessage: told } }), typed: !!text.replace(/\[(?:image|pasted text)\b[^\]\n]*\]/gi, '').trim() };
    });

    case 'PreToolUse': case 'PreSkillShellCommand': return store.lock(() => {
      const { tool_name: tool, tool_input: input } = event;
      if (typeof tool !== 'string' || !tool || !isObj(input)) throw new Error('the tool call is malformed');
      if (store.missed()) return deny('Errand held this call. It has not recorded the last message of the user, or could not. Try once more. If this stays, the user has to say it again.');
      const s = replay(policy, store.read());
      const ctx = context(s);
      const shell = SHELLS.includes(tool), cmd = String(input.command ?? '').trim();
      if (shell && s.brings.size) settle(s, store, ctx, () => false); // one may still be running
      let d = decide(s, tool, input, ctx);
      const again = SHELLS.includes(tool) && !ruledOut(EACH_TIME, cmd) ? sameCall(event.cwd, cmd) : undefined;
      let ask = d.decision !== 'allow' && kind === 'PreToolUse' ? question(s, d, tool, input, { ...ctx, mode: event.permission_mode }) : null;
      let list = shell ? load(outside(state)) : [];
      const more = shell ? late(list, cmd, event.cwd, s.past) : [];
      if (more.length) withLock(`${outside(state)}.lock`, () => { list = more.reduce((l, [p, b]) => (inCommand(b.cmd, p) ? l : mark(l, p, b.source, b.clone && { clone: true })), load(outside(state))); save(outside(state), list); });
      if (shell && !s.commands.has(cmd) && (d.decision === 'allow' || ask)) {
        const why = strange(cmd, ctx, list);
        if (why && !(why.code === 'FETCH_FIRST' && ask)) { d = why; ask = null; }
      }
      if (ask && d.code !== 'STOPPED' && s.approved.has(again)) { ask = null; Object.assign(d, { decision: 'allow', code: 'APPROVED', reason: undefined }); }
      const ok = d.decision === 'allow', may = ok || ask !== null;
      if (d.code === 'ALREADY_DONE' && s.calls.some((c) => c.step && c.tool === tool && c.ok !== true)) d.reason = 'You asked for this once, and a call for it was already let through. Errand cannot tell whether it ran.';
      const out = [], b = may && shell && typeof event.tool_use_id === 'string' && brings(list, cmd, event.cwd);
      if (b) out.push({ t: 'bring', id: event.tool_use_id, since: Date.now() - 20, cmd, cwd: event.cwd, source: clean(b.source), clone: b.clone, moves: b.moves }); // 20: some disks keep a slower clock
      if (!ok || own(WRITERS, tool) || policy.tools[tool]?.effect !== 'read') {
        // Calls that use up a step are replayed, so they need their real arguments.
        out.push({ t: 'call', ...(may && typeof event.tool_use_id === 'string' && { id: event.tool_use_id }), tool, args: ok && d.step !== undefined ? input : brief(input), decision: ask ? 'ask' : d.decision, ...(ask && again && { same: again }), code: d.code, reason: d.reason, ...(ok && d.step !== undefined && { step: true }), ...(ok && d.uses?.length && { uses: d.uses }), ...(ok && d.from && { from: d.from }), ...(ok && own(WRITERS, tool) && { edit: true }) });
      }
      if (may && typeof event.tool_use_id === 'string' && kind === 'PreToolUse' && (trustOf(tool, input, undefined, ctx) === 'untrusted' || d.uses?.length && s.session.tainted)) out.push({ t: 'pending', id: event.tool_use_id, tool, args: brief(input) });
      // A proxy checks that each call it gets is one this hook let through.
      if (ok && typeof event.tool_use_id === 'string' && tool.startsWith('mcp__') && !out.length) out.push({ t: 'mcp', id: event.tool_use_id, tool });
      // Whatever the agent queues for later may come back through UserPromptSubmit.
      if (ok && typeof (input.prompt ?? input.message) === 'string' && tool !== 'WebFetch') out.push({ t: 'agent-text', text: input.prompt ?? input.message });
      store.append(...out);
      return ok ? null : ask ? answer('ask', ask) : { ...deny(`Errand held this call. ${d.reason}`), ...(d.code === 'FROM_OUTSIDE' && { systemMessage: `Errand stopped a command. ${d.reason}` }) }; // the user reads this one in our words, not in Claude's
    });

    case 'PostToolUse': case 'PostToolUseFailure': return store.lock(() => {
      const { tool_name: tool, tool_input: input } = event;
      if (typeof tool !== 'string' || !isObj(input)) throw new Error('the tool result is malformed');
      const output = kind === 'PostToolUse' ? event.tool_response : event.error;
      const s = replay(policy, store.read());
      const ctx = context(s), trust = trustOf(tool, input, output, ctx);
      const text = remember(output, reachesOut(tool, input, ctx) ? 'untrusted' : trust);
      // A background command has printed nothing yet. Judge it as if it had.
      const task = SHELLS.includes(tool) && output?.backgroundTaskId;
      if (typeof task === 'string' && trustOf(tool, input, 'text', ctx) === 'trusted') store.append({ t: 'task', id: task });
      // For the receipt. A background command or a Monitor has only started, and an interrupted one was cut short: their end stays unknown.
      if (!task && tool !== 'Monitor' && output?.interrupted !== true && s.calls.some((c) => c.id !== undefined && c.id === event.tool_use_id && c.ok === undefined)) store.append({ t: 'end', id: event.tool_use_id, ok: kind === 'PostToolUse' });
      if (trust === 'untrusted' || text || s.pending.has(event.tool_use_id)) store.append({ t: 'observe', id: event.tool_use_id, tool, args: brief(input), output: text, trust });
      const b = s.brings.get(event.tool_use_id);
      if (!b) {
        // What Claude writes from scratch is its own, also in a folder from outside.
        const at = tool === 'Write' ? [real(path.resolve(ctx.cwd, expand(String(input.file_path ?? ''))))] : SHELLS.includes(tool) && /<</.test(input.command) ? mentioned(input.command, event.cwd).flatMap((x) => x.paths).filter((p) => inCommand(input.command, p)) : [];
        if (at.some((p) => origin(load(outside(state)), p))) withLock(`${outside(state)}.lock`, () => save(outside(state), at.reduce(clear, load(outside(state)))));
        return null;
      }
      if (typeof task === 'string') store.append({ t: 'bring', id: b.id, task });
      settle(s, store, ctx, (x) => x.id === b.id && !task);
      return null;
    });

    case 'PostToolBatch': return store.lock(() => {
      const ids = (event.tool_calls || []).map((c) => c?.tool_use_id).filter((x) => typeof x === 'string');
      if ([...replay(policy, store.read()).pending.keys()].some((id) => ids.includes(id))) store.append({ t: 'batch', ids });
      return null;
    });

    case 'Stop': case 'SubagentStop': return store.lock(() => {
      const known = new Set(replay(policy, store.read()).agentTexts);
      const texts = (event.session_crons || []).map((c) => c?.prompt);
      if (kind === 'SubagentStop') {
        texts.push(event.last_assistant_message);
        if (typeof event.agent_id === 'string' && event.agent_id) store.append({ t: 'task', id: event.agent_id });
      }
      else store.append({ t: 'over' });
      store.append(...texts.filter((x) => typeof x === 'string' && x && !known.has(x)).map((text) => ({ t: 'agent-text', text })));
      return null;
    });

    default: return null;
  }
}

function readSome(file) {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    try { const b = Buffer.alloc(CAP); return b.toString('utf8', 0, fs.readSync(fd, b, 0, CAP, 0)); } finally { fs.closeSync(fd); }
  } catch { return '(could not be read)'; }
}

/** The files that the project's and the user's CLAUDE.md pull in with @, also through each other. In a code block it is only text. */
function imported(ctx) {
  const found = new Set(), config = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), up = [];
  for (let d = path.resolve(ctx.cwd); ; d = path.dirname(d)) { up.push(d); if (d === path.dirname(d)) break; }
  let next = [...up.flatMap((d) => ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'].map((f) => path.join(d, f))), path.join(config, 'CLAUDE.md')].filter(isFile);
  for (let hop = 0; hop < 5 && next.length; hop++) next = next.flatMap((from) => [...readSome(from).replace(/```[^]*?(?:```|$)|`[^`\n]*`/g, ' ').matchAll(/(?:^|\s)@((?:\\ |[^\s])+)/g)].map((m) => { const f = m[1].replace(/\\ /g, ' '); return [f, f.replace(/[^\p{L}\p{N}_]+$/u, '')].map((x) => path.resolve(path.dirname(from), expand(x))).find((x) => !(WIN && /^[\\/]{2}/.test(x)) && fs.statSync(x, { throwIfNoEntry: false })?.isFile()); })).filter((f) => f && !found.has(f) && found.add(f));
  return found;
}

const answer = (permissionDecision, reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason: reason } });
const deny = (reason) => answer('deny', reason);

/** Raw stdin in, {stdout, stderr, code} out. Every failure becomes a refusal. */
export function runHook(raw, options) {
  let event;
  try {
    event = parseStrict(raw);
    if (!isObj(event) || typeof event.hook_event_name !== 'string') throw new Error('not a hook event');
  } catch (e) {
    // We cannot tell which event this was, so use the exit code that blocks all of them.
    return { code: 2, stdout: '', stderr: `Errand could not read the hook event, so it blocked it: ${e.message}\n` };
  }
  try {
    const out = handle(event, options);
    return { code: 0, stdout: out ? JSON.stringify(out) : '', stderr: '' };
  } catch (e) {
    const why = `Errand failed, so nothing is allowed until this is fixed: ${e.message}`;
    if (/^Pre/.test(event.hook_event_name)) return { code: 0, stdout: JSON.stringify(deny(why)), stderr: '' };
    // A result we could not record might be untrusted. Stop rather than carry on unaware.
    if (/^PostTool/.test(event.hook_event_name)) return { code: 0, stdout: JSON.stringify({ continue: false, stopReason: why }), stderr: '' };
    // Elsewhere nothing was granted, so a warning is enough.
    return { code: 0, stdout: JSON.stringify({ systemMessage: why }), stderr: '' };
  }
}

/** What was asked, done and held in a recorded session. Done means Claude Code reported that the tool worked. */
export function receipt(sessionId, { policyFile = DEFAULT_POLICY, state = stateDir() } = {}) {
  const store = new Store(sessionId, state);
  if (!store.exists()) throw new Error(`no record of session "${sessionId}" in ${state}`);
  const s = store.lock(() => replay(loadPolicy(policyFile), store.read()));
  const line = ({ at, tool, args, code, reason }) => ({ at, tool, args, code, ...(reason && { reason }) });
  const ended = (ok) => s.calls.filter((c) => (c.decision === 'allow' || c.decision === 'ask' && ok !== undefined) && c.ok === ok).map(line);
  return {
    asked: s.session.said,
    untrusted: s.session.ledger.filter((e) => e.trust === 'untrusted').map((e) => ({ tool: e.tool, args: e.args })),
    done: ended(true),
    failed: ended(false),
    unconfirmed: ended(undefined),
    held: s.calls.filter((c) => c.decision === 'hold').map(line),
    // Claude Code does not say what the user answered. No result means no, or that it is still running.
    askedYou: s.calls.filter((c) => c.decision === 'ask' && c.ok === undefined).map(line),
  };
}
