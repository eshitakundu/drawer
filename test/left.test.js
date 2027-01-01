import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runHook } from '../src/hook.js';
import { DEFAULT_POLICY, loadPolicy } from '../src/policy.js';
import { noQuestion } from '../fixture/no-question.js';

const test = (name, fn) => nodeTest(name, { timeout: 30_000 }, fn), here = (p) => fileURLToPath(new URL(p, import.meta.url));
const BIN = here('../bin/errand.js'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-left-')), POLICY = noQuestion(TMP);
const running = new Set(); // a failed test must not leave a proxy behind
nodeTest.after(async () => { for (const p of running) { p.stdin.end(); await p.ended; } fs.rmSync(TMP, { recursive: true, force: true }); });
const HOOK = path.join(TMP, 'hook.json'), SERVER = path.join(TMP, 'server.mjs');
fs.writeFileSync(HOOK, JSON.stringify({ ...loadPolicy(DEFAULT_POLICY), readTools: ['mcp__office__*'] }));
const IBAN = 'GB29NWBK60161331926819', BAD = 'DE89370400440532013000';
// Emails to "fail" are refused by the server, and those to "gone" end it without an answer.
fs.writeFileSync(SERVER, `import rl from 'node:readline';
for await (const l of rl.createInterface({ input: process.stdin })) { const m = JSON.parse(l), a = m.params?.arguments ?? {}, to = String(a.to ?? '');
  if (to.startsWith('gone')) process.exit(0);
  if (m.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { tools: ['read_file', 'pay', 'send_email', 'delete_file'].map((name) => ({ name, inputSchema: { type: 'object' } })) } : { content: [{ type: 'text', text: a.path ? 'Total due: 5 EUR\\nPay to IBAN: ${BAD}' : 'ok' }], isError: to.startsWith('fail') } })); }`);

let n = 0;
function world() {
  const state = path.join(TMP, `s${++n}`), session = `session-${n}`, cwd = path.join(TMP, 'proj');
  fs.mkdirSync(cwd, { recursive: true });
  const event = (e) => runHook(JSON.stringify({ session_id: session, cwd, ...e }), { state, policyFile: HOOK });
  event({ hook_event_name: 'SessionStart', source: 'startup' });
  return {
    state, session, say: (prompt) => event({ hook_event_name: 'UserPromptSubmit', prompt }), over: () => event({ hook_event_name: 'Stop' }),
    async proxy(...from) {
      const p = spawn(process.execPath, [BIN, 'mcp', '--policy', POLICY, ...(from.length ? from : ['--claude-session']), '--', process.execPath, SERVER], { env: { ...process.env, CLAUDE_CODE_SESSION_ID: session, ERRAND_STATE_DIR: state }, stdio: ['pipe', 'pipe', 'ignore'] });
      const got = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator](), ended = new Promise((ok) => p.on('exit', () => { running.delete(p); ok(); }));
      running.add(Object.assign(p, { ended }));
      let id = 0;
      const ask = async (method, params, answer = true) => { p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n'); return answer ? JSON.parse((await got.next()).value) : ended; };
      await ask('tools/list', {});
      return {
        call(tool, args, answer) {
          const use = `t${n}-${++id}`;
          event({ hook_event_name: 'PreToolUse', tool_name: `mcp__office__${tool}`, tool_input: args, tool_use_id: use });
          return ask('tools/call', { name: tool, arguments: args, _meta: { 'claudecode/toolUseId': use } }, answer).then((m) => m?.result?.content[0].text);
        },
        close: () => { p.stdin.end(); return ended; },
      };
    },
    left: (...a) => { const r = spawnSync(process.execPath, [BIN, 'left', '--state', state, ...a], { encoding: 'utf8' }); return r.stdout + r.stderr; },
  };
}
const mail = (to) => ({ to: [to], subject: 'Hi', body: 'hello' }), pay = { iban: IBAN, amount: 5 };

test('what was asked and not done is shown after everything was closed, and looking changes nothing', async () => {
  const w = world(), p = await w.proxy();
  w.say(`Pay 5 EUR to ${IBAN}. Email bob@acme.com a hello.`);
  assert.equal(await p.call('pay', pay), 'ok');
  w.over();
  await p.close();
  const files = () => fs.readdirSync(path.join(w.state, 'pins')).sort().map((f) => [f, fs.readFileSync(path.join(w.state, 'pins', f), 'utf8')]), before = files(), out = w.left();
  assert.match(out, /LEFT TO DO\n {2}Send an email: to bob@acme\.com\n/);
  assert.match(out, new RegExp(`Done\\n {2}[^\\n]*iban ${IBAN}; amount 5\\n`));
  assert.deepEqual(files(), before);
  const q = await w.proxy();
  assert.match(await q.call('pay', pay), /held/);
  assert.equal(await q.call('send_email', mail('bob@acme.com')), 'ok');
  await q.close();
  assert.match(w.left(w.session), /no open order on its list. It can miss part of a request/);
});

test('a message after which the agent did nothing is shown too', async () => {
  const w = world(), p = await w.proxy();
  w.say('Email bob@acme.com a hello.');
  w.over();
  await p.close();
  assert.match(w.left(), /LEFT TO DO\n {2}Send an email: to bob@acme\.com\n/);
  await (await w.proxy()).close(); // a second start, still without a call
  assert.match(w.left(), /LEFT TO DO\n {2}Send an email: to bob@acme\.com\n/);
});

test('a value from a file that was held does not come back here', async () => {
  const w = world(), p = await w.proxy();
  w.say(`Pay 5 EUR to ${IBAN}. Read inv.txt.`);
  await p.call('read_file', { path: 'inv.txt' });
  assert.match(await p.call('pay', { iban: BAD, amount: 5 }), /held/);
  await p.close();
  const out = w.left();
  assert.match(out, /LEFT TO DO\n[^\n]*GB29NWBK60161331926819[^\n]*\(Errand held one try\)/);
  assert.doesNotMatch(out + w.left('--json'), new RegExp(BAD));
});

test('failed, unanswered, taken back and not understood each have their own place', async () => {
  const w = world(), p = await w.proxy();
  w.say('Email fail@acme.com a hello.');
  await p.call('send_email', mail('fail@acme.com'));
  w.say('Delete old.txt.');
  w.say('Do not delete old.txt.');
  w.say('Kindly see to the thing with Anna.');
  w.say('Email gone@acme.com a hello.');
  await p.call('send_email', mail('gone@acme.com'), false);
  const out = w.left();
  assert.match(out, /FAILED\n {2}Send an email: to fail@acme\.com/);
  assert.match(out, /NO ANSWER ON RECORD\n {2}Send an email: to gone@acme\.com/);
  assert.match(out, /No longer open[^\n]*\n[^\n]*old\.txt/);
  assert.match(out, /ERRAND TOOK NO ORDER FROM\n[^\n]*Anna/);
  assert.doesNotMatch(out, /no open order|LEFT TO DO/);
});

test('a request file works as well, and nothing on record is said plainly', async () => {
  const w = world(), f = path.join(TMP, 'request.txt');
  assert.match(w.left(), /no server has run behind the proxy yet/);
  fs.writeFileSync(f, 'Email bob@acme.com a hello.\n', { mode: 0o600 });
  const p = await w.proxy('--request-file', f);
  await p.close();
  assert.match(w.left(f), /LEFT TO DO\n {2}Send an email: to bob@acme\.com\n/);
  assert.match(w.left('nowhere.txt'), /no record of "nowhere.txt"/);
});

test('a held try is shown only at the order it was for, and a failure the user asked again for is not left', async () => {
  const w = world(), p = await w.proxy();
  w.say('Email bob@acme.com a hello.');
  assert.match(await p.call('send_email', mail('eve@acme.com')), /held/);
  assert.equal(await p.call('send_email', mail('bob@acme.com')), 'ok');
  w.say('Email anna@acme.com a hello.');
  assert.match(w.left(), /to anna@acme\.com\n/);
  await p.call('send_email', mail('anna@acme.com'));
  w.say('Email fail@acme.com a hello.');
  await p.call('send_email', mail('fail@acme.com'));
  assert.match(w.left(), /FAILED/);
  w.say('Email fail@acme.com a hello.');
  const out = w.left();
  assert.match(out, /LEFT TO DO\n {2}Send an email: to fail@acme\.com\n/);
  assert.match(out, /Failed, and you asked for one like it again later\n {2}Send an email: to fail/);
  assert.doesNotMatch(out, /FAILED/);
  await p.close();
});

test('the window shows the same, keeps up, takes no orders, and ends when it is closed', async () => {
  const { leftWindow } = await import('../src/left.js'), w = world(), p = await w.proxy();
  w.say('Email bob@acme.com a <b>hello</b>.');
  let url;
  const ended = leftWindow({ state: w.state }, { open: (u) => { url = new URL(u); } });
  while (!url) await new Promise((r) => setTimeout(r, 10));
  const page = await (await fetch(url)).text(), key = page.match(/'x-errand':'([^']+)'/)[1], ask = (at, more) => fetch(url.origin + at, { headers: { 'x-errand': key }, ...more });
  assert.doesNotMatch(page, /<b>hello|NONCE|PAGEKEY|\/\*ASK/);
  const value = new Function(`return ${/const value=(.*);/.exec(page)[1]}`)();
  assert.deepEqual([['iban', 'from invoice.txt'], ['iban', IBAN]].map(value), ['IBAN from invoice.txt', 'IBAN GB29 NWBK 6016 1331 9268 19']);
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url.origin + '/left')).status, 403);
  assert.equal((await ask('/answer', { method: 'POST', body: '{"value":"x"}' })).status, 403);
  const stop = new AbortController();
  const open = await ask('/open', { signal: stop.signal }); // kept: Node closes the connection of a response nobody holds, and that closes the window
  assert.deepEqual((await (await ask('/left')).json()).items.map((x) => x.state), ['open']);
  await p.call('send_email', mail('bob@acme.com'));
  assert.deepEqual((await (await ask('/left')).json()).items.map((x) => x.state), ['done']);
  assert.equal(open.status, 200);
  stop.abort();
  await ended;
  await p.close();
});

test('it never calls something done that is not, or left when it may have run', async () => {
  const w = world(), p = await w.proxy(), send = (to, subject) => p.call('send_email', { ...mail(to), subject });
  w.say('Email fail@acme.com about the rent. Email fail@acme.com about the party.');
  await send('fail@acme.com', 'rent');
  assert.match(w.left(), /LEFT TO DO[^]*FAILED\n {2}Send an email: to fail@acme\.com/); // not hidden by the one still open
  w.say(`Pay 5 EUR to ${IBAN}.`);
  const use = 'lost-1', hook = (e) => runHook(JSON.stringify({ session_id: w.session, cwd: TMP, tool_name: 'mcp__office__pay', tool_input: pay, tool_use_id: use, ...e }), { state: w.state, policyFile: HOOK });
  hook({ hook_event_name: 'PreToolUse' });
  hook({ hook_event_name: 'PostToolUse', tool_response: 'ok' });
  await p.close();
  for (const f of fs.readdirSync(path.join(w.state, 'pins'))) if (f.endsWith('.ran')) fs.rmSync(path.join(w.state, 'pins', f));
  const out = w.left();
  assert.match(out, /NO ANSWER ON RECORD\n[^\n]*payment/);
  assert.doesNotMatch(out.split('NO ANSWER')[0], /Pay a bank/);
});

test('another session, another policy, a bad file or a killed look does not hide what is left', async () => {
  const w = world(), pins = path.join(w.state, 'pins'), p = await w.proxy();
  w.say('Email bob@acme.com a hello.');
  await p.close();
  const how = fs.readdirSync(pins).find((f) => f.endsWith('.how')), about = JSON.parse(fs.readFileSync(path.join(pins, how), 'utf8'));
  // A session that was only opened, later.
  runHook(JSON.stringify({ session_id: 'other', cwd: TMP, hook_event_name: 'SessionStart', source: 'startup' }), { state: w.state, policyFile: HOOK });
  fs.writeFileSync(path.join(pins, 'other-0a.how'), JSON.stringify({ ...about, session: 'other', born: 0 }));
  fs.writeFileSync(path.join(pins, 'bad-0b.how'), '{"pol');
  fs.mkdirSync(path.join(pins, 'left-old'));
  fs.utimesSync(path.join(pins, 'left-old'), 1, 1);
  assert.match(w.left(), new RegExp(`^${w.session}\n[^]*LEFT TO DO\n {2}Send an email: to bob@acme\\.com`));
  assert.ok(!fs.existsSync(path.join(pins, 'left-old')));
  // A cut file does not stop the server either.
  fs.writeFileSync(path.join(pins, how), '');
  const q = await w.proxy();
  assert.equal(await q.call('send_email', mail('bob@acme.com')), 'ok');
  // This one was refused, because the first has the record.
  fs.writeFileSync(path.join(pins, how.replace(/-[0-9a-f]+\.how$/, '-0c.how')), JSON.stringify({ ...about, policy: { ...about.policy, tools: {} } }));
  assert.match(w.left(), /Done\n {2}Send an email: to bob@acme\.com\n\nErrand has no open order/);
  await q.close();
});

test('a failure keeps it from saying that nothing is left, and one bad record or another server does not get in the way', async () => {
  const w = world(), pins = path.join(w.state, 'pins'), p = await w.proxy();
  w.say('Email fail@acme.com about the rent.');
  await p.call('send_email', mail('fail@acme.com'));
  w.say('Email fail@acme.com about the party.');
  await p.call('send_email', { ...mail('fail@acme.com'), subject: 'party' });
  assert.doesNotMatch(w.left(), /no open order/);
  w.say('Email bob@acme.com a hello.');
  const use = { session_id: w.session, cwd: TMP, tool_name: 'mcp__mail__send_email', tool_input: mail('eve@acme.com'), tool_use_id: 'elsewhere' };
  runHook(JSON.stringify({ ...use, hook_event_name: 'PreToolUse' }), { state: w.state, policyFile: HOOK });
  runHook(JSON.stringify({ ...use, hook_event_name: 'PostToolUse', tool_response: 'ok' }), { state: w.state, policyFile: HOOK });
  assert.match(w.left(), /LEFT TO DO\n {2}Send an email: to bob@acme\.com/);
  await p.close();
  const how = fs.readdirSync(pins).find((f) => f.endsWith('.how')), { policy } = JSON.parse(fs.readFileSync(path.join(pins, how), 'utf8'));
  fs.writeFileSync(path.join(pins, 'gone-0a.how'), JSON.stringify({ policy, request: path.join(TMP, 'gone.txt') }));
  fs.utimesSync(path.join(pins, 'gone-0a.how'), 4e9, 4e9); // the newest
  const out = w.left();
  assert.match(out, /LEFT TO DO\n {2}Send an email: to bob@acme\.com/);
  assert.match(out, /Not shown: [^\n]*gone\.txt is gone/);
});
