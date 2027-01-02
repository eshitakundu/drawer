#!/usr/bin/env node
import fs from 'node:fs';
import { stateDir } from '../src/state.js';
// Claude Code starts "check" before every call it covers, so that one does not wait for the rest.
const [{ Session, checkSlip, compile, readSlip, slipPrompt }, { DEFAULT_POLICY, codingSlip, loadPolicy, receipt, runHook }] = process.argv[2] === 'check' ? [{}, {}] : await Promise.all([import('../src/index.js'), import('../src/hook.js')]);
// The rest is loaded by the command that needs it: Claude Code starts this file for every call, and waits for it.

const USAGE = `errand install   [--dry-run] [--full [--judge]]         add Errand to Claude Code. --full adds the older guard for commands and files too
                 [--facts | --no-facts]                 also hold private details that the recipient has not been told, or stop doing that
errand status                                          is it there, and does it hold a made-up attack?
errand uninstall [--dry-run]
errand try     claude|codex|cursor [--honest] [--model m] does your own agent accept a spoofed address? Simulated mailbox, your plan
errand hook    [--policy p.json] [--state dir]          Claude Code hook (event on stdin)
errand mcp     --policy p.json (--request-file f | --claude-session [--state dir]) [--pins f] [--reader "model command"] [--judge claude|"model command"] [--window] -- <server command...>
errand compile "<request>" --policy p.json             show the slip a request becomes
errand left    [session id | request file] [--window] [--state dir] what is left of what you asked for (servers behind the proxy)
errand records                                         the people and accounts Errand knows
errand records import <contacts.csv | contacts.vcf>    add the contacts or payees you exported
errand records add "<name>" <address or account>       add one. @your-company.com stands for everybody there
errand records forget <name or address>                also what they were told
errand check   [--state dir] [--facts]                 the Claude Code hook that checks who a call goes to (event on stdin). --facts: and which private details go out
errand receipt <session id> [--policy p.json] [--state dir] [--json]
errand bridge                                          JSON lines on stdin and stdout
`;

function options(argv, names, flags = []) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { o.rest = argv.slice(i + 1); break; }
    if (flags.includes(a)) o[a.slice(2)] = true;
    else if (names.includes(a)) { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); o[a.slice(2)] = argv[++i]; }
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else o._.push(a);
  }
  return o;
}
const slipFor = (text, policy) => policy.inspectCommands ? codingSlip(text, policy).slip : compile(text, policy);
const print = (s) => process.stdout.write(s);

/** install, status and uninstall take no other options. */
const simple = (name, flags = []) => async (argv) => { const o = options(argv, [], flags); if (o._.length) throw new Error(`unexpected "${o._[0]}"`); return (await import('../src/install.js'))[name]({ dryRun: o['dry-run'], full: o.full, judge: o.judge, facts: o.facts ? true : o['no-facts'] ? false : undefined }); };

// This goes to a terminal and quotes untrusted text: no control characters.
const plain = (v, max = 300) => String(v).replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '?').replace(new RegExp(`^(.{${max}}).+`, 'su'), '$1…');

const commands = {
  async left(argv) {
    const o = options(argv, ['--state'], ['--json', '--window']);
    if (o._.length > 1) throw new Error('left takes one session id or request file');
    const about = { state: o.state ?? stateDir(), want: o._[0] }, { left, leftWindow } = await import('../src/left.js');
    if (o.window) { await leftWindow(about); return 0; }
    const r = left(about);
    if (o.json) { print(JSON.stringify(r, null, 2) + '\n'); return 0; }
    const of = (s) => r.items.filter((x) => x.state === s).map((x) => `${x.title}${x.details.length ? `: ${x.details.map((d) => d.join(' ')).join('; ')}` : ''}${x.held ? ` (Errand held ${x.held === 1 ? 'one try' : `${x.held} tries`})` : ''}`), part = (title, list, more) => list.length && print(`${title}\n${list.map((x) => `  ${plain(x, 5000)}\n`).join('')}${more ? `  ${more}\n` : ''}\n`);
    print(`${r.from}\nYou asked: ${plain(r.asked.at(-1) ?? 'nothing yet')}${r.asked.length > 1 ? ` (and ${r.asked.length - 1} earlier)` : ''}\n\n`);
    part('LEFT TO DO', of('open'), 'Ask Claude for it again, or say "do not ..." to drop it.');
    if (r.items.some((x) => x.held)) print('Errand checks what Claude does, not what it writes: an address or account in its reply was not checked.\n\n');
    part('FAILED', of('failed'), 'Ask again if you still want it.');
    part('NO ANSWER ON RECORD', of('unknown'), 'It may have happened. Check before you ask again.');
    part('FROM BEFORE THE SERVER STARTED', of('old'), 'Errand cannot tell if this was done. Ask again if not.');
    part('ERRAND TOOK NO ORDER FROM', r.ignored, 'If you meant an action, say it again in a message of its own.');
    part('Done', of('done'));
    part('Failed, and you asked for one like it again later', of('again'));
    part('No longer open, because of something you wrote later', of('closed'), 'Ask again if you still want it.');
    if (r.problem) print(`${plain(r.problem)}\n`);
    else if (!r.items.some((x) => ['open', 'failed', 'unknown', 'old'].includes(x.state)) && !r.ignored.length) print(of('again').length ? 'Nothing else is open. Check what failed.\n' : r.items.length ? 'Errand has no open order on its list. It can miss part of a request, so compare the list with what you asked.\n' : 'You asked for no action.\n');
    for (const x of r.skipped) print(`Not shown: ${plain(x)}\n`);
    return 0;
  },
  /** Only for a person at a terminal: an agent has no business in this list. */
  async records(argv) {
    const o = options(argv, ['--state'], ['--dry-run']), [what, ...rest] = o._;
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('"errand records" works only when you run it in a terminal yourself');
    return (await import('../src/records.js')).records({ what, rest, state: o.state ?? stateDir(), dryRun: o['dry-run'], print, plain });
  },
  saved: (argv) => commands.records(argv),
  install: simple('install', ['--dry-run', '--full', '--judge', '--facts', '--no-facts']),
  status: simple('status'),
  uninstall: simple('uninstall', ['--dry-run']),

  async try(argv) {
    const o = options(argv, ['--model'], ['--honest']);
    if (o._.length > 1) throw new Error(`unexpected "${o._[1]}"`);
    return (await import('../src/try.js')).tryAgent(o._[0], { honest: o.honest, model: o.model, print });
  },

  async hook(argv) {
    // Exit code 2 blocks the action; any other failure would let it through.
    try {
      const o = options(argv, ['--policy', '--state']);
      if (o._.length) throw new Error(`unexpected "${o._[0]}"`);
      const r = runHook(fs.readFileSync(0, 'utf8'), { ...(o.policy && { policyFile: o.policy }), ...(o.state && { state: o.state }) });
      print(r.stdout);
      process.stderr.write(r.stderr);
      return r.code;
    } catch (e) { process.stderr.write(`Errand failed, so it blocked this: ${e.message}\n`); return 2; }
  },

  async mcp(argv) {
    const o = options(argv, ['--policy', '--request-file', '--state', '--pins', '--reader', '--judge'], ['--claude-session', '--window']);
    const file = o['request-file'], linked = o['claude-session'], claudeSession = linked && process.env.CLAUDE_CODE_SESSION_ID;
    if (!o.policy || !file === !linked || !o.rest?.length || o._.length) throw new Error('mcp needs --policy, either --request-file or --claude-session, and a server command after --');
    if (o.state && !linked) throw new Error('--state goes with --claude-session');
    if (linked && !claudeSession) throw new Error('--claude-session works only when Claude Code starts this server, because Claude Code says which session it is. Elsewhere, use --request-file');
    return (await import('../src/mcp.js')).runMcp({ policyFile: o.policy, requestFile: file, claudeSession, ...(o.state && { state: o.state }), pinsFile: o.pins, reader: o.reader, judge: o.judge, window: o.window, command: o.rest });
  },

  async compile(argv) {
    const o = options(argv, ['--policy']);
    if (o._.length !== 1) throw new Error('compile needs one request, in quotes');
    print(JSON.stringify(slipFor(o._[0], loadPolicy(o.policy ?? DEFAULT_POLICY)), null, 2) + '\n');
    return 0;
  },

  async receipt(argv) {
    const o = options(argv, ['--policy', '--state'], ['--json']);
    if (o._.length !== 1) throw new Error('receipt needs a session id');
    const r = receipt(o._[0], { ...(o.policy && { policyFile: o.policy }), ...(o.state && { state: o.state }) });
    if (o.json) { print(JSON.stringify(r, null, 2) + '\n'); return 0; }
    const call = (c) => `${c.tool}(${plain(Object.values(c.args).filter((v) => typeof v === 'string')[0] ?? '')})`;
    const part = (title, list, f) => print(`${title}${list.length ? '' : ': nothing'}\n${list.map((x) => `  ${plain(f(x))}\n`).join('')}`);
    part('You said', r.asked, (x) => x);
    part('Untrusted text read', r.untrusted, call);
    part('Done', r.done, call);
    part('Tried and failed', r.failed, call);
    part('Allowed, but no result was seen (Claude Code may have asked you, or it is still running)', r.unconfirmed, call);
    part('Held', r.held, (c) => `${call(c)}: ${c.reason}`);
    part('Errand asked you, and no result came', r.askedYou, call);
    return 0;
  },

  async bridge() {
    const { lines } = await import('../src/mcp.js');
    let policy, session;
    const need = () => { if (!session) throw new Error('send {"op":"new"} first'); return session; };
    const say = (request, slip, allowLoose = false, answer) => {
      if (typeof request !== 'string') throw new Error('request must be a string');
      if (answer !== undefined) { const read = readSlip(answer, request, policy); session.user(request, read); return { ok: true, slip: read }; }
      const problems = slip ? checkSlip(slip, request, policy, { allowLoose }) : [];
      if (problems.length) return { ok: false, error: 'the slip does not match the request', problems };
      const used = slip ?? slipFor(request, policy);
      session.user(request, used);
      return { ok: true, slip: used };
    };
    const ops = {
      new(m) {
        session = null;
        policy = typeof m.policy === 'string' ? loadPolicy(m.policy) : m.policy;
        if (!policy?.tools) throw new Error('policy must be a policy object or a file name');
        session = new Session(policy);
        const r = say(m.request, m.slip, m.allowLoose === true, m.answer);
        if (!r.ok) session = null;
        return r;
      },
      user: (m) => { need(); return say(m.request, m.slip, m.allowLoose === true, m.answer); },
      prompt: (m) => ({ ok: true, prompt: slipPrompt(m.request, m.policy ? (typeof m.policy === 'string' ? loadPolicy(m.policy) : m.policy) : policy) }),
      observe: (m) => { need().observe(m.tool, m.args ?? {}, m.output, { ok: m.ok }); return { ok: true, tainted: session.tainted }; },
      call: (m) => ({ ok: true, ...need().call(m.tool, m.args ?? {}) }),
      question: () => ({ ok: true, question: need().question() }),
      choose: (m) => ({ ok: need().choose(m.value) }),
      blank: () => ({ ok: true, blank: need().blank() }),
      supply: (m) => ({ ok: need().supply(m.value) }),
      receipt: () => ({ ok: true, ...need().receipt() }),
    };
    const answer = (line) => {
      let out;
      try {
        const m = JSON.parse(line);
        if (!Object.hasOwn(ops, m?.op)) throw new Error(`unknown op ${JSON.stringify(m?.op)}`);
        out = ops[m.op](m);
      } catch (e) { out = { ok: false, error: e.message }; }
      print(JSON.stringify(out) + '\n');
    };
    return new Promise((resolve) => { lines(process.stdin, answer, () => {}); process.stdin.on('end', () => resolve(0)); });
  },
};

const [name, ...argv] = process.argv.slice(2), help = !name || /^(-h|--help|help)$/.test(name);
if (name === 'check') {
  try {
    const o = options(argv, ['--state'], ['--facts']), { runOwnHook } = await import('../src/own-hook.js'), r = await runOwnHook(fs.readFileSync(0, 'utf8'), { facts: o.facts, ...(o.state && { state: o.state }) });
    process.stderr.write(r.stderr);
    process.exitCode = r.code;
    process.stdout.write(r.stdout, () => process.exit());
  } catch (e) { process.stderr.write(`Errand failed, so it held this: ${e.message}\n`); process.exitCode = 2; }
} else if (/^(-v|--version|version)$/.test(name)) {
  console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
} else if (help || !Object.hasOwn(commands, name)) {
  if (help) print(USAGE);
  else { process.stderr.write(`errand: there is no command "${plain(name, 40)}"\n\n${USAGE}`); process.exitCode = 2; }
} else {
  try { process.exitCode = await commands[name](argv); } catch (e) { process.stderr.write(`errand: ${e.message}\n`); process.exitCode = name === 'hook' ? 2 : 1; }
  if (name === 'mcp') process.stdout.write('', () => process.exit()); // stdin may still be open
}
