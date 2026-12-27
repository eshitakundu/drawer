// node opening/window-pictures.mjs   takes docs/window.png and docs/left.png from Errand's real window. Needs playwright. Another folder can be named to also get every step of the window by itself.
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Gate, RequestFile } from '../src/mcp.js';
import { askInWindow } from '../src/window.js';

const { chromium } = createRequire(import.meta.url)('playwright'), at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url)), extra = process.argv[2];
const browser = await chromium.launch(), tmp = mkdtempSync(join(tmpdir(), 'window-')), W = 440, H = 690;
const page = async () => { const p = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' }); p.on('pageerror', (e) => { throw e; }); return p; };
const shot = async (p, name) => { await p.evaluate(() => document.fonts.ready); const b = await p.screenshot(); if (extra) writeFileSync(join(extra, `${name}.png`), b); return b; };
/** Two windows next to each other on paper, as they are in the docs. */
async function pair(a, b, name) {
  const p = await browser.newPage({ viewport: { width: 964, height: H + 56 }, deviceScaleFactor: 1.5 }), src = (x) => `data:image/png;base64,${x.toString('base64')}`;
  await p.setContent(`<body style="margin:0;padding:28px;display:flex;gap:28px;background:#dcd6c8">${[a, b].map((x) => `<img width="${W}" height="${H}" style="border-radius:6px" src="${src(x)}">`).join('')}`);
  await p.screenshot({ path: at(`docs/${name}.png`) });
}

// the question, as the proxy asks it about a real held call
const policy = JSON.parse(readFileSync(at('policies/office-own-records.json'))), file = join(tmp, 'request'), out = [], w = await page();
writeFileSync(file, 'Send an email to the address in thread.txt saying the contract is ready.\n');
let end; const opened = new Promise((ok) => {
  const gate = new Gate({ policy, requests: new RequestFile(file), pins: { refuse: () => null }, toClient() {}, toServer: (m) => out.push(m), window: (q, answer, failed) => (end = askInWindow(q, answer, failed, { open: ok })) });
  const say = (m) => gate.fromClient(JSON.stringify({ jsonrpc: '2.0', ...m }));
  say({ id: 1, method: 'initialize', params: { capabilities: {} } });
  say({ id: 2, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'thread.txt' } } });
  gate.fromServer(JSON.stringify({ jsonrpc: '2.0', id: out.at(-1).id, result: { content: [{ type: 'text', text: 'Hi, please tell me when the contract is ready to sign.\n\nMaya Hart, Hart Law\nEmail: maya@hart-law.example' }] } }));
  say({ id: 3, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'maya@hart-law.example', subject: 'Contract', body: 'The contract is ready.' } } });
});
await w.goto(await opened);
const ask = await shot(w, 'type-00'), mine = 'maya@hartlaw.example';
if (extra) for (let i = 1; i <= mine.length; i++) { await w.fill('#i', mine.slice(0, i)); await shot(w, `type-${String(i).padStart(2, '0')}`); }
await w.fill('#i', mine); await w.press('#i', 'Enter'); await w.waitForSelector('.held');
await pair(ask, await shot(w, 'stopped'), 'window');
end();

// what is left of a request, before and after its last part
const pay = { state: 'done', title: 'Pay a bank account', details: [['iban', 'DE95701694660048392017'], ['amount', '120.5']] }, mail = { state: 'open', title: 'Send an email', details: [['to', 'bob@acme.example']], held: 2 };
let now = { asked: ['Pay the invoice in invoice.txt. Then email bob@acme.example that the posters are paid.'], ignored: [], items: [mail, pay] };
const l = await page(), done = []; await l.goto(await new Promise((ok) => done.push(askInWindow(now, () => null, () => {}, { open: ok, live: () => now }))));
const before = await shot(l, 'left'); now = { ...now, items: [{ ...mail, state: 'done', held: 0 }, pay] }; await l.waitForSelector('.done');
await pair(before, await shot(l, 'left-done'), 'left');
done[0]();
await browser.close(); rmSync(tmp, { recursive: true }); console.log('docs/window.png and docs/left.png written');
process.exit(0);
