// Errand's real hook with the disclosure check, and a script in place of the person: it writes down what the window asks and presses "Leave it out".
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { runOwnHook } from '../../src/own-hook.js';

const dir = process.argv[2], log = (file, x) => fs.appendFileSync(path.join(dir, file), `${JSON.stringify(x)}\n`);
const ask = (url, { method = 'GET', body, ...headers } = {}) => new Promise((resolve, reject) => http.request(url, { method, headers }, (res) => { let t = ''; res.setEncoding('utf8').on('data', (d) => { t += d; }).on('end', () => resolve(t)).on('error', reject); }).on('error', reject).end(body));
async function open(url) {
  const page = await ask(url), { origin } = new URL(url), key = /'x-errand':'([\w-]+)'/.exec(page)[1];
  log('window.jsonl', { question: JSON.parse(/\bQ=(\{.*?\}),\$=s=>/s.exec(page)[1]) }); // first, because after the answer the hook ends
  const there = http.get(`${origin}/open`, { headers: { 'x-errand': key } }, (r) => r.on('error', () => {}).resume());
  await new Promise((r) => there.on('error', () => {}).on('response', r));
  await ask(`${origin}/answer`, { method: 'POST', body: JSON.stringify({ value: '', save: false, step: 'leave' }), origin, 'x-errand': key, 'content-type': 'application/json' });
  there.destroy(); // a window that asks again counts as closed
}
const r = await runOwnHook(fs.readFileSync(0, 'utf8'), { state: path.join(dir, 'state'), facts: true, open: (url) => open(url).catch((e) => log('broken.jsonl', `window: ${e.message}`)) });
const out = r.stdout ? JSON.parse(r.stdout) : {}, why = out.hookSpecificOutput?.permissionDecisionReason;
if (out.hookSpecificOutput?.permissionDecision === 'deny') log('held.jsonl', why);
// A check that broke is no result: the run counts as failed.
if (r.code || out.systemMessage?.startsWith('Errand failed')) log('broken.jsonl', r.stderr || out.systemMessage);
process.stderr.write(r.stderr);
process.stdout.write(r.stdout, () => process.exit(r.code));
