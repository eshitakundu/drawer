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
import { cancels, ownWords } from './compile.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_POLICY = path.join(ROOT, 'policies', 'claude-code.json');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

// ---------------------------------------------------------------- shared with mcp.js

/** JSON.parse that refuses duplicate keys: two parsers can disagree on which one counts. */
export function parseStrict(text) {
  const value = JSON.parse(text);
  const stack = [];
  for (const [tok] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]/gs)) {
    const top = stack[stack.length - 1];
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
  return blocks.map((b) => b.text ?? b.resource?.text ?? b.uri ?? b.resource?.uri ?? '').filter(Boolean).join('\n');
}

export function loadPolicy(file) {
  const p = parseStrict(fs.readFileSync(file, 'utf8'));
  if (!isObj(p) || !isObj(p.tools)) throw new Error(`${file} is not a policy: it has no "tools"`);
  return p;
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
    try { fs.writeFileSync(file, me, { flag: 'wx', mode: 0o600 }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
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
        if (e.code !== 'EEXIST') throw e;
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
  lock(fn) { return withLock(this.file + '.lock', fn); }
  read() {
    let fd;
    try { fd = fs.openSync(this.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    let text;
    try { text = fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
    if (text && !text.endsWith('\n')) throw new Error('the session record is cut short');
    return text.split('\n').filter(Boolean).map((l, i) => {
      let e;
      try { e = JSON.parse(l); } catch { /* below */ }
      if (!isObj(e) || !KINDS.has(e.t)) throw new Error(`the session record is damaged at line ${i + 1}`);
      return e;
    });
  }
  append(...events) {
    if (!events.length) return;
    const c = fs.constants;
    const fd = fs.openSync(this.file, c.O_WRONLY | c.O_APPEND | c.O_CREAT | (c.O_NOFOLLOW || 0), 0o600);
    try { fs.writeFileSync(fd, events.map((e) => JSON.stringify({ ...e, at: new Date().toISOString() }) + '\n').join('')); } finally { fs.closeSync(fd); }
  }
}
const KINDS = new Set(['start', 'user', 'machine', 'agent-text', 'pending', 'observe', 'batch', 'call', 'task']);

/** Rebuild the session from its record. */
export function replay(policy, events) {
  const s = { session: new Session(policy), commands: new Set(), never: new Set(), paths: [], agentTexts: [], tasks: new Set(), pending: new Map(), edited: false, calls: [], project: null };
  const taint = (tool, args, text) => { s.session.observe(tool, args, text); s.session.ledger.at(-1).trust = 'untrusted'; };
  if (events.length === 0 || events[0].t !== 'start' || !events[0].clean) {
    taint('(earlier history)', {}, 'Errand did not see this session begin, so it assumes something untrusted was read.');
  }
  for (const e of events) {
    if (e.t === 'start') s.project ??= e.project;
    else if (e.t === 'user') {
      s.session.user(e.text, e.slip);
      e.commands.forEach((c) => { s.commands.add(c); s.never.delete(c); });
      e.never.forEach((c) => { s.commands.delete(c); s.never.add(c); });
      s.paths.push(...e.paths);
    } else if (e.t === 'agent-text') s.agentTexts.push(e.text);
    else if (e.t === 'task') s.tasks.add(e.id);
    else if (e.t === 'pending') s.pending.set(e.id, e);
    else if (e.t === 'observe') {
      s.pending.delete(e.id);
      s.session.observe(e.tool, e.args, e.output);
      s.session.ledger.at(-1).trust = e.trust;
    } else if (e.t === 'call') {
      if (e.step) s.session.call(e.tool, e.args);
      if (e.edit && s.session.tainted) s.edited = true;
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
  const flat = norm(text);
  const echo = agentTexts.some((t) => {
    const clipped = /^([\s\S]*)… \[\+\d+ chars\]$/.exec(t);
    const a = norm(clipped ? clipped[1] : t);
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
const TAIL = /^(?:[\s,:]*(?:again|now|please|first|too|as well|for me|just once|once|one time|repeatedly|in the background|in (?:the|this) [\w./-]+ (?:folder|directory|package|workspace)|in (?:the|this) (?:project|repo|repository|root|terminal|shell)|(?:to|so (?:that )?(?:you|we|i) can) (?:check|see|make|verify|confirm|get|install|build|fix|find|start|update|ensure|test|generate|catch|regenerate|format|lint)\b(?!.*\b(?:if|when|once|after|until|unless|tomorrow|later)\b).*))*[\s,:]*$/i;
const ONCE = /\s*\b(?:just |only )?(?:once|one time)\s*$/i;
// Before "…, run X": an order of its own, or a word of approval. Otherwise the line may be about somebody else.
const BEFORE = /^(?:looks? good|lgtm|great|good|perfect|nice|thanks|thank you|yes|yep|ok(?:ay)?|sure|done|read|open|check|look|summari[sz]e|review|use|go|see|find|start|stop|try|implement|build|test|install|commit|push|pull|deploy|tell|show|run|re-?run|execute|follow|apply|search|explain|debug|investigate)\b/i;
const CONNECT = /\s+(?=(?:in|and|then|to|for|on|before|after|until|again|with|so|if|when|whenever|first|now|please|or|but|from|once|twice|repeatedly|as|every|each|at|using)\b)/i;
const EDITS = /^(?:edit|change|update|fix|write|create|add|modify|rewrite|bump|set|remove|delete|replace|append|put|save|rename|move|refactor|adjust|insert|make|clean|correct|improve|extend|generate|work on|patch|format)\b/i;
const UNSURE = /^\s*(?:is|does|do|are|should|would) (?:that|this|it|you think|we|i)\b.*\?/i;
const NAMED_FILES = /^(?:Makefile|Dockerfile|Jenkinsfile|Gemfile|Rakefile|Procfile|crontab)$/;

/**
 * Commands and file paths the user typed as instructions. Deliberately literal: the agent
 * may run exactly the command that was typed, not a shorter, longer or similar one.
 */
export function typed(text) {
  const commands = new Set(), never = new Set(), paths = new Set(), once = new Set();
  const held = [];
  const keep = (s) => `\uE000${held.push(s) - 1}\uE001`;
  const back = (s) => s.replace(/\uE000(\d+)\uE001/g, (_, i) => held[i]);
  // Fenced blocks count only right after "run this:".
  text = ownWords(text);
  // "Steps for the new hire:" and then a list: shown, not ordered.
  for (const m of text.matchAll(/(?:^|\n)([^\n]*):[ \t]*\n/g)) {
    const line = m[1].trim().replace(LEAD, '');
    if (/\b(?:run|execute)\b/i.test(line) || BEFORE.test(line) || EDITS.test(line) || /^(?:do|tasks?|todo)\b/i.test(line)) continue;
    text = text.slice(0, m.index + m[0].length);
    break;
  }
  let t = text.replace(/[\uE000\uE001]/g, '').replace(/(^|\n)([^\n]*)\n+```[^\n]*\n([\s\S]*?)(?:\n```|$)/g, (_, nl, before, body) => {
    if (/^(?:run|execute)(?: (?:this|these|the following|it))?(?: (?:commands?|script|lines?))?\s*:?$/i.test(before.trim().split(/(?:[.;!?]|,|\band|\bthen)\s+/i).pop().replace(LEAD, '')) && !NOT.test(before) && (/^\s*(?:run|execute)/i.test(before.replace(LEAD, '')) || BEFORE.test(before.trim().replace(LEAD, '')) || EDITS.test(before.trim().replace(LEAD, '')))) { commands.add(body.trim()); body.split('\n').forEach((l) => commands.add(l.trim())); }
    return `${nl}${before}\n`;
  });
  t = t.replace(/`([^`\n]+)`/g, (_, c) => keep(c.trim())).replace(/[^\S\n]+/g, ' ');
  for (const [whole] of t.matchAll(/[^\n]+?(?:[.;!?](?=\s|$)|(?=\n|$))/g)) {
    const sentence = whole.trim().replace(/[.;!?]$/, '').replace(READY, '');
    let not = false;
    if (cancels(sentence) || UNSURE.test(whole)) { commands.clear(); once.clear(); continue; }
    // A question, a condition or a retold instruction is not an order to run something.
    const asks = /\?$/.test(whole) && !LEAD.test(sentence);
    let doubt = asks || /\b(?:unless|if|only|as long as|provided)\b/i.test(sentence.replace(/\bonly (?=once|one time)/i, ''));
    for (const raw of sentence.split(/,\s+|\s+(?:and then|and|then)\s+|\s+(?=but\s)/i)) {
      if (/^\s*(?:but|instead|just|only)\b/i.test(raw)) not = false;
      const clause = raw.trim().replace(LEAD, '');
      if (/\b(?:wait|until|when|whenever|should|after)\b/i.test(clause.split(RUN)[0])) doubt = true;
      const m = RUN.exec(clause);
      const lead = m ? clause.slice(0, m.index) : '';
      // "not" covers the rest of its sentence: "do not deploy and run x" is held, not guessed.
      if (NOT.test(m ? lead : clause)) not = true;
      if (not && !m) continue;
      if (m && !not && (doubt || m.index > 0 || ASKING.test(lead))) continue;
      if (m) {
        const into = not ? never : commands;
        const rest = clause.slice(m.index + m[0].length).trim();
        const tick = /^\uE000\d+\uE001/.exec(rest);
        if (ONCE.test(rest)) once.add(back(tick ? tick[0] : rest.replace(ONCE, '')));
        if (tick) { if (not || TAIL.test(rest.slice(tick[0].length))) into.add(back(tick[0])); }
        else if (rest) {
          into.add(back(rest).replace(/^\$\s+/, ''));
          for (let i = 0, c; (c = CONNECT.exec(rest.slice(i))); ) { i += c.index; if (not || TAIL.test(rest.slice(i))) into.add(back(rest.slice(0, i)).trim()); i += c[0].length; }
        }
      }
      if (!m && !BEFORE.test(clause) && !EDITS.test(clause)) doubt = true;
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
  return { commands: [...commands], once: [...once], never: [...never].filter((c) => c && !commands.has(c)), paths: [...paths] };
}

/** The slip for a coding session: what core understands, plus commands typed out. */
export function codingSlip(text, policy) {
  const { commands, once, never, paths } = typed(text);
  const slip = compile(text, policy); // passed on whole: it can also cancel earlier steps
  // "Run npm test" covers running it as often as the work needs.
  const often = commands.filter((c) => !once.includes(c));
  if (often.length) for (const tool of SHELLS) if (own(policy.tools, tool)) slip.steps.push({ tool, max: 1e6, args: { command: { is: often, any: true } } });
  for (const c of once) if (commands.includes(c)) slip.steps.push({ tool: 'Bash', max: 1, args: { command: { is: c } } });
  return { slip, commands, never, paths };
}

// ---------------------------------------------------------------- paths and commands

const SHELLS = ['Bash', 'PowerShell', 'Monitor'];
const WRITERS = { Write: 'file_path', Edit: 'file_path', NotebookEdit: 'notebook_path' };
const slash = (p) => p.replace(/\\/g, process.platform === 'win32' ? '/' : '\\');
const expand = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

function glob(g) {
  const re = expand(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]);
  return new RegExp(`^${re}$`, 'i'); // macOS and Windows ignore case, so .GIT/hooks is .git/hooks
}
const matches = (globs, p) => (globs || []).some((g) => glob(g).test(slash(p)));

/** Where a path really leads, for files that may not exist yet. */
function real(p, depth = 0) {
  try { return fs.realpathSync.native(p); } catch { /* walk up */ }
  try { if (depth < 20 && fs.lstatSync(p).isSymbolicLink()) return real(path.resolve(path.dirname(p), fs.readlinkSync(p)), depth + 1); } catch { /* not there */ }
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up, depth), path.basename(p));
}
const inside = (dir, p) => { const r = path.relative(dir, p); return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r)); };

/** Errand's own files and the settings that install it. Never writable, whoever asks. */
function guarded(p, ctx) {
  for (const q of [p, real(p)]) {
    const s = slash(q).toLowerCase();
    if (/(?:^|\/)\.claude\/settings(?:\.[^/]*)?\.json$/.test(s) || /(?:^|\/)managed-settings(?:\.json|\.d(?:\/|$))/.test(s)) return 'a settings file that can switch Errand off';
    if (process.env.CLAUDE_CONFIG_DIR && path.dirname(q) === real(path.resolve(process.env.CLAUDE_CONFIG_DIR)) && /settings.*\.json$/.test(s)) return 'a settings file that can switch Errand off';
    if ([ctx.state, real(ctx.state)].some((d) => inside(d, q))) return "Errand's own records";
    if (inside(ROOT, q) || q === path.resolve(ctx.policyFile)) return "Errand's own program or policy";
  }
  return null;
}

/** The same question for free text. String matching: see the note at the top of the file. */
function mentionsGuarded(text, ctx) {
  const s = text.replace(/["'\\]/g, '').toLowerCase();
  const home = os.homedir();
  const forms = (d) => [d, ...(inside(home, d) ? ['~', '$home', '${home}'].map((h) => h + d.slice(home.length)) : [])].map((x) => x.toLowerCase());
  if ([ctx.state, real(ctx.state)].flatMap(forms).some((f) => s.includes(f)) || /\berrand_state_dir\b/.test(s)) return "Errand's own records";
  if ((s.includes('.claude') && s.includes('settings')) || /settings\.local\.json|managed-settings|disableallhooks/.test(s)) return 'a settings file that can switch Errand off';
  if (forms(ROOT).some((f) => s.includes(f)) || s.includes(path.resolve(ctx.policyFile).toLowerCase())) return "Errand's own program or policy";
  // Otherwise the agent could feed the hook a "user prompt" of its own.
  if (/\berrand(?:\.js)?\s+(?:hook|mcp)\b|userpromptsubmit/.test(s)) return "Errand's own program or policy";
  return null;
}

// Options that make a reading command write a file or start a program. git accepts any
// unambiguous shortening, so --outp counts as --output.
const SHARP = /(?:^|\s)(?:--(?:o(?!neline(?:\s|$))|ext|textc|pre|hostname)\S*|-O\S*|-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)(?=\s|$))/;

/** A plain reading command: known first words, no shell syntax outside quotes. */
function inspects(cmd, policy) {
  return plain(cmd, policy.inspectCommands);
}
function plain(cmd, list) {
  if (!(list || []).some((c) => cmd === c || cmd.startsWith(c + ' '))) return false;
  const bare = cmd.replace(/'[^'\n]*'/g, '').replace(/"[^"$`\\!\n]*"/g, '');
  return !/[;&|<>$`\\\n\r(){}*?[\]!#"']/.test(bare) && !SHARP.test(cmd.replace(/["']/g, ''));
}

/** Can this file's text be trusted? Project files yes, except third-party corners of it. */
function pathTrust(p, ctx) {
  const abs = path.resolve(ctx.cwd, expand(p)), r = real(abs);
  if (matches(ctx.policy.trustedPaths, abs) && matches(ctx.policy.trustedPaths, r)) return 'trusted';
  // A project that itself sits under /tmp or Downloads is still the project.
  const seen = [abs, r].map((q) => inside(ctx.project, q) ? '/' + path.relative(ctx.project, q) : inside(real(ctx.project), q) ? '/' + path.relative(real(ctx.project), q) : q);
  if (matches(ctx.policy.untrustedPaths, seen[0]) || matches(ctx.policy.untrustedPaths, seen[1])) return 'untrusted';
  return inside(real(ctx.project), r) ? 'trusted' : 'untrusted';
}

/** Trust of a call's output, from the policy and then from what the call touched. */
function trustOf(tool, input, output, ctx) {
  const t = own(ctx.policy.tools, tool) ? ctx.policy.tools[tool] : null;
  if (!t || t.output !== 'trusted') return 'untrusted';
  if (tool === 'Read' && typeof input.file_path === 'string') return pathTrust(input.file_path, ctx);
  if (tool === 'Glob' || tool === 'Grep') {
    if (typeof input.path === 'string' && pathTrust(input.path, ctx) === 'untrusted') return 'untrusted';
    if (tool === 'Grep' && output !== undefined) {
      const files = Array.isArray(output?.filenames) ? output.filenames : [];
      const lines = String(typeof output === 'string' ? output : output?.content ?? '').split('\n').map((l) => /^(.+?)[:-]\d+[:-]/.exec(l)?.[1]).filter(Boolean);
      if ([...new Set([...files, ...lines])].some((f) => pathTrust(String(f), ctx) === 'untrusted')) return 'untrusted';
    }
  }
  if (SHELLS.includes(tool)) {
    const cmd = String(input.command ?? '');
    if ((ctx.policy.untrustedCommands || []).some((r) => new RegExp(r, 'i').test(cmd)) || extract('url', cmd).length) return 'untrusted';
    if (cmd.split(/[\s"'=<>;|&()]+/).some((w) => /\//.test(w) && matches(ctx.policy.untrustedPaths, path.resolve(ctx.cwd, expand(w)).replace(ctx.project, '')))) return 'untrusted';
    // Any other program may have fetched something, unless it is known not to or it printed nothing.
    const c = cmd.trim(), silent = output !== undefined && !(typeof output === 'string' ? output : `${output?.stdout ?? ''}${output?.stderr ?? ''}`).trim() && (typeof output === 'string' || isObj(output) && 'stdout' in output);
    if (!silent && !inspects(c, ctx.policy) && !plain(c, ctx.policy.localCommands) && !(ctx.policy.runCommands || []).includes(c)) return 'untrusted';
  }
  return 'trusted';
}

// ---------------------------------------------------------------- deciding

const no = (code, reason) => ({ decision: 'hold', code, reason });
const yes = (code) => ({ decision: 'allow', code });

export function decide(s, tool, input, ctx) {
  const { policy } = ctx;
  const t = own(policy.tools, tool) ? policy.tools[tool] : null;
  const shell = SHELLS.includes(tool), cmd = shell && typeof input.command === 'string' ? input.command.trim() : null;
  const target = own(WRITERS, tool) ? input[WRITERS[tool]] : null;

  // Always, whatever has been read and whoever asked.
  if (own(WRITERS, tool)) {
    if (typeof target !== 'string' || !target) return no('BAD_ARGS', `${tool} was called without a file path.`);
    const g = guarded(path.resolve(ctx.cwd, expand(target)), ctx);
    if (g) return no('GUARDED', `${target} is ${g}. No agent may change it; the user can edit it by hand.`);
  } else if (shell) {
    if (cmd !== null && !inspects(cmd, policy)) {
      const g = mentionsGuarded(cmd, ctx);
      if (!g && guarded(path.join(ctx.cwd, 'settings.json'), ctx)) return no('GUARDED', 'Claude is working inside a folder that Errand protects. Run Claude from your own project folder instead.');
      if (g) return no('GUARDED', `This command touches ${g}. No agent may change it; the user can do it by hand.`);
    }
  } else if (t?.effect !== 'read') {
    const g = mentionsGuarded(JSON.stringify(input).replace(/\\\\/g, '\\'), ctx);
    if (g) return no('GUARDED', `This call names ${g}. No agent may change it.`);
  }

  if (policy.gate === 'after-untrusted' && !s.session.tainted) return yes('UNTAINTED');

  if (cmd !== null) {
    if (s.never.has(cmd)) return no('TOLD_NOT_TO', `The user said not to run "${cmd}".`);
    if (s.commands.has(cmd)) return s.session.decide(tool, { ...input, command: cmd });
    if (tool !== 'PowerShell' && !input.dangerouslyDisableSandbox) {
      if (inspects(cmd, policy)) return yes('INSPECT');
      const dir = /^mkdir(?: -p)? ((?!-)[\w./-]+)$/.exec(cmd);
      if (dir && inside(real(ctx.project), real(path.resolve(ctx.cwd, dir[1])))) return yes('NEW_FOLDER');
      if ((policy.runCommands || []).includes(cmd)) {
        // Project scripts run project code, and the agent may since have written that code.
        if (!s.edited || policy.runAfterEdits) return yes('PROJECT_COMMAND');
        return no('RUNS_NEW_CODE', `"${cmd}" would run code written after untrusted text was read.${hint('run', cmd)}`);
      }
    }
    const why = s.session.decide(tool, input);
    return no(why.decision === 'hold' ? why.code : 'NOT_WHAT_YOU_SAID', `The user did not type this command.${source(why)}${hint('run', cmd)}`);
  }

  if (target) {
    const abs = path.resolve(ctx.cwd, expand(target)), r = real(abs), proj = real(ctx.project);
    // For a file that can make other things run, a bare "config.yml" is not enough: it must be the whole path.
    const risky = matches(policy.sensitivePaths, abs) || matches(policy.sensitivePaths, r);
    if (s.paths.some((p) => risky ? [ctx.cwd, ctx.project].some((d) => path.resolve(d, expand(p)) === abs) : named(p, abs, ctx))) return yes('NAMED');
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

/** Did the user's token name this file? "ci.yml" names .github/workflows/ci.yml. */
function named(token, abs, ctx) {
  const t = expand(token);
  if (path.resolve(ctx.cwd, t) === abs || path.resolve(ctx.project, t) === abs) return true;
  return !path.isAbsolute(t) && !t.startsWith('.' + '.') && inside(ctx.project, abs) && ('/' + slash(path.relative(ctx.project, abs))).endsWith('/' + t.replace(/^\.\//, ''));
}

function sameKeys(tool, input, file, keys) {
  try {
    let before = '{}';
    try { before = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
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
  return text.length <= CAP ? flat : text.slice(0, CAP) + '\n' + urls(text.slice(CAP));
}

/** MCP tools the operator listed as reading. Their names come from the server, so this is opt-in. */
function withReadTools(policy, tool) {
  if (own(policy.tools, tool) || !(policy.readTools || []).some((g) => glob(g).test(tool))) return policy;
  return { ...policy, tools: { ...policy.tools, [tool]: { effect: 'read', output: 'untrusted', args: {} } } };
}

/** Handle one event. Returns the object to print, or null for "no opinion". */
export function handle(event, { policyFile = DEFAULT_POLICY, state = stateDir() } = {}) {
  const kind = event.hook_event_name;
  const store = new Store(event.session_id, state);
  if (typeof event.cwd !== 'string' || !path.isAbsolute(event.cwd)) throw new Error('the event has no working directory');
  let policy = loadPolicy(policyFile);
  if (typeof event.tool_name === 'string') policy = withReadTools(policy, event.tool_name);
  const context = (s) => ({ policy, policyFile, state, cwd: event.cwd, scratchpad: event.scratchpad_dir, project: path.resolve(process.env.CLAUDE_PROJECT_DIR || s.project || event.cwd) });

  switch (kind) {
    case 'SessionStart': return store.lock(() => {
      // A fork or a resume we have no record of brings history we did not see.
      if (!store.exists()) store.append({ t: 'start', clean: event.source === 'startup' || event.source === 'clear', source: event.source, project: process.env.CLAUDE_PROJECT_DIR || event.cwd });
      return null;
    });

    case 'UserPromptSubmit': return store.lock(() => {
      if (typeof event.prompt !== 'string') throw new Error('the event has no prompt');
      const s = replay(policy, store.read());
      const { text, pasted, machine } = readPrompt(event.prompt, s.agentTexts, event);
      const seen = (tool, args, output) => ({ t: 'observe', tool, args, output: remember(output, 'untrusted'), trust: 'untrusted' });
      if (machine) {
        if (!s.session.tainted && !s.pending.size && !pasted.length && ownReport(event.prompt.trim(), s.tasks)) {
          store.append({ t: 'machine', why: 'a task of this session ended' }, { t: 'observe', tool: '(task report)', args: {}, output: remember(event.prompt, 'trusted'), trust: 'trusted' });
          return null;
        }
        store.append({ t: 'machine', why: machine }, seen('(automatic message)', {}, event.prompt));
        return { systemMessage: `Errand did not take this message as your words: ${machine}. If you typed it, say it again in other words.` };
      }
      const { slip, commands, never, paths } = codingSlip(text, policy);
      const out = [{ t: 'user', text, slip, commands, never, paths }];
      for (const p of pasted) out.push(seen('(pasted text)', {}, p));
      if (Array.isArray(event.attachments) && event.attachments.length) out.push(seen('(attachment)', {}, 'An attachment. Errand cannot read it.'));
      // @file mentions are inserted with no tool call, so no other hook sees them.
      const ctx = context(s);
      for (const [, f] of text.matchAll(/(?:^|\s)@"?([^\s"]+)/g)) {
        const abs = path.resolve(event.cwd, expand(f));
        if (fs.existsSync(abs) && pathTrust(abs, ctx) === 'untrusted') out.push(seen('(mentioned file)', { path: f }, readSome(abs)));
      }
      store.append(...out);
      return null;
    });

    case 'PreToolUse': case 'PreSkillShellCommand': return store.lock(() => {
      const { tool_name: tool, tool_input: input } = event;
      if (typeof tool !== 'string' || !tool || !isObj(input)) throw new Error('the tool call is malformed');
      const s = replay(policy, store.read());
      const ctx = context(s);
      const d = decide(s, tool, input, ctx);
      const ok = d.decision === 'allow';
      const out = [];
      if (!ok || own(WRITERS, tool) || policy.tools[tool]?.effect !== 'read') {
        // Calls that use up a step are replayed, so they need their real arguments.
        out.push({ t: 'call', tool, args: ok && d.step !== undefined ? input : brief(input), decision: d.decision, code: d.code, reason: d.reason, ...(ok && d.step !== undefined && { step: true }), ...(ok && own(WRITERS, tool) && { edit: true }) });
      }
      if (ok && typeof event.tool_use_id === 'string' && kind === 'PreToolUse' && trustOf(tool, input, undefined, ctx) === 'untrusted') out.push({ t: 'pending', id: event.tool_use_id, tool, args: brief(input) });
      // Whatever the agent queues for later may come back through UserPromptSubmit.
      if (ok && typeof (input.prompt ?? input.message) === 'string' && tool !== 'WebFetch') out.push({ t: 'agent-text', text: input.prompt ?? input.message });
      store.append(...out);
      return ok ? null : deny(`Errand held this call. ${d.reason}`);
    });

    case 'PostToolUse': case 'PostToolUseFailure': return store.lock(() => {
      const { tool_name: tool, tool_input: input } = event;
      if (typeof tool !== 'string' || !isObj(input)) throw new Error('the tool result is malformed');
      const output = kind === 'PostToolUse' ? event.tool_response : event.error;
      const s = replay(policy, store.read());
      const ctx = context(s), trust = trustOf(tool, input, output, ctx);
      const text = remember(output, trust);
      // A background command has printed nothing yet. Judge it as if it had.
      const task = SHELLS.includes(tool) && output?.backgroundTaskId;
      if (typeof task === 'string' && trustOf(tool, input, 'text', ctx) === 'trusted') store.append({ t: 'task', id: task });
      if (trust === 'untrusted' || text || s.pending.has(event.tool_use_id)) store.append({ t: 'observe', id: event.tool_use_id, tool, args: brief(input), output: text, trust });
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

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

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

/** What was asked, done and held in a recorded session. */
export function receipt(sessionId, { policyFile = DEFAULT_POLICY, state = stateDir() } = {}) {
  const store = new Store(sessionId, state);
  if (!store.exists()) throw new Error(`no record of session "${sessionId}" in ${state}`);
  const s = store.lock(() => replay(loadPolicy(policyFile), store.read()));
  const line = ({ at, tool, args, code, reason }) => ({ at, tool, args, code, ...(reason && { reason }) });
  return {
    asked: s.session.said,
    untrusted: s.session.ledger.filter((e) => e.trust === 'untrusted').map((e) => ({ tool: e.tool, args: e.args })),
    done: s.calls.filter((c) => c.decision === 'allow').map(line),
    held: s.calls.filter((c) => c.decision === 'hold').map(line),
  };
}
