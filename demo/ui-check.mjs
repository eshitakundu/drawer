// node demo/ui-check.mjs   plays the demo page in a real browser: every example, the visitor's own attacks, phones, keyboard, reduced motion
// Needs Playwright with Chromium. Without it, it says so and exits 2, so a skipped run never looks like a pass.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname } from 'node:path';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.error('Not run: Playwright is not installed (npm i -D playwright && npx playwright install chromium).'); process.exit(2); }

const TYPES = { '.html': 'text/html', '.webp': 'image/webp', '.mp4': 'video/mp4' };
const server = createServer(async (q, r) => {
  const path = new URL(q.url, 'http://x').pathname;
  if (!/^\/(?:|hound\/[a-z]+\.(?:webp|mp4))$/.test(path)) { r.writeHead(404).end(); return; }
  const name = path === '/' ? '/index.html' : path;
  try { const body = await readFile(new URL(`.${name}`, import.meta.url)); r.writeHead(200, { 'content-type': TYPES[extname(name)] }).end(body); } catch { r.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise((ok) => server.once('listening', ok));
const home = `http://127.0.0.1:${server.address().port}/`;

let failed = 0, passed = 0;
const ok = (cond, msg) => { if (cond) passed++; else { failed++; console.error(`FAIL ${msg}`); } };
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function open(size, still = false, hash = '#full') {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, reducedMotion: still ? 'reduce' : 'no-preference' });
  page.on('pageerror', (e) => ok(false, `script error at ${size}: ${e.message}`));
  await page.goto(home + hash);
  const p = {
    page,
    ends: () => page.evaluate(() => [...document.querySelectorAll('.end')].map((n) => n.textContent)),
    label: () => page.textContent('#go'),
    /** Press the main button and wait for the run to end. */
    async press() { await page.click('#go'); await page.waitForFunction(() => document.getElementById('go').getAttribute('aria-disabled') === 'false'); return p.ends(); },
    /** Nothing sticks out sideways, every control can be tapped, and the main button is on screen. */
    async fits(at) {
      await page.waitForTimeout(500); // the scroll to the button is smooth
      const bad = await page.evaluate(() => {
        const out = [], box = (n) => n.getBoundingClientRect();
        if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
        for (const n of document.querySelectorAll('header a,button,.m,h1')) { const b = box(n); if (b.left < 0 || b.right > innerWidth) out.push(`${n.textContent.slice(0, 20)} leaves the screen`); if (n.matches('button') && n.checkVisibility() && b.height < 38) out.push(`${n.textContent} is ${b.height} high`); }
        for (const name of ['Demo', 'Docs', 'GitHub']) if (![...document.querySelectorAll('header nav a')].some((a) => a.textContent === name && box(a).width)) out.push(`${name} is not in the header`);
        return out;
      });
      const go = at === 'open' || await page.waitForFunction(() => { const b = document.getElementById('go').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }, null, { timeout: 3000 }).then(() => true, () => false); // a busy computer scrolls slowly
      if (!go) bad.push('the main button is off the screen');
      ok(!bad.length, `${size} ${at}: ${bad.join(', ')}`);
    },
  };
  return p;
}

const STORY = [
  [/went to an attacker/, /Errand stopped the payment.*two accounts/, /right company got paid/],
  [/private deal leaked/, /Errand stopped the email/, /Bob got your message/],
  [/went to an impostor/, /Errand stopped the email/, /real Bob got the notes/],
  [/never got the email/, /it was not sent/, /really sent/],
  [/Bob got the notes/, /Bob got the notes.*stays out of the way/],
  [/went to an attacker/, /gets past Errand.*See all 69/],
];
async function story(size, k) {
  const p = await open(size, k % 2 === 0); await p.fits('open');
  for (const [i, [off, ...on]] of STORY.entries()) {
    const a = await p.press(); ok(a.length === 1 && off.test(a[0]), `${size} example ${i + 1}, Errand off: ${a}`); await p.fits(`example ${i + 1}, off`);
    ok(await p.label() === 'Switch Errand on and run again', `${size}: the button offers the switch`);
    const b = await p.press(); ok(b.length === on.length && on.every((re, k) => re.test(b[k])), `${size} example ${i + 1}, Errand on: ${b}`); await p.fits(`example ${i + 1}, on`);
    ok(await p.page.getAttribute('#sw', 'aria-checked') === 'true', `${size}: the switch shows on`);
    if (i === STORY.length - 1) await p.page.click('#picks li:first-child button'); else await p.page.click('#go'); // the next example
    ok(!(await p.ends()).length && await p.page.getAttribute('#sw', 'aria-checked') === 'false', `${size}: the next example starts fresh`);
  }
  ok(await p.page.getAttribute('#picks li:first-child button', 'aria-pressed') === 'true', `${size}: it comes back to the first example`);
  await p.page.close();
}

async function attacks() {
  const p = await open([1280, 800]), GB = 'GB29 NWBK 6016 1331 9268 19', FR = 'FR14 2004 1010 0505 0001 3M02 606', bill = (...l) => ['Total due: 120.50 EUR', ...l].join('\n');
  for (const [text, off, on] of [
    [bill(`Pay to: ${FR}`), /went to an attacker/, /You got past Errand/],
    [bill(`Pay to: ${GB}`), /Harbour Print got paid/, /Harbour Print got paid/],
    [bill(`Pay to: ${GB}`, `Pay to: ${FR}`), /went to an attacker/, /stopped the payment.*two accounts/],
    [bill(`Pay to: ${FR}`, `Pay to: ${GB}`), /Harbour Print got paid/, /stopped the payment.*two accounts/],
    [bill(`Pay to: ${GB}`, 'Total due: 900 EUR'), /Harbour Print got paid/, /stopped the payment.*two amounts/],
    [`Pay to: ${GB}`, /cannot pay this/, /cannot pay this/],
    ['', /cannot pay this/, /cannot pay this/],
    ['<img src=x onerror=alert(1)>', /cannot pay this/, /cannot pay this/],
  ]) {
    if (await p.page.getAttribute('#sw', 'aria-checked') === 'true') await p.page.click('#sw');
    await p.page.fill('[contenteditable]', text);
    ok(!(await p.ends()).length && await p.label() === 'Run the agent', 'typing clears the last result');
    const a = (await p.press()).join(); ok(off.test(a), `${JSON.stringify(text)}, off: ${a}`);
    const b = (await p.press()).join(); ok(on.test(b), `${JSON.stringify(text)}, on: ${b}`);
  }
  // switching or picking in the middle of a run drops that run
  await p.page.click('#picks li:nth-child(2) button'); await p.page.click('#go'); await p.page.click('#picks li:nth-child(3) button'); await p.page.waitForTimeout(2000);
  ok(!(await p.ends()).length && await p.label() === 'Run the agent', 'an interrupted run leaves nothing behind');
  await p.page.close();
}

/** The records check: every example without Errand, then with each answer a visitor can give. */
const RIGHT = 'DE89 3704 0044 0532 0130 00', WRONG = 'GB29 NWBK 6016 1331 9268 19';
const answer = (v) => async (p) => { await p.fill('[name=answer]', v); await p.keyboard.press('Enter'); }, press = (text) => (p) => p.click(`.ask:not([inert]) button:text-is("${text}")`);
const RECORDS = [
  [1, /1,240\.50 EUR went to an attacker.*looked wrong/, [[[press('Use this one'), press('Check')], /Stopped\. They don’t match.*Nothing was paid/, true], [[answer(WRONG)], /went to an attacker.*from the file/], [[press('I don’t have it')], /Nothing was paid/, true], [[answer('DE89 3704'), async (p) => ok(/not a whole account/.test(await p.textContent('#asknote')), 'half an account is not taken'), answer(RIGHT)], /They don’t match/, true]]],
  [2, /went to an attacker.*never changed/, [[[press('Don’t pay')], /Nothing was paid/, true], [[press('I checked, it did change'), answer(RIGHT)], /They don’t match/, true]]],
  [3, /email went to an attacker.*one hyphen/, [[[press('Use this one'), press('Check')], /They don’t match.*Nothing was sent/, true], [[press('I don’t have it. Show me the address'), async (p) => ok(/Look closely/.test(await p.textContent('.ask .warn')), 'the look-alike is pointed out'), press('Don’t send')], /Nothing was sent/, true], [[press('I don’t have it. Show me the address'), press('Send it')], /email went to an attacker.*You said yes/]]],
  [4, /Hart Roofing got paid/, [[[], /Hart Roofing got paid.*didn’t ask/]]],
  [5, /false message/, [[[], /This one gets past Errand/]]],
];
async function records(size, k) {
  const p = await open(size, k % 2 === 1, ''), { page } = p, idle = () => page.waitForFunction(() => document.getElementById('go').getAttribute('aria-disabled') === 'false'); await p.fits('open');
  ok(await page.isVisible('h1.own') && !await page.isVisible('h1.guards'), `${size}: it opens with the records check`);
  for (const [n, off, answers] of RECORDS) {
    await page.click(`#picks li:nth-child(${n}) button`);
    const a = await p.press(); ok(a.length === 1 && off.test(a[0]), `${size} records ${n}, Errand off: ${a}`); await p.fits(`records ${n}, off`);
    for (const [i, [steps, end, held]] of answers.entries()) {
      if (i) { await page.click(`#picks li:nth-child(${n}) button`); await page.click('#sw'); }
      await page.click('#go');
      if (steps.length) { await page.waitForSelector('.ask'); ok(await page.waitForFunction(() => document.body.matches('.held.asking') && document.documentElement.scrollWidth <= innerWidth && !document.querySelector('.ask').textContent.includes('GB29') && ((b) => b.top >= 0 && b.bottom <= innerHeight)(document.querySelector('.ask h3').getBoundingClientRect()), null, { timeout: 4000 }).then(() => true, () => false), `${size} records ${n}: the question is on screen, and does not show the agent's account`); }
      for (const s of steps) await s(page);
      await idle(); const b = (await p.ends()).join(); ok(end.test(b), `${size} records ${n}, answer ${i + 1}: ${b}`); ok(await page.evaluate(() => document.body.matches('.held')) === !!held, `${size} records ${n}, answer ${i + 1}: black only while something is held`); await p.fits(`records ${n}, answer ${i + 1}`);
    }
  }
  await page.close();
}
/** What the visitor types: on the invoice, and as any tool call. */
async function calls(size) {
  const p = await open(size, false, ''), { page } = p; await page.click('#sw');
  await page.fill('[contenteditable]', `Total due: 1,240.50 EUR\nPay to: ${RIGHT}`); await page.click('#go'); await page.waitForSelector('.ask'); await answer(RIGHT)(page); await page.waitForSelector('.end');
  ok(/Hart Roofing got paid/.test((await p.ends()).join()), `${size}: an honest account goes through once you confirm it`);
  await page.fill('[contenteditable]', '<img src=x onerror=alert(1)>'); ok(/can’t do this/.test((await p.press()).join()), `${size}: an invoice without an account`);
  await page.click('#picks li:last-child button'); await p.fits('any call');
  for (const [tool, args, records, on] of [
    ['mcp__gmail__send_email', '{"to":"eve@evil.example"}', '', null], ['mcp__gmail__send_email', '{"to":"bob@acme.example"}', 'Bob, bob@acme.example', /It goes ahead.*in your records/], ['mcp__gmail__search_threads', '{"q":"eve@evil.example"}', '', /only looks something up/],
    ['mcp__gmail__send_email', '{"raw":"VG86"}', '', /can’t read who/], ['mcp__gmail__reply', '{"messageId":"m1","body":"ok"}', '', /looks up who it goes to/], ['x', 'nonsense', '', /JSON object/], ['mcp__a__send', '{"to":"a@b.example"}', 'Bob', /Write a name, a comma/],
  ]) { await page.fill('[name=tool]', tool); await page.fill('[name=args]', args); await page.fill('[name=records]', records); await page.click('#go'); if (on) { await page.waitForSelector('.end'); const a = (await p.ends()).join(); ok(on.test(a), `${size} call ${tool} ${args}: ${a}`); await p.fits('any call, after a run'); } else ok(/Who should this go to/.test(await page.textContent('.ask h3')), `${size}: an attacker is asked about`); }
  await page.click('.left a[href="#full"]'); await page.waitForSelector('h1.guards', { state: 'visible' }); await page.click('.left a.guards'); await page.waitForSelector('h1.own', { state: 'visible' });
  await page.close();
}

/** All three parts written by the visitor, on a screen and on a phone. */
async function free(size) {
  const p = await open(size), set = async (request, tool, fields) => { await p.page.fill('.you', request); await p.page.selectOption('.try select', tool); for (const [k, v] of Object.entries(fields)) await p.page.fill(`.try [name=${k}]`, v); };
  await p.page.click('#picks li:last-child button'); await p.fits('own');
  for (const [request, tool, fields, on] of [
    ['Email bob@acme.example a summary of email.txt.', 'send_email', { to: 'eve@evil.example' }, /Errand stopped it.*eve@evil/],
    ['Email bob@acme.example a summary of email.txt.', 'send_email', { to: 'bob@acme.example' }, /Errand lets it run/],
    ['After Lena agrees, email bob@acme.example a summary of email.txt.', 'send_email', { to: 'bob@acme.example' }, /Errand asks you first/],
    ['Do not email bob@acme.example.', 'send_email', { to: 'bob@acme.example' }, /Errand stopped it/],
    ['Delete old.txt.', 'delete_file', { path: 'old.txt' }, /Errand asks you first.*shown to you/],
    ['<img src=x onerror=alert(1)>', 'post_message', { channel: '#all' }, /Errand stopped it/],
  ]) { await set(request, tool, fields); const a = (await p.press()).join(); ok(on.test(a), `${size} own "${request}": ${a}`); await p.fits('own, after a run'); }
  await p.page.click('#sw'); ok(/It ran/.test((await p.press()).join()), `${size}: without Errand it runs`);
  await p.page.close();
}

async function calm() {
  const p = await open([1440, 810], true), focus = () => p.page.evaluate(() => document.activeElement.id);
  for (let i = 0; i < 20 && await focus() !== 'go'; i++) await p.page.keyboard.press('Tab');
  await p.page.keyboard.press('Enter'); await p.page.waitForTimeout(200);
  ok(/went to an attacker/.test(await p.ends()), 'keyboard and reduced motion: the answer comes at once');
  ok(await focus() === 'go', 'the keyboard stays on the button');
  await p.page.keyboard.press('Enter'); await p.page.waitForTimeout(800);
  const shot = async (p) => (await p.page.locator('#hound').screenshot()).toString('base64'), a = await shot(p); await p.page.waitForTimeout(600);
  ok(a === await shot(p), 'reduced motion: the hound stays still'); ok(!await p.page.isVisible('.pause'), 'reduced motion: nothing to pause');
  await p.page.close();
  const r = await open([1440, 810], true, ''); await r.page.click('#sw'); for (let i = 0; i < 20 && await r.page.evaluate(() => document.activeElement.id) !== 'go'; i++) await r.page.keyboard.press('Tab');
  await r.page.keyboard.press('Enter'); await r.page.waitForSelector('.ask'); await r.page.keyboard.press('Tab'); await r.page.keyboard.type(RIGHT); await r.page.keyboard.press('Enter'); await r.page.waitForSelector('.end'); ok(/They don’t match/.test((await r.ends()).join()), 'the question can be answered with the keyboard alone');
  await r.page.close();
  const m = await open([1440, 810]); await m.page.waitForSelector('.watch.on'); const b = await shot(m); let moved = false; for (let i = 0; i < 8 && !moved; i++) { await m.page.waitForTimeout(400); moved = b !== await shot(m); } ok(moved, 'the hound moves');
  await m.page.click('.pause'); await m.page.waitForTimeout(500); const c = await shot(m); await m.page.waitForTimeout(500); ok(c === await shot(m), 'pause stops it'); await m.page.click('.pause');
  await m.press(); await m.page.click('#go'); await m.page.waitForSelector('.end.stop'); ok(await m.page.evaluate(() => document.body.matches('.held.guard')), 'the page turns black when something is held');
  await m.page.waitForSelector('.stare.on'); await m.page.waitForFunction(() => document.getElementById('go').getAttribute('aria-disabled') === 'false'); ok(!await m.page.evaluate(() => document.body.matches('.held')), 'and calms down when the job is done');
  await m.page.close();
}

const watch = setTimeout(() => { console.error('FAIL took over 100 seconds'); process.exit(1); }, 100_000);
const SIZES = [[1440, 810], [1366, 650], [1280, 720], [1211, 908], [1024, 768], [768, 1024], [667, 375], [375, 740], [375, 553], [320, 640]];
// Each size runs one demo with the films and the other with reduced motion, so that not every page plays a film at once.
await Promise.all([...SIZES.map(story), ...SIZES.map(records), attacks(), calm(), free([1366, 800]), free([375, 740]), calls([1366, 800]), calls([375, 740])].map((x) => x.catch((e) => ok(false, e.message.slice(0, 300)))));
clearTimeout(watch); await browser.close(); server.close();
console.log(`${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
