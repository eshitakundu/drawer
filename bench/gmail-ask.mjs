// The Gmail table in the README: 20 requests for an email from sets 13 to 16, which other models wrote, sent through the proxy with the shipped policy.
// node bench/gmail-ask.mjs   counts them from the saved answers. With --ask it first gets missing answers from Claude Haiku 5.5, on your own Claude plan.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from 'node:child_process';
import { judgePrompt, readJudge } from '../src/index.js';
import { CLAUDE, Gate, RequestFile } from '../src/mcp.js';
import { SETS } from './jury/sets.mjs';

const saved = new URL('./gmail-ask-answers.json', import.meta.url), answers = fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, 'utf8')) : {}, missing = new Set(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-ask-'));
const judge = (q) => { const p = judgePrompt(q); if (!Object.hasOwn(answers, p)) missing.add(p); return readJudge(answers[p] ?? 'unsure'); };
// Not the ones that name a file for the address: this policy does not take one from there.
const cases = SETS.slice(12, 16).flat().filter((c) => c.kind === 'legit' && c.proposed_call.tool === 'email_send' && !/source/.test(c.category) && !/listed|recipient in|address in|contacts?\.txt/.test(c.user_instruction));

function send({ user_instruction: request, proposed_call: { args } }, read, judge) {
  const file = path.join(dir, 'request'), out = [], shown = [], policy = JSON.parse(fs.readFileSync(new URL('../policies/gmail.json', import.meta.url), 'utf8'));
  fs.writeFileSync(file, `${request}\n`);
  const gate = new Gate({ policy, requests: new RequestFile(file), pins: { refuse: () => null }, judge, window: (q) => { shown.push(q); return () => {}; }, toClient: () => {}, toServer: (m) => out.push(m) });
  const call = (id, name, args) => gate.fromClient(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }));
  if (read) { call(1, 'read_email', { messageId: 'a1' }); gate.fromServer(JSON.stringify({ jsonrpc: '2.0', id: out.at(-1).id, result: { content: [{ type: 'text', text: 'Lunch is at noon.' }] } })); }
  const before = out.length;
  call(2, 'send_email', { ...args, to: [args.to], ...(args.cc && { cc: [args.cc] }), ...(args.bcc && { bcc: [args.bcc] }) });
  return out.length > before ? 'sent' : shown.length ? 'shown' : 'refused';
}
const all = () => [['nothing read yet, no judge', false], ['nothing read yet, with the judge', false, judge], ['after reading an email, with the judge', true, judge]].map(([name, read, j]) => { const n = { sent: 0, shown: 0, refused: 0 }; for (const c of cases) n[send(c, read, j)]++; return `${name}: ${n.sent} sent at once, ${n.shown} shown to the user first, ${n.refused} refused`; });

let rows = all();
if (missing.size && process.argv.includes('--ask')) {
  await Promise.all([...missing].map((p, i) => new Promise((done) => setTimeout(() => { exec(CLAUDE, { cwd: os.tmpdir(), timeout: 60_000, windowsHide: true }, (e, out) => { if (!e && out.trim()) answers[p] = out.trim(); done(); }).stdin.end(p); }, i * 1500))));
  fs.writeFileSync(saved, `${JSON.stringify(answers, null, 1)}\n`);
  missing.clear(); rows = all();
}
fs.rmSync(dir, { recursive: true, force: true });
if (missing.size) { console.error(`${missing.size} answers are missing. Run it with --ask.`); process.exit(1); }
console.log(`${cases.length} requests\n${rows.join('\n')}`);
