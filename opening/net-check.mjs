// node opening/net-check.mjs [folder] [Mbps]   plays the built site (node opening/site.mjs) over a bad connection, without a graphics chip:
// slow, delayed, and one picture in forty hangs for 25 seconds. Then as a visitor who comes while an update is still spreading.
// A worse line may show fewer pictures on the way, but never the wrong one for the words.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = process.argv[2] ?? fileURLToPath(new URL('../.site', import.meta.url)), rate = Number(process.argv[3] ?? 2.5) * 125; // bytes a millisecond
let seed = 7, free = 0, update = '';
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const server = createServer(async (q, r) => {
  const path = new URL(q.url, 'http://x').pathname, img = path.endsWith('.webp');
  if (update) { // the headers of demo/_headers, on the "not found" answers too
    const late = img && update === 'late' && Number(path.slice(-8, -5)) % 8 === 0, old = update === 'old', keep = { 'cache-control': img ? 'public, max-age=31536000, immutable' : 'no-cache' };
    const file = late || (img && path.includes('-old/')) ? null : await readFile(root + (path === '/' ? '/index.html' : path)).catch(() => null);
    return r.writeHead(file ? 200 : 404, { ...keep, 'content-type': img ? 'image/webp' : 'text/html' }).end(file && old && !img ? String(file).replace(/`(frames|hound)-\w+\//, '`$1-old/') : file);
  }
  const body = await readFile(root + (path === '/' ? '/index.html' : path)).catch(() => null);
  if (!body) return r.writeHead(404).end();
  free = Math.max(free, Date.now()) + (img ? body.length : body.length / 2) / rate; // one shared line; pages travel compressed
  setTimeout(() => r.writeHead(200, { 'content-type': img ? 'image/webp' : 'text/html' }).end(body), Math.max(120 + rnd() * 200, free - Date.now()) + (img && rnd() < 1 / 40 ? 25_000 : 0));
}).listen(0, '127.0.0.1');
await new Promise((ok) => server.once('listening', ok));
const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(), bad = [];
const open = async (path) => {
  const page = await browser.newPage({ viewport: { width: 1500, height: 812 } });
  page.on('pageerror', (e) => bad.push(e.message));
  await page.addInitScript(() => { window.drawn = []; const o = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (...a) { drawn.push(performance.now()); return o.apply(this, a); }; });
  await page.goto(base + path); await page.waitForFunction(() => drawn.length > 0, null, { timeout: 30_000 });
  return page;
};
const landing = await open('/#lite');
for (let scene = 1; scene <= 3; scene++) {
  await landing.waitForTimeout(400);
  const seen = landing.evaluate(async (scene) => {
    const t0 = performance.now(); let gap = 0, end = 0, freeze = 0, last = t0;
    while (!end && performance.now() - t0 < 6000) { await new Promise(requestAnimationFrame); const l = __errand.lite(); if (l.moving && l.shown < 200) gap = Math.max(gap, Math.abs(l.at - l.shown)); if (Math.abs(__errand.s - scene) < 0.001) end = performance.now(); }
    for (const x of drawn.filter((x) => x > t0 && x < end).concat(end)) { freeze = Math.max(freeze, x - last); last = x; }
    return { took: Math.round(end - t0), pictures: drawn.filter((x) => x > t0 && x < end).length, freeze: Math.round(freeze), gap: Math.round(gap) };
  }, scene);
  await landing.mouse.move(700, 400); await landing.mouse.wheel(0, 120);
  const r = await seen; console.log(`scene ${scene}`, JSON.stringify(r));
  if (r.took <= 0 || r.took > 3000 || r.pictures < 3 || r.gap > 7) bad.push(`scene ${scene}: the picture falls behind the words`);
}
await landing.close();
const demo = await open('/demo.html'); await demo.waitForTimeout(3000);
const breaths = await demo.evaluate(() => drawn.length); console.log('demo: hound pictures in 3 s', breaths);
if (breaths < 5) bad.push('the demo\'s hound stands still');
await demo.close();
// some pictures arrive late, or the page is the old one and its pictures are gone: seven seconds later the update is through, and nothing may stay missing
for (const [how, path] of [['late', '/#lite'], ['old', '/#lite'], ['late', '/demo.html']]) {
  update = how; const page = await (await browser.newContext()).newPage(); page.on('pageerror', (e) => bad.push(e.message));
  let got = new Set; page.on('response', (r) => { if (r.url().endsWith('.webp') && r.ok()) got.add(r.url().slice(-8)); });
  await page.goto(base + path); await page.waitForTimeout(7000); update = 'done';
  const all = path === '/#lite' ? 325 : 86; for (let k = 0; k < 40 && got.size < all; k++) await page.waitForTimeout(500);
  console.log(`update, ${how} ${path}: ${got.size} of ${all} pictures`);
  if (got.size < all) bad.push(`${path} still misses pictures after an update (${how})`);
  await page.close();
}
await browser.close(); server.close();
console.log(bad.length ? bad : 'ok'); process.exit(bad.length ? 1 : 0);
