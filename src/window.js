/**
 * Errand's own window: one page, on this computer only, that asks the person for a value and says what came of it.
 * It decides nothing. It passes on what was typed and shows the answer. The value from the file is never sent to it.
 */
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const file = (p) => fs.readFileSync(new URL(p, import.meta.url));

/** A small window without tabs if there is a browser that can, else a tab in the usual one. */
function openBrowser(url) {
  const app = [`--app=${url}`, '--window-size=440,720', '--no-first-run'], env = process.env;
  const win = process.platform === 'win32' && ['ProgramFiles', 'ProgramFiles(x86)', 'LocalAppData'].flatMap((k) => env[k] ? [`${env[k]}\\Google\\Chrome\\Application\\chrome.exe`, `${env[k]}\\Microsoft\\Edge\\Application\\msedge.exe`] : []).find((p) => fs.existsSync(p));
  const [cmd, args] = win ? [win, app]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]; // shortcut: a plain tab on Mac and Linux, until somebody can try a window there
  const p = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  p.on('error', () => {}); // no page is fetched then, and `failed` is called
  p.unref();
}

/**
 * `answer(value, save)` gets a string, or null for "not sure" and for a closed window, and returns { state, again }. `save` is true if the person ticked the box.
 * `live()` turns it into the view of what is left: it gives the page what to show, again and again.
 * `page`: another body for the same look. `step` in an answer is for that page.
 * `failed()` is called if nothing opened the page in time. Returns a function that ends it.
 */
export function askInWindow(question, answer, failed, { open = openBrowser, wait = 10_000, limit = 600_000, live, page: own } = {}) {
  let ticket = randomUUID(), over = false, timer;
  const key = randomUUID(), nonce = randomUUID();
  const end = () => { over = true; clearTimeout(timer); server.close(); setTimeout(() => server.closeAllConnections(), 500).unref(); };
  const server = http.createServer((req, res) => {
    const host = `127.0.0.1:${server.address()?.port}`, say = (code, body = '', head = {}) => res.writeHead(code, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', connection: 'close', ...head }).end(body);
    // Another site can make a browser call this address, under a name of its own or from a page of its own.
    if (over || req.headers.host !== host) return say(403);
    if (req.method === 'GET' && ticket && req.url === `/${ticket}`) {
      ticket = null; // the address can be seen in the list of running programs, so it works once
      // The view of what is left has the same look, and only a body of its own.
      const base = file('./window.html').toString(), page = (live || own ? base.slice(0, base.indexOf('<script')) + file(own ?? './left.html') : base).replaceAll('NONCE', nonce).replace('PAGEKEY', key).replace('/*FONT*/', () => file('../demo/fonts/host-grotesk.woff2').toString('base64')).replace('/*DISPLAY*/', () => file('../demo/fonts/gloock.woff2').toString('base64')).replace('/*ASK*/null', () => JSON.stringify(question).replace(/</g, '\\u003c'));
      return say(200, page, { 'content-type': 'text/html; charset=utf-8',
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; font-src data:; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` });
    }
    // In a header and not a cookie: a browser sends cookies to every port of this computer, and two questions would share one.
    if (req.headers['x-errand'] !== key) return say(403);
    // The page holds this open for as long as it is there. A message sent while closing does not always arrive.
    if (req.method === 'GET' && req.url === '/open') {
      clearTimeout(timer); // only now is there somebody to wait for
      timer = setTimeout(() => { if (!over) { answer(null); end(); } }, limit);
      return void res.writeHead(200).on('close', () => { if (!over) { answer(null); end(); } }).flushHeaders();
    }
    if (live && req.method === 'GET' && req.url === '/left') return say(200, JSON.stringify(live()), { 'content-type': 'application/json' });
    if (req.method !== 'POST' || req.url !== '/answer' || req.headers.origin !== `http://${host}`) return say(403);
    let body = '';
    req.setEncoding('utf8').on('data', (d) => { body += d; if (body.length > 4000) req.destroy(); }).on('end', () => {
      let value, save, step;
      try { ({ value, save, step } = JSON.parse(body)); } catch { return say(400); }
      if (over || !(value === null || typeof value === 'string')) return say(400);
      const r = answer(value, save === true, step) ?? { state: 'over' };
      say(200, JSON.stringify(r), { 'content-type': 'application/json' });
      if (!r.again) end();
    });
  });
  const fail = () => { if (!over) { end(); failed(); } };
  server.on('error', fail);
  server.listen(0, '127.0.0.1', () => { if (over) return; timer = setTimeout(fail, wait); try { open(`http://127.0.0.1:${server.address().port}/${ticket}`); } catch { fail(); } });
  return end;
}
