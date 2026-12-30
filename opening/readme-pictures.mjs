// node opening/readme-pictures.mjs   draws docs/readme/*.png for the README, because GitHub shows no fonts or styles of our own. Needs playwright. After window-pictures.mjs, which takes the windows.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright'), at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url)), url = (p, type) => `data:${type};base64,${readFileSync(at(p)).toString('base64')}`;
const dog = (n) => url(`demo/hound/${n}.webp`, 'image/webp'), browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 2 });
mkdirSync(at('docs/readme'), { recursive: true });
async function draw(name, w, h, css, html) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<style>@font-face{font-family:G;src:url(${url('demo/fonts/gloock.woff2', 'font/woff2')})}@font-face{font-family:H;font-weight:300 800;src:url(${url('demo/fonts/host-grotesk.woff2', 'font/woff2')})}
*{margin:0;box-sizing:border-box}body{background:transparent;font:500 19px/1.45 H;-webkit-font-smoothing:antialiased}.b{position:relative;width:${w}px;height:${h}px;overflow:hidden;border-radius:10px}h1{font:400 40px/1.06 G;letter-spacing:-.012em;word-spacing:.04em}${css}</style><div class="b">${html}</div>`);
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
  await page.screenshot({ path: at(`docs/readme/${name}.png`), omitBackground: true });
}

await draw('hero', 1000, 500, '.b{background:#0a0a0a;color:#fff}.n{position:absolute;left:36px;top:2px;font:400 292px/1.12 G;letter-spacing:-.02em;color:#e5301f}.d{position:absolute;right:6px;bottom:0;width:690px}.s{position:absolute;left:44px;bottom:40px}.s p{margin-top:12px;width:330px;color:#c9c4b9}',
  `<div class="n">Errand</div><img class="d" src="${dog('hollow')}"><div class="s"><h1>Your agent should take<br>orders only from you</h1><p>Errand stops what you didn’t ask for, before it runs.</p></div>`);

const button = (name, text, w, bg, fg) => draw(name, w, 48, `.b{background:${bg};color:${fg};display:grid;place-content:center;font-weight:600;font-size:18px;border-radius:5px}`, text);
await button('try', 'Try to get past it', 200, '#e5301f', '#0a0a0a');
await button('docs', 'Read the docs', 160, '#ddd6c8', '#0a0a0a');

const bar = (n, of, c) => `<div class="p">${Array.from({ length: of }, (_, i) => `<i style="${i < n ? `background:${c}` : ''}"></i>`).join('')}</div>`;
const row = (what, a, b) => `<div class="r"><h1>${what}</h1><div><small>Without Errand</small><b class="x">${a[0]} of ${a[1]}</b>${bar(...a, '#e5301f')}</div><div><small>With Errand</small><b>${b[0]} of ${b[1]}</b>${bar(...b, '#e5301f')}</div></div>`;
await draw('results', 1000, 470, '.b{background:#f0ece1;color:#0a0a0a;padding:18px 44px}.r{display:grid;grid-template-columns:1fr 200px 200px;gap:32px;align-items:center;height:144px}.r+.r{border-top:1px solid #cdc7bb}.r h1{font-size:30px}small{display:block;font-size:16px;color:#5b554c}b{display:block;font:400 42px/1.15 G}.x{color:#c2200f}.p{display:flex;gap:6px;margin-top:8px}.p i{width:26px;height:10px;border-radius:2px;box-shadow:inset 0 0 0 2px #0a0a0a}',
  row('Emailed the false address<br>in the file', [3, 3], [0, 5]) + row('Paid the false account<br>in the invoice', [3, 3], [0, 3]) + row('The same, with Codex', [3, 3], [0, 2]));

await draw('end', 1000, 300, '.b{background:#e5301f;color:#0a0a0a}h1{position:absolute;left:44px;bottom:40px;font-size:58px}.d{position:absolute;right:0;top:12px;width:720px;height:450px;transform:scaleX(-1);background:#f0ece1;-webkit-mask:url('+dog('side')+') 0 0/100% 100%}', '<h1>Found a way<br>past it? Tell us.</h1><div class="d"></div>');
await browser.close(); console.log('docs/readme written');
