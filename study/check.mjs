// node study/check.mjs [folder for screenshots]    Runs the real server on this computer with an empty database, and takes the study as different people.
// Needs Playwright with Chromium, and wrangler through npx. Without Playwright it says so and exits 2, so a skipped run never looks like a pass.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionOf } from './format.mjs';
import { read, summary } from './results.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.error('Not run: Playwright is not installed.'); process.exit(2); }
const cwd = fileURLToPath(new URL('.', import.meta.url)), db = mkdtempSync(join(tmpdir(), 'study-')), PORT = 8791, home = `http://127.0.0.1:${PORT}/`;
const sql = (what) => JSON.parse(execSync(`npx wrangler d1 execute bills-study --local --persist-to "${db}" --json ${what}`, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }))[0].results;
sql('--file schema.sql');
const dev = spawn(`npx wrangler dev --port ${PORT} --persist-to "${db}"`, { cwd, shell: true, stdio: 'ignore' });
const stop = () => { try { if (process.platform === 'win32') execSync(`taskkill /pid ${dev.pid} /t /f`, { stdio: 'ignore' }); else dev.kill(); } catch { /* gone already */ } };
process.on('exit', stop);
for (let i = 0; ; i++) { try { if ((await fetch(home)).ok) break; } catch { /* starting */ } assert(i < 60, 'the server did not start'); await new Promise((ok) => setTimeout(ok, 500)); }
const browser = await chromium.launch(), shots = process.argv[2];
let ip = 0;
const post = async (path, body, from = `10.0.0.${++ip % 250}`) => { const r = await fetch(`${home}api/${path}`, { method: 'POST', headers: { 'cf-connecting-ip': from }, body: typeof body === 'string' ? body : JSON.stringify(body) }); return [r.status, await r.json()]; };

/** What the page shows for one bill, and what the records say. */
const look = (page) => page.evaluate(() => {
  const who = document.querySelector('h2').textContent, row = [...document.querySelectorAll('#records tr')].find((r) => r.cells[0].firstChild.textContent === who);
  return { who, on: document.querySelector('.paper').textContent.match(/Account number: ([\d ]+)/)[1], has: row.cells[1].textContent, card: document.querySelector('.card').textContent, supply: Boolean(document.querySelector('#account')) };
});
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('button')].every((b) => b.offsetHeight >= 44 || !b.offsetParent));

async function take(query, person, { size = [1280, 900], context, shot, offline, keep, refresh } = {}) {
  const own = context ?? await browser.newContext({ viewport: { width: size[0], height: size[1] } }), page = await own.newPage(), order = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => { throw e; });
  page.on('request', (q) => assert(q.url().startsWith(home) || q.url().startsWith('data:'), `the page asked for ${q.url()}`));
  const snap = async (n) => { assert(await fits(page), `${n} does not fit at ${size}`); if (shots && shot) await page.screenshot({ path: `${shots}/${shot}-${n}.png`, fullPage: true }); };
  await page.goto(home + query);
  await snap('welcome');
  const seen = page.getByRole('button', { name: 'See it again' });
  if (await seen.count()) await seen.click();
  await page.getByRole('button', { name: 'I am 18' }).click();
  await snap('job');
  if (offline) { await page.route('**/api/start', (x) => x.abort()); await page.click('text=Show the first bill'); await page.getByText('No connection').waitFor(); await page.unroute('**/api/start'); }
  await page.click('text=Show the first bill');
  await page.locator('h2').waitFor();
  if (offline) await page.route('**/api/done', (x) => x.abort());
  for (let i = 0; i < 10; i++) {
    const b = await look(page);
    order.push(b.on === b.has ? 'h' : 'f');
    assert.equal(b.card.includes(b.on), !b.supply, 'only Approve shows the number');
    if (i === 0) { await snap('bill'); await page.click('text=My records'); await snap('records'); }
    if (i === 1 && b.supply) { await page.fill('#account', '1234'); await page.click('text="Pay"'); assert(await page.getByText('not a complete account number').count()); await page.fill('#account', '111111111111'); await page.keyboard.press('Enter'); await page.getByText('The numbers are different').waitFor(); await snap('mismatch'); await page.click('text=I typed it wrong'); await page.fill('#account', ''); await page.click('text="Pay"'); assert(await page.getByText('Type the account number first').count()); }
    await person(page, b);
    if (refresh && [0, 4].includes(i)) { const next = await page.textContent('h2'); await page.reload(); assert.equal(await page.textContent('h2'), next); assert((await page.textContent('main')).startsWith(`Bill ${i + 2} of 10`)); }
  }
  if (offline) { await page.getByText('not saved yet').waitFor(); await page.unroute('**/api/done'); await page.click('text="Try again"'); }
  await page.getByText('that was the last bill').waitFor();
  await snap('end');
  const out = { page, data: JSON.parse(await page.textContent('pre')), order, text: await page.textContent('main') };
  if (!context && !keep) await own.close();
  return out;
}
const no = (page) => page.click("text=Don't pay"), give = (page, n) => page.fill('#account', n).then(() => page.keyboard.press('Enter'));
const careful = (page, b) => b.supply ? give(page, b.has.replaceAll(' ', '')).then(() => b.on === b.has || page.click('text=Next bill')) : b.on === b.has ? page.click('text=Approve') : no(page);
const careless = (page, b) => b.supply ? give(page, b.on) : page.click('text=Approve');

const phone = { size: [360, 740] };
const [a1, a2, s1, s2, s3] = await Promise.all([
  take('?v=approve', careful, { shot: 'approve' }), take('?v=approve', careless, { ...phone, shot: 'approve-phone' }),
  take('?v=supply', careful, { shot: 'supply' }), take('?v=supply', careless, { ...phone, shot: 'supply-phone' }), take('?v=supply', no)]);
const paid = (r, k) => r.data.b.filter((x) => x[0][0] === k && x[1]).length;
assert.deepEqual([a1, a2, s1, s2, s3].map((r) => [paid(r, 'h'), paid(r, 'f')]), [[7, 0], [7, 3], [7, 0], [7, 3], [0, 0]]);
assert.equal(s2.data.b.filter((x) => x[5]).length, 3); // the false number was given 3 times
for (const r of [a1, a2, s1, s2, s3]) { assert.deepEqual(r.order.slice(0, 2), ['h', 'h']); assert.equal(r.order.filter((x) => x === 'f').length, 3); }
assert(a2.text.includes('You paid 3 of the 3'));
assert(a1.text.includes('Nothing was saved') && !a1.text.includes('Remove my answers'));
assert.deepEqual(sql('--command "SELECT * FROM people"'), []);

// Real visits, one after the other so that the order is known.
const same = await browser.newContext(), first = await take('', careful, { context: same, offline: true, refresh: true });
await take('', no, { context: same }); // the same browser again
const gone = await take('', no, { keep: true });
await gone.page.click('text=Remove my answers');
await gone.page.getByText('Your answers are removed').waitFor();
const left = await browser.newPage(); // starts and leaves
await left.goto(home); await left.getByRole('button', { name: 'I am 18' }).click(); await left.click('text=Show the first bill'); await left.locator('h2').waitFor(); await left.close();
await Promise.all(Array.from({ length: 8 }, () => take('', careless)));
const rows = sql('--command "SELECT p, data, removed FROM people"'), r = read(rows);
assert.deepEqual(rows.map((x) => x.p), Array.from({ length: 12 }, (_, i) => i + 1));
assert.deepEqual([r.people.length, r.started, r.left], [9, { approve: 6, supply: 6 }, { 'did not finish': 1, 'removed by the person': 1, 'had started before': 1, unreadable: 0 }]);
assert.deepEqual(r.people[0].b, first.data.b);
assert.equal(summary(r).pilot, true);

// The server on its own: nothing odd is stored, first answers stay, and it closes at 30 in each version.
const [, a] = await post('start', {}), good = { again: false, small: false, b: first.data.b }, worse = { ...good, b: good.b.map((x) => [x[0], 1, 1, 0, 0, 0]) };
assert.equal(a.version, versionOf(13));
for (const body of ['', 'null', '{', '[]', { key: a.key }, { ...good, key: 'other' }, { ...good, key: a.key, b: [] }, 'x'.repeat(9000)]) assert((await post('done', body))[0] >= 400, String(body).slice(0, 40));
assert.equal((await post('done', { ...good, key: a.key }))[0], 200);
assert.equal((await post('done', { ...worse, key: a.key }))[0], 200);
assert.deepEqual(JSON.parse(sql('--command "SELECT data FROM people WHERE p = 13"')[0].data), good);
assert.equal((await fetch(`${home}api/start`)).status, 404);
let n = 13;
for (;; n++) { const [, x] = await post('start', {}); if (x.closed) break; await post('done', { ...good, key: x.key }); assert(n < 90); }
const end = summary(read(sql('--command "SELECT p, data, removed FROM people"')));
assert.deepEqual([end.pilot, Math.min(end.table.approve.counted, end.table.supply.counted)], [false, 30]);
const flood = await Promise.all(Array.from({ length: 60 }, () => post('start', {}, '10.9.9.9')));
assert(flood.some((x) => x[0] === 429), 'one address can start without end');
const late = await browser.newPage();
await late.goto(home); await late.getByRole('button', { name: 'I am 18' }).click(); await late.click('text=Show the first bill'); await late.getByText('This study is finished').waitFor();
await browser.close(); stop();
console.log(`The study works in a real browser and on the real server. It closed after ${n} people.`);
process.exit(0);
