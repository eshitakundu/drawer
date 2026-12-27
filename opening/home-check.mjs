// node opening/home-check.mjs [picture folder]   opens the built home page (node opening/site.mjs) at seven sizes: nothing may stick out, both films must play, and pause, copy and reduced motion must work
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('../.site', import.meta.url)), pics = process.argv[2], TYPE = { '.html': 'text/html', '.mp4': 'video/mp4', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = createServer(async (q, r) => {
  const path = new URL(q.url, 'http://x').pathname, file = path === '/' ? '/index.html' : extname(path) ? path : `${path}.html`;
  const body = await readFile(root + file).catch(() => null);
  r.writeHead(body ? 200 : 404, { 'content-type': TYPE[extname(file)] ?? 'text/plain' }).end(body);
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function look([w, h, how = '']) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: how === 'calm' ? 'reduce' : 'no-preference', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage(), wrong = [], asked = [], pic = (n) => pics && page.screenshot({ path: `${pics}/${w}x${h}${how}-${n}.png` });
  page.on('pageerror', (e) => wrong.push(e.message));
  page.on('console', (m) => m.type() === 'error' && wrong.push(m.text()));
  page.on('request', (r) => asked.push(r.url()));
  if (how === 'broken') await page.route('**/*.mp4', (r) => r.abort());
  if (how === 'hasty') await page.route('**/*.mp4', async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
  await page.goto(url);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (how === 'hasty') { // pause and play, over and over, while the film loads
    await page.evaluate(() => new Promise((ok) => { let n = 0; const t = setInterval(() => { document.querySelector('.pause').click(); if (++n === 300) { clearInterval(t); ok(); } }, 4); }));
    await page.waitForSelector('.hero .dog.on');
    assert.equal(await page.locator('.dog.fail').count(), 0, 'a pause while the film loads does not break it');
  } else if (how) {
    await page.waitForTimeout(700);
    assert.equal(await page.locator('.dog.on').count(), 0, 'no film without a film');
    assert.equal(await page.locator('.hero .dog img').evaluate((e) => getComputedStyle(e).opacity), '1', 'the still picture shows instead');
    if (how === 'calm') { assert(!asked.some((u) => u.endsWith('.mp4')), 'reduced motion loads no film'); assert(!(await page.locator('.pause').isVisible())); }
    await pic('hero');
  } else {
    await page.waitForSelector('.hero .dog.on');
    await page.waitForTimeout(1000); await pic('walk');
    await page.waitForTimeout(2600); await pic('hero');
    for (const s of ['mail', 'held', 'get']) { await page.locator(`.${s}`).evaluate((e) => e.scrollIntoView()); await page.waitForTimeout(s === 'held' ? 2600 : 1500); await pic(s); }
    assert.equal(await page.locator('.dog.on').count(), 3, 'all three films play');
    await page.locator('.cmd button').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'npx github:eshitakundu/drawer install');
    await page.locator('.held').evaluate((e) => e.scrollIntoView());
    // WebGL clears its canvas after each picture, so a pause is checked on screen. The section, not the hound's box, which reaches into the next one
    const shot = async () => (await page.locator('.held').screenshot()).toString('base64');
    await page.waitForTimeout(400); await page.locator('.pause').click();
    assert.equal(await page.locator('.pause').getAttribute('aria-label'), 'Play the animation');
    await page.waitForTimeout(500); const one = await shot(); await page.waitForTimeout(400); assert(one === await shot(), 'pause stops the film');
    await page.locator('.pause').click(); await page.waitForTimeout(400); assert(one !== await shot(), 'and it goes on');
  }
  assert(await wide() <= 0, `${w}x${h}: something sticks out sideways`);
  if (how !== 'broken') assert.deepEqual(wrong, [], `${w}x${h}`);
  // on the first screen, no text may be cut off or lie on other text
  // the sitting hound fills the picture from 18% to 70% of its width, and must stay clear of the words
  const over = await page.evaluate(() => { if (innerWidth <= innerHeight) return []; const d = document.querySelector('.get .dog').getBoundingClientRect(), x = d.left + d.width * .183; return ['.get h2', '.cmd .b', '.notes', '.get footer div'].filter((q) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(q)); return r.getBoundingClientRect().right > x + 1; }); });
  assert.deepEqual(over, [], 'the sitting hound covers no words');
  const boxes = await page.evaluate(() => { scrollTo(0, 0); return ['header', '.hero h1', '.hero p', '.hero .b'].map((q) => { const b = document.querySelector(q).getBoundingClientRect(); return [q, b.top, b.bottom]; }); });
  boxes.forEach(([q, top, bottom], i) => { assert(bottom <= Math.max(h, 560) + 1, `${w}x${h}: ${q} is below the first screen`); if (i) assert(top >= boxes[i - 1][2] - 1, `${w}x${h}: ${q} lies on ${boxes[i - 1][0]}`); });
  await context.close();
  console.log('ok', w, h, how);
}
const sizes = [[1440, 900], [390, 844], [820, 1180], [1280, 640], [1920, 1080], [2560, 1080], [320, 640], [1440, 900, 'calm'], [390, 844, 'broken'], [1280, 640, 'hasty']];
try { for (let i = 0; i < sizes.length; i += 3) await Promise.all(sizes.slice(i, i + 3).map(look)); } finally { await browser.close(); server.close(); }
