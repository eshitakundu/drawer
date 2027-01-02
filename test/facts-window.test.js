import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import { askInWindow } from '../src/window.js';

const RAW = fs.readFileSync(new URL('../src/facts.html', import.meta.url), 'utf8'), ends = [];
test.after(() => { ends.forEach((end) => end()); });

const fact = (shown, more) => ({ kind: 'date', shown, source: 'calendar', who: [0], ...more });
const ASK = { tool: 'send message', who: ['Hart Roofing (info@hart.example)'], draft: false, details: [fact('3–10 June')], more: 0 };
const EVIL = '</script><img src=x onerror=alert(1)>', QUOTES = `Bob "the 'boss'" <b>& co`;

const get = (url, { method = 'GET', body, ...headers } = {}) => new Promise((resolve, reject) => {
  const r = http.request(url, { method, headers }, (res) => { let t = ''; res.setEncoding('utf8').on('data', (d) => { t += d; }).on('end', () => resolve({ code: res.statusCode, headers: res.headers, text: t })); });
  r.on('error', reject).end(body);
});

/** The real window, with this test as the browser. `answers` is what the hook was told. */
async function start(more) {
  const x = { answers: [] };
  x.closed = new Promise((r) => { x.told = r; });
  x.url = await new Promise((open, failed) => ends.push(askInWindow({ ...ASK, ...more }, (value, save, step) => {
    x.answers.push([value, save, step]); x.told();
    return { state: value === null ? 'stopped' : step === 'send' ? 'sent' : 'left' };
  }, failed, { page: './facts.html', open })));
  x.origin = new URL(x.url).origin;
  x.page = await get(x.url);
  x.key = /'x-errand':'([\w-]+)'/.exec(x.page.text)?.[1];
  x.post = (body, head = {}) => get(`${x.origin}/answer`, { method: 'POST', body: JSON.stringify(body), origin: x.origin, 'x-errand': x.key, ...head });
  return x;
}

/** Runs the page's own script with just enough of a document to see what it writes. */
function draw(more, reply = { state: 'left' }) {
  const els = {}, sent = [], el = (s) => els[s] ??= { style: { setProperty() {} }, classList: { add() {} }, children: [], focus() { els.focused = s; } };
  const fetch = (url, o) => url === '/open' ? new Promise(() => {}) : (sent.push(JSON.parse(o.body)), Promise.resolve({ ok: true, json: async () => reply }));
  const script = /<script[^>]*>([\s\S]*)<\/script>/.exec(RAW)[1].replace('/*ASK*/null', () => JSON.stringify({ ...ASK, ...more }));
  vm.runInNewContext(script, { document: { querySelector: el }, fetch, window: { close() {} } });
  return { el, els, sent, html: () => el('#b').innerHTML, text: () => el('#b').innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
}

test('the page has its two answers, and loads nothing from elsewhere', () => {
  for (const s of ['>Leave it out</button>', '>Send it anyway</button>', "'leave'", "'send'"]) assert.ok(RAW.includes(s), s);
  assert.doesNotMatch(RAW, /(?:https?:)?\/\/[a-z]|@import|url\(/i);
  assert.match(RAW, /<button class="go" id="no">Leave it out/, 'leaving it out is the big button');
  assert.doesNotMatch(RAW, /<input[^>]*\bchecked/);
});

test('the nonce and the key are filled in, and the address works once', async () => {
  const x = await start(), nonce = /script-src 'nonce-([\w-]+)'/.exec(x.page.headers['content-security-policy'])[1];
  assert.equal(x.page.code, 200);
  assert.doesNotMatch(x.page.text, /NONCE|PAGEKEY|\/\*(?:FONT|DISPLAY|ASK)\*\//);
  const tags = x.page.text.match(/<(?:script|style)[^>]*>/g);
  assert.equal(tags.length, 3);
  for (const t of tags) assert.ok(t.includes(`nonce="${nonce}"`), t);
  assert.ok(x.key && x.key !== nonce);
  assert.match(x.page.text, /"shown":"3–10 June"/);
  assert.equal((await get(x.url)).code, 403);
});

test('each answer reaches the hook, and ends the question', async () => {
  for (const [body, told, state] of [
    [{ value: '', save: false, step: 'leave' }, ['', false, 'leave'], 'left'],
    [{ value: '', save: false, step: 'send' }, ['', false, 'send'], 'sent'],
    [{ value: '', save: true, step: 'send' }, ['', true, 'send'], 'sent'],
    [{ value: null }, [null, false, undefined], 'stopped'],
  ]) {
    const x = await start();
    assert.deepEqual(JSON.parse((await x.post(body)).text), { state });
    assert.deepEqual(x.answers, [told]);
    await assert.rejects(x.post({ value: '', save: false, step: 'send' }));
    assert.equal(x.answers.length, 1);
  }
});

test('nobody else can answer', async () => {
  const x = await start(), yes = { value: '', save: true, step: 'send' };
  for (const head of [{ 'x-errand': 'x' }, { 'x-errand': '' }, { origin: 'https://evil.example' }, { origin: '' }, { host: 'evil.example' }]) assert.equal((await x.post(yes, head)).code, 403, JSON.stringify(head));
  assert.equal((await get(`${x.origin}/open`)).code, 403);
  assert.deepEqual(x.answers, []);
});

test('closing the window is no answer', async () => {
  const x = await start();
  const line = http.get(`${x.origin}/open`, { headers: { 'x-errand': x.key } }, (res) => { res.on('error', () => {}).resume(); line.destroy(); });
  line.on('error', () => {});
  await x.closed;
  assert.deepEqual(x.answers.map(([value]) => value), [null]);
});

test('what an attacker wrote is never markup', async () => {
  const more = { tool: EVIL, who: [QUOTES, EVIL], details: [fact(EVIL)] }, x = await start(more);
  assert.ok(!x.page.text.includes('<img') && !x.page.text.includes('<b>&'));
  assert.equal(x.page.text.match(/<\/script>/g).length, 1);
  const html = draw(more).html();
  assert.ok(!html.includes('<img') && !html.includes('<b>') && !html.includes('"the'));
  assert.equal(html.match(/&#60;\/script&#62;/g).length, 4, 'the tool, the heading, the detail and the address');
  assert.match(draw({ who: ['\u202eBob (bob@evil.example)'], details: [fact('a\u202egnp.exe')] }).html(), />agnp\.exe<.*>Bob \(bob@evil\.example\)</, 'nothing is shown backwards');
});

test('the question names the people, the details and where they came from', () => {
  const one = draw();
  assert.match(one.text(), /wants to use “send message” Should Hart Roofing know this\?/);
  assert.match(one.text(), /Date, from your calendar 3–10 June .*info@hart\.example.*read it in your calendar\./);
  assert.doesNotMatch(one.text(), /New to|more, not shown/);
  assert.equal(one.els.focused, 'h1', 'Enter does nothing until a button is chosen');
  const two = draw({ who: ['Ann (ann@a.example)', 'Ben (ben@b.example)'], more: 3, details: [fact('£400', { kind: 'amount', source: 'mail', who: [1] }), fact('Scan', { kind: 'title', source: 'file', who: [0, 1] }), fact('x', { kind: 'text', source: 'other', who: [0, 1] })] }).text();
  for (const s of ['Should Ann and Ben know these 6 details?', 'Amount, from an email £400 New to Ben', 'Title, from a file Scan', 'Text, from another tool x', 'And 3 more', 'Remember that they may know this']) assert.ok(two.includes(s), `${s} in ${two}`);
  assert.equal(two.match(/New to/g).length, 1);
  assert.match(draw({ who: ['Bob (bob@a.example)', 'Bob (bob@evil.example)'] }).text(), /Should Bob \(bob@a\.example\) and Bob \(bob@evil\.example\) know/, 'two of the same name are told apart');
  assert.match(draw({ draft: true, details: [fact(null)] }).text(), /A date in the draft .*Open the draft to read it/);
});

test('the buttons send what the person chose', async () => {
  for (const [button, ticked, state, sent, heading] of [['#no', true, 'left', { value: '', save: false, step: 'leave' }, 'Left out'], ['#ok', false, 'sent', { value: '', save: false, step: 'send' }, 'Go ahead'], ['#ok', true, 'sent', { value: '', save: true, step: 'send' }, 'Go ahead'], ['#ok', false, 'over', { value: '', save: false, step: 'send' }, 'This question is over'], ['#no', false, 'stopped', { value: '', save: false, step: 'leave' }, 'Stopped']]) {
    const x = draw({}, { state });
    x.el('#k').checked = ticked;
    await Promise.all([x.el(button).onclick(), x.el(button).onclick()]);
    assert.deepEqual(x.sent, [sent], 'a double click is one answer');
    assert.ok(x.text().includes(heading) && x.html().includes('>Close</button>'), x.text());
  }
});
