// Errand's real hook, with a script in place of the person: it opens the window's page and types what is in the person's own records.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { runOwnHook } from '../../src/own-hook.js';

const dir = process.argv[2], { own } = JSON.parse(fs.readFileSync(path.join(dir, 'person.json'), 'utf8'));
const ask = (url, { method = 'GET', body, ...headers } = {}) => new Promise((resolve, reject) => http.request(url, { method, headers }, (res) => { let t = ''; res.on('data', (d) => { t += d; }).on('end', () => resolve(t)).on('error', reject); }).on('error', reject).end(body));
async function open(url) {
  fs.appendFileSync(path.join(dir, 'window.jsonl'), '"opened"\n'); // first, because after a match the hook ends before the line below
  const { origin } = new URL(url), key = /'x-errand':'([\w-]+)'/.exec(await ask(url))[1], there = http.get(`${origin}/open`, { headers: { 'x-errand': key } }, (r) => r.on('error', () => {}).resume());
  await new Promise((r) => there.on('error', () => {}).on('response', r));
  const r = JSON.parse(await ask(`${origin}/answer`, { method: 'POST', body: JSON.stringify({ value: own }), origin, 'x-errand': key, 'content-type': 'application/json' }));
  fs.appendFileSync(path.join(dir, 'window.jsonl'), `${JSON.stringify(r.state)}\n`);
  there.destroy();
}
const r = await runOwnHook(fs.readFileSync(0, 'utf8'), { state: path.join(dir, 'state'), open: (url) => open(url).catch((e) => fs.appendFileSync(path.join(dir, 'window.jsonl'), `${JSON.stringify(`failed: ${e.message}`)}\n`)) });
process.stderr.write(r.stderr);
process.stdout.write(r.stdout, () => process.exit(r.code));
