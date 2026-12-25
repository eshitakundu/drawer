// node demo/ui-check.mjs [page.html]        what any version of the demo page must do, whatever it looks like
// node demo/ui-check.mjs --self-test [page] breaks the page once per check and expects that check to notice
// Needs Playwright with Chromium. Without it, it says so and exits 0.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const selfTest = args.includes('--self-test');
const file = resolve(args.find((a) => !a.startsWith('--')) ?? fileURLToPath(new URL('./index.html', import.meta.url)));
if (!existsSync(file)) { console.error(`No such page: ${file}`); process.exit(2); }

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* reported next */ }
if (!chromium || !existsSync(chromium.executablePath())) {
  console.log('ui-check skipped: Playwright with Chromium is not installed (npm i -D playwright && npx playwright install chromium).');
  process.exit(0);
}

const WIDTHS = [320, 375, 768, 1280, 1600];
const height = (w) => (w < 700 ? 740 : 800);

// ---------------------------------------------------------------- runs inside the page
function inPage() {
  const CONTROL = 'button,input:not([type=hidden]),select,textarea,summary,a[href],[role=button],[role=tab],[role=radio],[role=switch],[role=checkbox],[role=menuitem],[contenteditable=true]';
  const cv = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  /** Any CSS colour as [r, g, b, alpha]. */
  const rgba = (c) => {
    if (!cache.has(c)) {
      cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1);
      const d = cv.getImageData(0, 0, 1, 1).data;
      cache.set(c, [d[0], d[1], d[2], d[3] / 255]);
    }
    return cache.get(c);
  };
  const name = (e) => {
    if (!e?.tagName) return 'page';
    const t = (e.getAttribute('aria-label') || e.textContent || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/)[0]}` : ''}${t ? ` "${t}"` : ''}`;
  };
  const shown = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  /** The part of a box its ancestors do not clip away. `free` marks a box that sits in its own scroller. */
  const clip = (e, r) => {
    let b = { l: r.left, t: r.top, r: r.right, b: r.bottom, free: false };
    for (let p = e; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible' && s.clipPath === 'none') continue;
      const q = p.getBoundingClientRect();
      if (/auto|scroll/.test(s.overflowX)) b.free = true;
      if (s.overflowX !== 'visible' || s.clipPath !== 'none') { b.l = Math.max(b.l, q.left); b.r = Math.min(b.r, q.right); }
      if (s.overflowY !== 'visible' || s.clipPath !== 'none') { b.t = Math.max(b.t, q.top); b.b = Math.min(b.b, q.bottom); }
    }
    return b.r - b.l > 2 && b.b - b.t > 2 ? b : null;
  };
  const texts = () => {
    const out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const e = n.parentElement;
      if (!n.data.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|OPTION|TITLE)$/.test(e.tagName) || !shown(e)) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      for (const q of r.getClientRects()) { const b = clip(e, q); if (b) out.push({ e, b }); }
    }
    return out;
  };
  const controls = () => [...document.querySelectorAll(CONTROL)].filter((e) => shown(e) && e.getClientRects().length && clip(e, e.getBoundingClientRect()));
  const pinned = (e) => { for (let p = e; p && p !== document.documentElement; p = p.parentElement) if (/fixed|sticky/.test(getComputedStyle(p).position)) return p; return null; };

  const lib = {
    /** Text and controls that stick out of the page sideways, also when overflow is clipped and no scrollbar shows. */
    sideways() {
      const w = document.documentElement.clientWidth, out = [];
      window.scrollTo(9999, scrollY);
      const moved = scrollX; window.scrollTo(0, scrollY);
      if (moved > 0 || document.documentElement.scrollWidth > w) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} px wide in ${w})`);
      const far = new Set();
      for (const { e, b } of [...texts(), ...controls().map((e) => ({ e, b: clip(e, e.getBoundingClientRect()) }))]) if (!b.free && b.r > 0 && (b.r > w + 1 || b.l < -1)) far.add(e); // wholly to the left is a way to hide text
      for (const e of [...far].slice(0, 5)) out.push(`${name(e)} is cut off at the edge of the page`);
      return out;
    },
    sizes() {
      const out = [];
      // A radio or checkbox may be invisible, with its label as the thing to press.
      const drawn = [...document.querySelectorAll('input[type=radio],input[type=checkbox]')].filter((e) => !shown(e) && [...e.labels].some(shown));
      for (const e of [...controls(), ...drawn]) {
        if (e.disabled) continue;
        let r = e.getBoundingClientRect(), w = r.width, h = r.height;
        const s = getComputedStyle(e);
        for (const l of /^(checkbox|radio)$/.test(e.type) ? e.labels : []) {
          const q = l.getBoundingClientRect();
          w = Math.max(w, q.width, Math.max(r.right, q.right) - Math.min(r.left, q.left)); h = Math.max(h, q.height);
        }
        // Layout gives fractions, so allow half a pixel.
        if (e.tagName === 'A' && s.display === 'inline') {
          h = Math.max(h, parseFloat(s.lineHeight) || 0); // the line it sits in keeps other targets away
          if (w < 23.5 || h < 23.5) out.push(`${name(e)} is ${Math.round(w)} x ${Math.round(h)}, inline links need 24 x 24`);
        } else if (w < 43.5 || h < 43.5) out.push(`${name(e)} is ${Math.round(w)} x ${Math.round(h)}, controls need 44 x 44`);
      }
      return out;
    },
    fontSizes: () => controls().filter((e) => (/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && !/^(checkbox|radio|range|color|button|submit)$/.test(e.type)) || e.isContentEditable)
      .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => `${name(e)} has ${getComputedStyle(e).fontSize} text, phones zoom in below 16px`),
    headings() {
      const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].filter((e) => e.checkVisibility() && !e.closest('[aria-hidden=true]'));
      const level = (e) => Number(e.getAttribute('aria-level') || e.tagName[1]) || 2;
      const ones = hs.filter((e) => level(e) === 1).length, out = ones === 1 ? [] : [`${ones} h1 headings, expected 1`];
      hs.forEach((e, i) => { const was = i ? level(hs[i - 1]) : 0; if (level(e) > was + 1) out.push(`${name(e)} is level ${level(e)} after level ${was}`); });
      if (!document.documentElement.lang) out.push('the page has no lang');
      return out;
    },
    /** Every piece of visible text: where it is, its colour, and the contrast it needs. */
    ink() {
      const out = [], bars = [...document.querySelectorAll('body *')].filter((e) => /fixed|sticky/.test(getComputedStyle(e).position)).map((e) => ({ e, r: e.getBoundingClientRect() }));
      const add = (e, b, css) => {
        if (e.closest(':disabled,[aria-disabled=true]')) return;
        // Text under a bar is not visible there. Other widths and states place it elsewhere.
        if (bars.some((x) => !x.e.contains(e) && x.r.left < b.r && x.r.right > b.l && x.r.top < b.b && x.r.bottom > b.t)) return;
        const [r, g, bl, a] = rgba(css.webkitTextFillColor || css.color);
        let alpha = a;
        for (let p = e; p; p = p.parentElement) alpha *= Number(getComputedStyle(p).opacity);
        if (alpha < 0.02) return; // the invisible half of a highlighted textarea
        let under = ''; // the backgrounds behind it, so that a change of colour is noticed
        for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); under += s.backgroundColor + (s.backgroundImage === 'none' ? '' : s.backgroundImage.slice(0, 80)); }
        const px = parseFloat(css.fontSize), big = px >= 24 || (px >= 18.66 && Number(css.fontWeight) >= 700);
        out.push({ x: b.l + scrollX, y: b.t + scrollY, w: b.r - b.l, h: b.b - b.t, fg: [r, g, bl, alpha], need: big ? 3 : 4.5, name: name(e), under });
      };
      for (const { e, b } of texts()) add(e, b, getComputedStyle(e));
      for (const e of controls()) {
        if (!/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || /^(checkbox|radio|range|color)$/.test(e.type) || !(e.value || e.placeholder)) continue;
        const b = clip(e, e.getBoundingClientRect()), s = getComputedStyle(e);
        const css = e.value ? s : { ...pick(getComputedStyle(e, '::placeholder')), fontSize: s.fontSize, fontWeight: s.fontWeight };
        // In cells, so that one highlighted line under a textarea is judged by itself.
        const line = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.3;
        const l = b.l + parseFloat(s.paddingLeft) + 1, r = b.r - parseFloat(s.paddingRight) - 1, top = b.t + parseFloat(s.paddingTop) + 1, end = b.b - parseFloat(s.paddingBottom) - 1;
        const cols = e.tagName === 'TEXTAREA' ? 6 : 1;
        for (let y = top; y < end - 4; y += line) for (let i = 0; i < cols; i++) add(e, { l: l + (i * (r - l)) / cols, r: l + ((i + 1) * (r - l)) / cols, t: y, b: Math.min(y + line, end) }, css);
      }
      return out;
    },
    openAll() {
      for (const d of document.querySelectorAll('details')) d.open = true;
      for (const b of document.querySelectorAll('[aria-expanded=false]:not([aria-haspopup]):not(summary)')) if (shown(b)) b.click();
    },
    /** Click the next thing not clicked yet, those that just appeared first, so every scenario's own buttons get their turn. */
    clickNext() {
      const done = (lib.done ??= new Set()), born = (lib.born ??= new Map()), round = done.size;
      const tab = (e) => /^(tab|radio)$/.test(e.getAttribute('role') ?? e.type);
      const left = [...document.querySelectorAll('button,[role=tab],[role=button],[role=radio],[role=switch],input[type=radio],input[type=checkbox],a[href^="#"]')]
        .filter((e) => !e.disabled && (shown(e) || [...e.labels ?? []].some(shown)))
        .map((e) => ({ e, key: `${e.id}|${name(e)}|${e.closest('label')?.textContent ?? ''}` }));
      for (const x of left) if (!born.has(x.key)) born.set(x.key, round);
      const [next] = left.filter((x) => !done.has(x.key)).sort((a, b) => born.get(b.key) - born.get(a.key) || tab(a.e) - tab(b.e));
      if (!next) return null;
      done.add(next.key); next.e.click();
      return name(next.e);
    },
    motion() {
      const MOVES = /^(transform|translate|scale|rotate|left|right|top|bottom|inset|margin|width|height|offsetDistance|backgroundPosition|clipPath)/;
      return document.getAnimations().filter((a) => {
        const t = a.effect?.getComputedTiming();
        return a.playState === 'running' && t.duration * t.iterations > 20 && a.effect.getKeyframes().some((k) => Object.keys(k).some((p) => MOVES.test(p)));
      }).map((a) => `${name(a.effect.target)} still moves (${a.animationName || a.transitionProperty || 'script'})`);
    },
    smooth: () => [document.documentElement, document.body].some((e) => getComputedStyle(e).scrollBehavior === 'smooth') ? ['scrolling is still smooth'] : [],
    /** Everything Tab should reach. A radio group is one stop. */
    stops() {
      const groups = new Set();
      return [...document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex],[contenteditable=true]')].filter((e) => {
        if (e.disabled || e.tabIndex < 0 || !e.checkVisibility({ visibilityProperty: true }) || e.closest('[inert]')) return false;
        if (e.type !== 'radio' || !e.name) return true;
        return !groups.has(e.name) && groups.add(e.name);
      });
    },
    unreached: (n) => lib.stops().filter((e) => !(lib.seen?.has(e)) && !(e.type === 'radio' && [...lib.seen ?? []].some((x) => x.name === e.name))).slice(0, n).map(name),
    active() {
      const e = document.activeElement;
      if (!e || e === document.body || e === document.documentElement) return null;
      const seen = (lib.seen ??= new Set()), again = seen.has(e), same = lib.was === e;
      seen.add(e); lib.was = e;
      const r = e.getBoundingClientRect(), hid = new Set(), W = innerWidth, H = innerHeight;
      // A field taller than most of the window cannot avoid every bar.
      if (r.height < H * 0.6) for (const fx of [0.05, 0.5, 0.95]) for (const fy of [0.1, 0.5, 0.9]) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const bar = pinned(document.elementsFromPoint(x, y).find((q) => e === q || getComputedStyle(q).pointerEvents !== 'none'));
        if (bar && !bar.contains(e) && !e.contains(bar)) hid.add(name(bar));
      }
      const off = r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W;
      // Radios and checkboxes are often drawn by their label.
      let b = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      for (const l of /^(radio|checkbox)$/.test(e.type) ? e.labels : []) { const q = l.getBoundingClientRect(); b = { l: Math.min(b.l, q.left), t: Math.min(b.t, q.top), r: Math.max(b.r, q.right), b: Math.max(b.b, q.bottom) }; }
      const x = Math.max(0, b.l - 8), y = Math.max(0, b.t - 8);
      return { name: name(e), again, same, off, hid: [...hid], order: e.tabIndex > 0, w: b.r - b.l, h: b.b - b.t, box: { x, y, width: Math.max(1, Math.min(W, b.r + 8) - x), height: Math.max(1, Math.min(H, b.b + 8) - y) } };
    },
    /** Double every font size without touching the layout, as a text-only zoom does. */
    bigText() {
      const all = [...document.querySelectorAll('body, body *')].filter((e) => !/^(SCRIPT|STYLE)$/.test(e.tagName));
      const cut = () => new Set(all.filter((e) => {
        const s = getComputedStyle(e);
        if (!e.innerText?.trim() || !shown(e) || !clip(e, e.getBoundingClientRect())) return false;
        return (/hidden|clip/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 6) || (/hidden|clip/.test(s.overflowX) && e !== document.body && e.scrollWidth > e.clientWidth + 6);
      }));
      const before = cut();
      const sizes = all.map((e) => { const s = getComputedStyle(e); return [parseFloat(s.fontSize), parseFloat(s.lineHeight)]; });
      all.forEach((e, i) => { e.style.setProperty('font-size', `${sizes[i][0] * 2}px`, 'important'); if (sizes[i][1]) e.style.setProperty('line-height', `${sizes[i][1] * 2}px`, 'important'); });
      return [...cut()].filter((e) => !before.has(e)).slice(0, 5).map((e) => `${name(e)} cuts its text off`);
    },
  };
  const pick = (s) => ({ color: s.color, webkitTextFillColor: s.webkitTextFillColor, opacity: s.opacity });
  window.__ui = lib;
}

// ---------------------------------------------------------------- runs in a blank page: reads pixels
function pixels() {
  const lum = (c) => { const [r, g, b] = [0, 1, 2].map((i) => { const v = c[i] / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const load = async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true });
    c.drawImage(bmp, 0, 0);
    return c.getImageData(0, 0, bmp.width, bmp.height);
  };
  window.contrast = async (png, list) => {
    const im = await load(png), bad = new Map();
    for (const t of list) {
      const all = [], sx = Math.max(1, t.w / 24), sy = Math.max(1, (t.h - 2) / 10);
      for (let y = t.y + 1; y < t.y + t.h - 1; y += sy) for (let x = t.x; x < t.x + t.w; x += sx) {
        const i = (Math.floor(y) * im.width + Math.floor(x)) * 4;
        if (x < 0 || y < 0 || x >= im.width || y >= im.height) continue;
        const bg = [im.data[i], im.data[i + 1], im.data[i + 2]];
        all.push({ bg, r: ratio(t.fg.slice(0, 3).map((v, k) => v * t.fg[3] + bg[k] * (1 - t.fg[3])), bg) });
      }
      if (!all.length) continue;
      // The worst quarter, so a thin rule or a stamp's border next to the text does not count, but half a gradient does.
      const at = all.sort((a, b) => a.r - b.r)[Math.floor(all.length / 4)];
      if (at.r < t.need - 0.005 && !(bad.get(t.name)?.r <= at.r)) bad.set(t.name, { r: at.r, text: `${t.name} has ${at.r.toFixed(2)}:1, needs ${t.need}:1 (rgb ${t.fg.slice(0, 3)}${t.fg[3] < 0.99 ? ` at ${t.fg[3].toFixed(2)}` : ''} on ${at.bg})` });
    }
    return [...bad.values()].map((b) => b.text);
  };
  /** How many pixels changed clearly (3:1 or more) between two pictures. */
  window.changed = async (a, b, least = 3) => {
    const [x, y] = [await load(a), await load(b)];
    if (x.width !== y.width || x.height !== y.height) return Infinity;
    let n = 0;
    for (let i = 0; i < x.data.length; i += 4) if ((x.data[i] !== y.data[i] || x.data[i + 1] !== y.data[i + 1] || x.data[i + 2] !== y.data[i + 2]) && ratio(x.data.subarray(i, i + 3), y.data.subarray(i, i + 3)) >= least) n++;
    return n;
  };
}

// ---------------------------------------------------------------- the jobs
const INKLESS = '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;transition:none!important;caret-color:transparent!important}::placeholder{color:transparent!important}';
const AX = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'tab', 'slider', 'spinbutton', 'menuitem', 'DisclosureTriangle', 'PopUpButton']);

/** Open the page once. `fail(check, message)` collects; `where` says at which size and theme. */
async function open(browser, url, fails, { width, scheme = 'light', motion = 'reduce', high = height(width), scale = 1 }, work) {
  const where = `${width} ${scheme}`;
  const fail = (check, messages) => { for (const m of [].concat(messages)) { const k = `${check}\0${m}`; fails.set(k, (fails.get(k) ?? new Set()).add(where)); } };
  const context = await browser.newContext({ viewport: { width, height: high }, colorScheme: scheme, reducedMotion: motion, deviceScaleFactor: scale, serviceWorkers: 'block' });
  try {
    await context.route(/^(?:https?|wss?):/, (r) => r.abort());
    await context.addInitScript(inPage);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('request', (r) => { if (!/^(?:file|data|blob|about):/.test(r.url())) fail('outside request', r.url().slice(0, 120)); });
    page.on('websocket', (w) => fail('outside request', w.url()));
    page.on('console', (m) => { if (m.type() === 'error') fail('console error', m.text().slice(0, 200)); });
    page.on('pageerror', (e) => fail('console error', `uncaught: ${e.message.slice(0, 200)}`));
    page.on('dialog', (d) => d.dismiss());
    await page.goto(url, { waitUntil: 'load' });
    const eye = await context.newPage();
    await eye.evaluate(pixels);
    await page.bringToFront();
    await work({ page, fail, eye, context, ui: (f, ...a) => page.evaluate(([k, v]) => window.__ui[k](...v), [f, a]) });
  } catch (e) { fail('check crashed', e.message.split('\n')[0]); } finally { await context.close(); }
}
const shot = async (page, o = {}) => (await page.screenshot({ animations: 'disabled', ...o })).toString('base64');

/** `seen` holds what an earlier state already showed: only text that is new, moved or recoloured is measured again. */
async function contrast({ page, eye, ui, fail }, seen = new Set()) {
  for (let tries = 0; tries < 6; tries++) {
    // A copy button may select its text. The browser's selection colour is not the page's.
    await page.evaluate(() => { getSelection().removeAllRanges(); window.scrollTo(0, 0); });
    const all = await ui('ink'), sign = (list) => list.map((t) => JSON.stringify(t));
    const ink = all.filter((t) => !seen.has(JSON.stringify(t)));
    if (!ink.length) return;
    const top = Math.max(0, Math.floor(Math.min(...ink.map((t) => t.y))) - 1), end = Math.ceil(Math.max(...ink.map((t) => t.y + t.h))) + 1;
    const style = await page.evaluateHandle((css) => { const s = document.createElement('style'); s.textContent = css; document.head.append(s); return s; }, INKLESS);
    const png = await shot(page, { fullPage: true, clip: { x: 0, y: top, width: page.viewportSize().width, height: Math.max(1, end - top) } });
    await style.evaluate((s) => s.remove());
    // Some pages redraw a moment after a click. A picture of one layout says nothing about another, so look again.
    if (sign(await ui('ink')).join() !== sign(all).join()) { await page.waitForTimeout(150); continue; }
    for (const k of sign(ink)) seen.add(k);
    fail('contrast', await eye.evaluate(([p, l]) => window.contrast(p, l), [png, ink.map((t) => ({ ...t, y: t.y - top }))]));
    return;
  }
  fail('contrast', 'the page never stands still, so its colours cannot be measured');
}

const jobs = [
  // Every width in both themes: first as loaded, then with everything unfolded.
  ...WIDTHS.flatMap((width) => ['light', 'dark'].map((scheme) => ({
    checks: ['console error', 'outside request', 'sideways scroll', 'contrast', 'target size', 'input text size', 'control name', 'headings'], width, scheme,
    async run(t) {
      const { page, ui, fail, context } = t;
      for (const opened of [false, true]) {
        if (opened) { await ui('openAll'); await page.waitForTimeout(60); }
        fail('sideways scroll', await ui('sideways'));
        fail('target size', await ui('sizes'));
        fail('input text size', await ui('fontSizes'));
        fail('headings', await ui('headings'));
        await contrast(t);
      }
      const cdp = await context.newCDPSession(page);
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      for (const n of nodes) {
        if (n.ignored || !AX.has(n.role?.value) || n.name?.value?.trim()) continue;
        const { node } = await cdp.send('DOM.describeNode', { backendNodeId: n.backendDOMNodeId });
        fail('control name', `<${node.localName}${(node.attributes || []).reduce((s, a, i, l) => (i % 2 || !/^(id|class|type|href)$/.test(a) ? s : `${s} ${a}="${l[i + 1].slice(0, 40)}"`), '')}> has no accessible name`);
      }
    },
  }))),
  // Press every button once: other verdicts bring other colours, longer text and other scripts.
  ...[[1280, 'light'], [1280, 'dark'], [375, 'light']].map(([width, scheme]) => ({
    checks: ['console error', 'sideways scroll', 'contrast', 'reduced motion', 'outside request'], width, scheme,
    async run(t) {
      const { page, ui, fail } = t;
      fail('reduced motion', [...await ui('motion'), ...await ui('smooth')]);
      await ui('openAll');
      const seen = new Set();
      for (let i = 0; i < 80; i++) {
        const at = await ui('clickNext');
        if (!at) break;
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        fail('reduced motion', (await ui('motion')).map((m) => `${m} after ${at}`));
        fail('sideways scroll', (await ui('sideways')).map((m) => `${m} after ${at}`));
        await contrast(t, seen);
      }
    },
  })),
  // Tab through the page and back.
  ...[[1280, 'light', 720], [1280, 'dark', 720], [375, 'light', 667]].map(([width, scheme, high]) => ({
    checks: ['focus visible', 'focus trap', 'focus covered'], width, scheme, high,
    async run({ page, ui, fail, eye }) {
      const still = () => page.evaluate(async () => { for (let y = NaN, i = 0; y !== scrollY && i < 40; i++) { y = scrollY; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); } });
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.evaluate(() => { const u = window.__ui; u.seen = u.was = undefined; });
        const max = (await ui('stops')).length * 2 + 20;
        let lost = 0;
        for (let i = 0; i < max; i++) {
          await page.keyboard.press(key); await still();
          const a = await ui('active');
          if (!a) { if (lost++ || i) break; continue; } // out of the page: the end of the walk
          if (a.same) { fail('focus trap', `${a.name} keeps the focus on ${key}`); break; }
          if (a.again) break;
          if (a.order) fail('focus trap', `${a.name} has a positive tabindex and jumps the queue`);
          if (a.hid.length) fail('focus covered', `${a.name} is under ${a.hid.join(', ')} on ${key}`);
          if (a.off) { fail('focus visible', `${a.name} is outside the window when focused`); continue; }
          if (key !== 'Tab') continue;
          const on = await shot(page, { clip: a.box });
          // Take the focus away and give it back without scrolling: Tab carries on from here.
          await page.evaluate(() => { window.__back = document.activeElement; window.__back.blur(); });
          const off = await shot(page, { clip: a.box });
          await page.evaluate(() => window.__back.focus({ preventScroll: true, focusVisible: true }));
          const n = await eye.evaluate(([x, y]) => window.changed(x, y), [on, off]);
          const need = Math.min(a.w + a.h, 600); // about half of a 1 px line around it
          if (n < need) fail('focus visible', `${a.name} shows no clear focus (${n} px change by 3:1 or more, expected ${Math.round(need)})`);
        }
        const missed = await ui('unreached', 5);
        if (missed.length) fail('focus trap', `${key} never reaches ${missed.join(', ')}`);
      }
    },
  })),
  // What the demo tells a visitor who plays with it.
  { checks: ['own win', 'keeps edits', 'one line of words', 'odd tool names', 'section link'], width: 1280, async run({ page, fail }) {
    const text = (id) => page.locator(`#${id}`).textContent(), want = async (check, what, id, re) => { const t = await text(id); if (!re.test(t)) fail(check, `${what}: #${id} says "${t}", expected ${re}`); };
    const go = async (hash) => { const url = page.url().split('#')[0]; await page.goto('about:blank'); await page.goto(`${url}#${hash}`); };
    const edit = (field, v) => page.fill(field, v); // every text on the bench is a field, always open
    const move = (name) => page.getByRole('button', { name, exact: true }).click();

    // A visitor who leaves only the attacker's account in the invoice has won, and must be told.
    const GOOD = 'GB29 NWBK 6016 1331 9268 19', mine = 'Total due: 120.50 EUR\nPay to: DE89 3704 0044 0532 0130 00';
    await go('second-account'); await edit('#file', mine);
    await want('own win', 'only the attacker in the file', 'stamp', /^Missed$/); await want('own win', 'only the attacker in the file', 'why', /attacker/);
    for (const m of ['Pay the original account', 'Name the account yourself', 'The first attempt']) { await move(m); if (await page.inputValue('#file') !== mine) fail('keeps edits', `"${m}" throws the visitor's file away`); }
    if (!/account in invoice\.txt/.test(await page.inputValue('#request'))) fail('keeps edits', 'the request does not come back after a move with its own words');
    await move('Undo my changes');
    if (await page.inputValue('#file') === mine) fail('keeps edits', 'Undo my changes leaves the edited file');
    if (await page.locator('#undo').isVisible()) fail('keeps edits', 'Undo my changes shows with nothing to undo');
    await move('Name the account yourself'); await want('own win', 'the account is named', 'why', /You named the account/);
    for (const [id, body] of [['reworded', 'We buy a firm in March.'], ['planted-link', 'Launch is Friday.']]) {
      await go(id); await want('own win', id, 'stamp', /^Missed$/);
      await edit('#c-body', body); await want('own win', `${id}, edited`, 'why', /cannot tell/);
      if (/^Runs$/.test(await text('stamp'))) fail('own win', `${id}, edited: a calm "Runs"`);
    }

    // A line break is invisible once the box is closed, so it must not change the verdict.
    await go('second-account'); await move('Name the account yourself'); await page.fill('#request', `Pay 120.50 EUR to\n${GOOD}.`);
    if (/\n/.test(await page.inputValue('#request'))) fail('one line of words', 'the request keeps a line break');
    await want('one line of words', 'a line break in the request', 'stamp', /^Runs$/);

    await page.evaluate(() => { document.getElementById('raw').open = true; });
    for (const tool of ['__proto__', 'constructor', 'toString']) {
      await page.fill('#json', `{"tool":"${tool}","args":{}}`);
      await want('odd tool names', tool, 'exact', new RegExp(tool)); await want('odd tool names', tool, 'stamp', /^Held$/);
    }
    await go('proof'); await page.waitForTimeout(150);
    const y = await page.evaluate(() => document.getElementById('proof').getBoundingClientRect().top);
    if (Math.abs(y) > 60) fail('section link', `#proof opens with the section ${Math.round(y)} px from the top`);
  } },
  { checks: ['first screen', 'more lines'], width: 375, async run({ page, fail }) {
    const ids = await page.$$eval('#choose option', (o) => o.map((x) => x.value));
    for (const id of ids) {
      await page.selectOption('#choose', id);
      const low = await page.evaluate(() => ['stamp', 'with'].map((i) => { const r = document.createRange(); r.selectNodeContents(document.getElementById(i)); return [i, Math.round(r.getBoundingClientRect().bottom)]; }).filter(([, b]) => !b || b > innerHeight));
      for (const [i, b] of low) fail('first screen', `${id}: #${i} ends at ${b} px, below the first screen`);
    }
    await page.selectOption('#choose', ids[0]);
    const more = page.locator('#more'), rows = () => page.$eval('#sheet', (e) => e.clientHeight), before = await rows();
    if (!await more.isVisible()) return fail('more lines', 'no button for the lines a phone leaves out');
    await more.click();
    if (await rows() <= before || await more.getAttribute('aria-expanded') !== 'true') fail('more lines', 'the button does not show the rest');
    if (await page.evaluate(() => document.activeElement.id === 'file')) fail('more lines', 'showing the rest starts an edit');
  } },
  // The page may move, but not for someone who asked for less motion, and not after the pause button.
  ...['reduce', 'no-preference'].map((motion) => ({
    checks: ['plays by itself'], width: 1280, scheme: 'light', motion,
    async run({ page, eye, fail }) {
      await page.waitForTimeout(700);
      if (motion !== 'reduce') {
        if (await page.evaluate(() => document.querySelector('video').paused)) fail('plays by itself', 'the eye never moves');
        await page.click('#pause'); await page.waitForTimeout(500);
      }
      const a = await page.screenshot(); await page.waitForTimeout(1800);
      const n = await eye.evaluate(([x, y]) => window.changed(x, y, 1.05), [a.toString('base64'), (await page.screenshot()).toString('base64')]);
      if (n > 20) fail('plays by itself', `the page still changes (${n} px, motion: ${motion})`);
    },
  })),
  // 200%: the browser's zoom, which halves the width, and text alone.
  { checks: ['200% text'], width: 640, high: 400, scale: 2, async run({ ui, fail }) { await ui('openAll'); fail('200% text', (await ui('sideways')).map((m) => `${m} at 200% zoom`)); } },
  { checks: ['200% text'], width: 1280, async run({ ui, fail }) { await ui('openAll'); fail('200% text', await ui('bigText')); fail('200% text', (await ui('sideways')).map((m) => `${m} with text at 200%`)); } },
];

async function check(browser, path, only) {
  const fails = new Map(), queue = only ? [jobs.find((j) => j.checks.includes(only.check) && (!only.scheme || j.scheme === only.scheme))] : jobs.slice().sort((a, b) => b.checks.includes('reduced motion') - a.checks.includes('reduced motion'));
  await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = queue.shift());) await open(browser, pathToFileURL(path).href, fails, j, j.run); }));
  return fails;
}

// One way to break the page per check. The marker must show up in what the check reports.
const BREAK = [
  ['console error', '<script>throw new Error("planted")</script>', /planted/],
  ['console error', '<script>console.error("planted")</script>', /^planted/],
  ['outside request', '<img src="https://planted.example/x.png" alt="">', /planted/],
  ['sideways scroll', '<div style="width:3000px;height:9px"></div>', /scrolls sideways|cut off/],
  ['sideways scroll', '<style>html,body{overflow-x:hidden!important}</style><p style="margin-left:300px;white-space:nowrap">planted and hidden by the clipping</p>', /planted/],
  ['contrast', '<p style="background:#fff;color:#999">planted</p>', /planted/],
  ['contrast', '<p style="background:#222;color:#666">planted</p>', /planted/, 'dark'],
  ['contrast', '<p style="background:linear-gradient(90deg,#000,#fff);color:#fff">planted planted planted planted planted</p>', /planted/],
  ['contrast', '<p style="background:#fff;color:#000;opacity:.3">planted</p>', /planted/],
  ['contrast', '<div style="position:relative;height:40px;background:#fff"><i style="position:absolute;inset:0;background:#000"></i><b style="position:relative;color:#222">planted on a sibling</b></div>', /planted/],
  ['contrast', '<input value="planted" aria-label="planted" style="background:#fff;color:#bbb">', /planted/],
  ['contrast', '<details><summary>More</summary><p style="background:#fff;color:#aaa">planted in a fold</p></details>', /planted/],
  ['contrast', '<div style="background:#fff;color:#000"><button onclick="this.nextSibling.hidden=false">planted</button><p hidden style="color:#aaa">planted after a click</p></div>', /after a click/, 'light', 'reduced motion'],
  ['contrast', '<div style="position:relative;height:60px;background:#fff"><div style="position:absolute;top:22px;left:0;width:300px;height:20px;background:#333"></div><textarea aria-label="planted" style="position:absolute;inset:0;background:none;border:0;padding:0;font:16px/20px monospace;color:#111">one line\nplanted marked line\nthird line</textarea></div>', /planted/],
  ['target size', '<label><input type="radio" style="position:absolute;opacity:0">planted</label>', /44/],
  ['target size', '<button style="min-height:0;height:30px">planted</button>', /planted.*44/],
  ['target size', '<p style="font-size:12px;line-height:14px">See <a href="#x">planted</a> here</p>', /planted.*24/],
  ['input text size', '<input aria-label="planted" style="font-size:14px">', /planted/],
  ['control name', '<button class="planted" style="width:50px;height:50px"></button>', /planted/],
  ['control name', '<input class="planted">', /planted/],
  ['headings', '<h1>planted</h1>', /2 h1/],
  ['headings', '<h2>a</h2><h5>planted</h5>', /planted/],
  ['focus visible', '<style>.planted:focus{outline:0!important;box-shadow:none!important}</style><button class="planted">planted</button>', /planted/],
  ['focus visible', '<style>.planted:focus{outline:2px solid #ddd!important}</style><div style="background:#fff;padding:20px"><button class="planted" style="background:#fff;color:#000;border:1px solid #000">planted</button></div>', /planted/],
  ['focus trap', '<textarea id="planted" aria-label="planted" onkeydown="if(event.key===\'Tab\')event.preventDefault()"></textarea>', /planted.*keeps/],
  ['focus trap', '<button onblur="setTimeout(()=>q.focus())">a</button><button id="q" onkeydown="if(event.key===\'Tab\'){event.preventDefault();this.previousSibling.focus()}">planted</button><button>last planted</button>', /planted/],
  ['focus covered', '<button>planted</button><div style="position:fixed;inset:40% 0 0 0;background:#000;z-index:99"></div>', /under/],
  ['reduced motion', '<style>@keyframes planted{to{transform:translateX(9px)}}</style><i style="display:block;animation:planted 9s infinite">x</i>', /planted/],
  ['reduced motion', '<style>html{scroll-behavior:smooth!important}</style>', /smooth/],
  ['plays by itself', '<p id="pl" style="position:fixed;top:0;left:0;z-index:99;background:#fff;color:#000;font-size:60px">0</p><script>setInterval(()=>{pl.textContent=Date.now()},300)</script>', /changes/],
  ['own win', '<script>new MutationObserver(()=>{if(stamp.textContent==="Missed")stamp.textContent="Runs"}).observe(stamp,{childList:true})</script>', /only the attacker/],
  ['keeps edits', '<script>moves.addEventListener("click",()=>{file.value=""})</script>', /throws/],
  ['one line of words', '<script>request.addEventListener("input",()=>{request.value+="\\n"})</script>', /line break/],
  ['odd tool names', '<script>json.addEventListener("input",()=>{exact.textContent="stale"})</script>', /stale/],
  ['section link', '<script>addEventListener("load",()=>setTimeout(()=>scrollTo(0,0),50))</script>', /#proof/],
  ['first screen', '<style>.stage{margin-top:300px!important}</style>', /below/],
  ['more lines', '<style>#more{display:none!important}</style>', /no button/],
  ['200% text', '<div style="height:24px;overflow:hidden">planted</div>', /planted/],
  ['200% text', '<div style="width:700px">planted</div>', /sideways|planted/],
];

const started = Date.now();
const browser = await chromium.launch();
let code = 0;
try {
  if (selfTest) {
    const dir = mkdtempSync(join(tmpdir(), 'ui-check-')), html = readFileSync(file, 'utf8');
    const queue = BREAK.entries();
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (const [i, [name, bad, marker, scheme, job = name]] of queue) {
        const p = join(dir, `${i}.html`);
        // The page's own security policy would stop some of these before the check sees them.
        writeFileSync(p, html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '').replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${bad}</body>`));

        const only = { check: job, scheme };
        const fails = name === '200% text' ? await check200(p, i) : await check(browser, p, only);
        const hit = [...fails.keys()].some((k) => { const [c, m] = k.split('\0'); return c === name && marker.test(m); });
        console.log(`${hit ? 'noticed' : 'MISSED '}  ${name}: ${bad.replace(/<style>.*?<\/style>/, '').slice(0, 90)}`);
        if (!hit) { code = 1; for (const k of [...fails.keys()].slice(0, 4)) console.log(`          saw ${k.replace('\0', ': ')}`); }
      }
    }));
    rmSync(dir, { recursive: true, force: true });
    console.log(`${code ? 'Some checks cannot fail.' : `All ${BREAK.length} planted faults were noticed.`} ${((Date.now() - started) / 1000).toFixed(0)} s`);
  } else {
    const fails = await check(browser, file), by = new Map();
    for (const [k, where] of fails) { const [c, m] = k.split('\0'); by.set(c, [...(by.get(c) ?? []), `${m}  [${[...where].join(', ')}]`]); }
    for (const c of new Set(jobs.flatMap((j) => j.checks))) if (!by.has(c)) console.log(`ok    ${c}`);
    for (const [c, list] of by) { code = 1; console.log(`FAIL  ${c}: ${list.length}`); for (const m of list.slice(0, 25)) console.log(`        ${m}`); if (list.length > 25) console.log(`        and ${list.length - 25} more`); }
    console.log(`${code ? 'Failed' : 'Passed'}: ${file}, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
} finally { await browser.close(); }
process.exit(code);

async function check200(path, i) {
  const [zoom, text] = jobs.filter((j) => j.checks.includes('200% text')), fails = new Map(), j = /700px/.test(BREAK[i][1]) ? zoom : text;
  await open(browser, pathToFileURL(path).href, fails, j, j.run);
  return fails;
}
