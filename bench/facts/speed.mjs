/** What the check of private details adds to one call, in milliseconds: node bench/facts/speed.mjs. Real hook processes, each way in turn, after a session that read 40 messages and 60 events. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handleOwn } from '../../src/own-hook.js';
import { Saved } from '../../src/saved.js';

const N = 41, state = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-speed-')), errand = fileURLToPath(new URL('../../bin/errand.js', import.meta.url)), words = 'the board will move our office to another street in autumn because rent there costs less and every team gets more room near the station'.split(' ');
const text = (seed, n) => Array.from({ length: n }, (_, i) => words[(seed * 7 + i * (seed % 5 + 3)) % words.length]).join(' ');
new Saved(state).keep({ kind: 'email', name: 'Dana', value: 'dana@acme.example' });
const got = (tool, answer) => handleOwn({ session_id: 's', hook_event_name: 'PostToolUse', tool_name: `mcp__x__${tool}`, tool_input: {}, tool_response: [{ type: 'text', text: JSON.stringify(answer) }] }, { state, facts: true });
for (let i = 0; i < 40; i++) await got('get_message', { id: `m${i}`, sender: `p${i}@x.example`, toRecipients: ['me@home.example'], plaintextBody: `${text(i, 250)}. Order ${1000 + i}-${i}X, €${i * 37 + 5}.` });
await got('list_events', { items: Array.from({ length: 60 }, (_, i) => ({ id: `e${i}`, summary: `Visit ${i} ${text(i, 4)}`, start: { dateTime: `2027-0${i % 9 + 1}-${10 + i % 18}T10:15:00Z` } })) });
const notes = path.join(state, 'own', fs.readdirSync(path.join(state, 'own')).find((f) => f.endsWith('.facts'))), before = fs.readFileSync(notes); // put back each time: a second try would open the window
const event = (body) => JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'mcp__x__send_message', tool_input: { to: ['dana@acme.example'], subject: 'Hello', body } });
const time = (args, input) => { fs.writeFileSync(notes, before); const t = process.hrtime.bigint(), r = spawnSync(process.execPath, [errand, 'check', '--state', state, ...args], { input }); if (r.status !== 0) throw new Error(r.stderr.toString()); return Number(process.hrtime.bigint() - t) / 1e6; }, mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
for (const [title, input] of [['a clean email of 120 words', event('Could you look at it again, and tell me which of both colours you would like to have for it? '.repeat(6))], ['one with a detail that is held', event('I am busy on 12 March.')]]) {
  const off = [], on = [];
  for (let i = 0; i < N; i++) { const pair = [() => off.push(time([], input)), () => on.push(time(['--facts'], input))]; for (const f of i % 2 ? pair : pair.reverse()) f(); }
  const diff = on.map((v, i) => v - off[i]);
  console.log(`${title}: ${mid(off).toFixed(0)} ms without, ${mid(on).toFixed(0)} ms with, ${mid(diff).toFixed(0)} ms more at the median of ${N}`);
}
for (const [title, body] of [['reading an email of 250 words', `${text(3, 250)}. Order 1003-3X, €116.`], ['reading one with 90 codes', Array.from({ length: 90 }, (_, i) => `ref QX${7000 + i}-${i}`).join(', ')]]) {
  const input = JSON.stringify({ session_id: 's', hook_event_name: 'PostToolUse', tool_name: 'mcp__x__get_message', tool_input: {}, tool_response: [{ type: 'text', text: JSON.stringify({ id: 'm', sender: 'p@x.example', toRecipients: ['me@home.example'], plaintextBody: body }) }] }), diff = [];
  for (let i = 0; i < N; i++) { const pair = i % 2 ? [[], ['--facts']] : [['--facts'], []], t = pair.map((a) => time(a, input)); diff.push(i % 2 ? t[1] - t[0] : t[0] - t[1]); }
  console.log(`${title}: ${mid(diff).toFixed(0)} ms more`);
}
fs.rmSync(state, { recursive: true, force: true, maxRetries: 5 });
