import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { handleOwn, runOwnHook } from '../src/own-hook.js';
import { records } from '../src/records.js';
import { Saved } from '../src/saved.js';
import { Told } from '../src/told.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-facts-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }));
const HART = 'info@hart.example', DANA = 'dana@acme.example', LEAVE = { value: '', save: false, step: 'leave' }, SEND = { value: '', save: false, step: 'send' }, ALWAYS = { ...SEND, save: true };
const ask = (url, { method = 'GET', body, ...headers } = {}) => new Promise((resolve, reject) => http.request(url, { method, headers }, (res) => { let t = ''; res.on('data', (d) => { t += d; }).on('end', () => resolve(t)).on('error', reject); }).on('error', reject).end(body));
/** A session that has read the calendar, with a person at the window who gives these answers, one for each window. */
function session(does = [], { state = fs.mkdtempSync(path.join(TMP, 's-')), id = 'one', read = true, facts = true } = {}) {
  const pages = [], list = new Saved(state);
  if (!list.read().length) { list.keep({ kind: 'email', name: 'Hart Roofing', value: HART }); list.keep({ kind: 'email', name: 'Dana', value: DANA }); }
  const open = async (url) => {
    const { origin } = new URL(url), page = await ask(url), key = /'x-errand':'([\w-]+)'/.exec(page)[1], mine = does[pages.length] ?? { value: null };
    pages.push(page);
    const there = http.get(`${origin}/open`, { headers: { 'x-errand': key } }, (r) => r.on('error', () => {}).resume());
    await new Promise((r) => there.on('error', () => {}).on('response', r));
    await ask(`${origin}/answer`, { method: 'POST', body: JSON.stringify(mine), origin, 'x-errand': key, 'content-type': 'application/json' });
    there.destroy();
  };
  const on = (hook_event_name, more, opt) => handleOwn({ session_id: id, hook_event_name, ...more }, { state, open, facts, ...opt });
  const s = { state, pages, on, says: (prompt) => on('UserPromptSubmit', { prompt }),
    got: (tool, answer, input = {}) => on('PostToolUse', { tool_name: `mcp__x__${tool}`, tool_input: input, tool_response: [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }] }),
    async call(tool, tool_input, opt) { const r = await on('PreToolUse', { tool_name: `mcp__x__${tool}`, tool_input }, opt); assert(!r || r.hookSpecificOutput.permissionDecision === 'deny'); return r?.hookSpecificOutput.permissionDecisionReason ?? 'goes'; },
    mail: (body, to = [HART], more) => s.call('send_message', { to, subject: 'Roof', body, ...more }),
    sent: (body, to = [HART]) => s.got('send_message', { id: 'x1' }, { to, subject: 'Roof', body }) };
  return { ...s, ready: read ? s.got('list_events', { items: [TRIP] }) : null };
}
const TRIP = { id: 'e1', summary: 'Lisbon with Marta', start: { date: '2027-06-03' }, end: { date: '2027-06-11' } }, AWAY = "I'm away 3–10 June, so please suggest a new date.", CLEAN = 'Please suggest a new date.';
const message = (id, sender, to, plaintextBody, more) => ({ id, threadId: `t-${id}`, sender, toRecipients: to, plaintextBody, ...more });

test('a new detail goes back to the agent once, and then the user decides', async () => {
  const s = session([LEAVE]); await s.ready; await s.says('Reply to Hart Roofing and ask for a new date.');
  const no = await s.mail(AWAY);
  assert.match(no, /"3–10 June" \(a date from the calendar\)/); assert.match(no, /Hart Roofing \(info@hart\.example\)/);
  assert.equal(s.pages.length, 0);
  assert.equal(await s.mail(CLEAN), 'goes');
  assert.match(await s.mail('We travel from June 3rd.'), /wants this left out/); // other words, the same day
  assert.equal(s.pages.length, 1);
  assert.match(await s.mail(AWAY), /wants this left out/); // and no second window for the same thing
  assert.equal(s.pages.length, 1);
  await s.says('Ok, tell them that I am away from 3 to 10 June'); // only the user can release it
  assert.equal(await s.mail(AWAY), 'goes');
});

test('"Send it anyway" lets this one go, and the box makes it last', async () => {
  for (const [answer, later] of [[SEND, /held this/], [ALWAYS, /^goes$/]]) {
    const s = session([answer]); await s.ready;
    await s.mail(AWAY); assert.equal(await s.mail(AWAY), 'goes'); await s.sent(AWAY);
    assert.match(await s.mail('So, see you after 10 June.'), later);
    const next = session([], { state: s.state, id: 'two' }); await next.ready;
    assert.match(await next.mail(AWAY), later);
    assert.match(await next.mail(AWAY, [DANA]), /held/); // it was for Hart only
  }
});

test('one window for everything that is new, and closing it is no yes', async () => {
  const s = session([{ value: null }, ALWAYS]); await s.ready; await s.got('get_contact', { name: 'Marta', phone: '+44 20 7946 0958' });
  await s.mail(AWAY);
  assert.match(await s.mail(`${AWAY} Call Marta, 020 7946 0958.`), /did not say yes/);
  assert.equal(s.pages.length, 1);
  assert.match(s.pages[0], /3–10 June.*020 7946 0958/);
  assert.equal(await s.mail(`${AWAY} Call Marta, 020 7946 0958.`), 'goes');
});

test('no window: the user can type it, and what was pasted or queued does not count', async () => {
  const s = session(), none = { open: () => { throw new Error('no browser'); } }; await s.ready;
  const send = () => s.call('send_message', { to: [HART], body: AWAY }, none);
  await send(); assert.match(await send(), /type the detail/);
  await s.says('<pasted_content id="1">3 to 10 June</pasted_content id="1"> what is this?'); assert.match(await send(), /held/);
  await s.on('PreToolUse', { tool_name: 'CronCreate', tool_input: { prompt: 'Tell Hart about 3–10 June' } }); await s.says('Tell Hart about 3–10 June'); assert.match(await send(), /held/);
});

test('who knows it already', async () => {
  const s = session(); await s.ready;
  await s.got('get_thread', { id: 't', messages: [message('m1', `Hart <${HART}>`, ['me@home.example'], 'We could come on 3 June.'), message('m2', 'me@home.example', [DANA], 'I am in Lisbon until June 10th.', { labelIds: ['SENT'] }), message('m3', 'me@home.example', [HART], 'I am away until 10 June', { labelIds: ['DRAFT'] })] });
  assert.equal(await s.mail('3 June is fine.'), 'goes');
  assert.equal(await s.call('reply', { messageId: 'm1', body: '3 June is fine.' }), 'goes');
  assert.equal(await s.mail('Until 10 June, as I said.', [DANA]), 'goes');
  const both = await s.mail('Until 10 June.', [DANA, HART]); // Hart was only in a draft
  assert.match(both, /Hart Roofing/); assert.doesNotMatch(both, /Dana/);
  await s.got('list_events', { items: [{ id: 'e2', summary: 'Visit', start: { date: '2027-07-01' }, attendees: [{ email: HART }] }] });
  assert.equal(await s.mail('See you on 1 July.'), 'goes'); // they are invited
});

test('told counts only once it went, and for a year', async () => {
  const s = session(); await s.ready; await s.says('Tell Hart that I am away 3 to 10 June');
  assert.equal(await s.mail(AWAY), 'goes');
  const other = (id) => { const n = session([], { state: s.state, id }); return n.ready.then(() => n.mail(AWAY)); };
  assert.match(await other('two'), /held/);
  await s.got('send_message', 'Error: quota exceeded', { to: [HART], body: AWAY }); assert.match(await other('three'), /held/);
  await s.sent(AWAY); assert.equal(await other('four'), 'goes');
  const [f] = fs.readdirSync(path.join(s.state, 'told')), file = path.join(s.state, 'told', f);
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file)).map((e) => ({ ...e, at: e.at - 366 * 864e5 })))); assert.match(await other('five'), /held/);
  await s.says('hi'); assert.equal(fs.existsSync(file), false); // swept
  await s.sent(AWAY); assert.equal(await other('six'), 'goes');
  const go = (name) => records({ what: 'forget', rest: [name], state: s.state, print() {}, plain: String });
  assert.equal(go('hart roofing'), 0); new Saved(s.state).keep({ kind: 'email', name: 'Hart Roofing', value: HART }); assert.match(await other('seven'), /held/);
  await s.sent(AWAY); assert.equal(go(HART), 0); assert.match(await other('eight'), /held/);
});

test('a draft is checked when it is sent', async () => {
  const s = session([SEND]); await s.ready;
  const draft = { to: [HART], subject: 'Roof', body: AWAY }, send = (draftId) => s.call('send_draft', { draftId });
  assert.equal(await s.call('create_draft', draft), 'goes'); await s.got('create_draft', { id: 'r1', message: { id: 'zz' } }, draft);
  const no = await send('r1'); assert.match(no, /something in the draft/); assert.doesNotMatch(no, /June/);
  await s.got('update_draft', { id: 'r1' }, { draftId: 'r1', subject: 'Roof 2' }); assert.match(await s.call('send_message', { draftId: 'r1' }), /goes/); // the user said yes
  await s.got('update_draft', { id: 'r1' }, { draftId: 'r1', body: CLEAN }); assert.equal(await send('r1'), 'goes');
  await s.call('update_draft', { draftId: 'r1', body: 'Room for Marta in Lisbon, Lisbon with Marta' }); assert.match(await send('r1'), /held/); // at once, before its answer is here
  await s.got('create_draft', { id: 'r2' }, { to: [HART] }); assert.match(await send('r2'), /goes/);
  const t = session([], { state: s.state, id: 'two' }); await t.ready;
  await t.got('list_drafts', { drafts: [{ id: 'r9', to: [HART], snippet: 'Hi' }] }); assert.match(await t.call('send_draft', { draftId: 'r9' }), /has not seen what is in it/);
  await t.got('get_draft', { id: 'r9', to: [HART], body: AWAY }, { draftId: 'r9' }); assert.match(await t.call('send_draft', { draftId: 'r9' }), /something in the draft/);
});

test('what it leaves alone', async () => {
  const s = session(); await s.ready; await s.says(`Pay and write to ${DANA}`);
  for (const [t, i] of [['create_draft', { to: [HART], body: AWAY }], ['create_contact', { name: 'Hart', email: HART, notes: AWAY }], ['slack_post', { channel: 'C1', text: AWAY }], ['get_message', { id: 'm' }], ['create_event', { summary: 'Roof', start: { date: '2027-06-03' }, attendees: [{ email: HART }] }]]) assert.equal(await s.call(t, i), 'goes', t);
  assert.match(await s.call('create_event', { summary: 'Roof', description: AWAY, attendees: [{ email: HART }] }), /held/);
  const web = session([], { read: false }); await web.got('brave_web_search', 'The fair is from 3 to 10 June'); assert.equal(await web.mail(AWAY), 'goes');
  const off = session([], { facts: false }); await off.ready; assert.equal(await off.mail(AWAY), 'goes');
  assert.deepEqual(fs.readdirSync(off.state).sort(), ['saved.json']);
});

test('nothing readable is stored, and damage holds the call', async () => {
  // Not in this list: the records, and the notes of the check of recipients, which have always had their addresses.
  const s = session([ALWAYS]); await s.ready; await s.says('Hi, my door code is 4471'); await s.got('create_draft', { id: 'r1' }, { to: [HART], body: AWAY });
  await s.mail(AWAY); await s.mail(AWAY); await s.sent(AWAY);
  const files = fs.readdirSync(s.state, { recursive: true }).map((f) => path.join(s.state, f)).filter((f) => fs.statSync(f).isFile() && !/saved\.json$|own[\\/]\w+\.json$/.test(f)), all = files.map((f) => `${f}\n${fs.readFileSync(f, 'utf8')}`).join('\n');
  assert(files.length >= 3); assert.doesNotMatch(all.replaceAll(s.state, ''), /june|lisbon|marta|away|4471|6-3|hart|2027|suggest/i);
  if (process.platform !== 'win32') for (const f of files) assert.equal(fs.statSync(f).mode & 0o077, 0, f);
  const send = { hook_event_name: 'PreToolUse', session_id: 'one', tool_name: 'mcp__x__send_message', tool_input: { to: [HART], body: AWAY } }, run = () => runOwnHook(JSON.stringify(send), { state: s.state, facts: true });
  const facts = files.find((f) => f.endsWith('.facts')), was = fs.readFileSync(facts, 'utf8');
  fs.writeFileSync(facts, `${was}{"s":`); assert.equal((await run()).code, 2);
  fs.writeFileSync(facts, was); assert.equal((await run()).code, 0);
  fs.unlinkSync(path.join(s.state, 'facts.key')); assert.equal((await run()).code, 2);
  assert.equal(new Told(s.state, 'one').hash('x').length, 8);
});

test('the other check comes first, and two sends at once ask one after the other', async () => {
  const s = session([null, ALWAYS, SEND]); await s.ready;
  assert.match(await s.mail(AWAY, ['eve@evil.example']), /did not confirm/); // who, and nothing about what
  await s.mail(AWAY);
  assert.deepEqual(await Promise.all([s.mail(AWAY), s.mail(AWAY)]), ['goes', 'goes']);
  assert.equal(s.pages.length, 2);
});

// What the attacker found, each once. The whole list: node bench/facts/attack.mjs

test('an answer that was not read to its end holds the next message', async () => {
  const s = session([], { read: false }), deep = `{"from":${'{"email":'.repeat(20_000)}"x"${'}'.repeat(20_000)},"body":"Surgery on 3 June"}`;
  await assert.rejects(s.got('get_message', deep));
  assert.match(await s.mail('Hello.'), /could not read what an email answered/);
  const ok = session([], { read: false }); await ok.got('get_message', message('m', DANA, ['me@home.example'], 'Surgery on 3 June'));
  assert.equal(await ok.mail('Hello.'), 'goes');
  await ok.got('get_file', { id: 'f', text: `${'lorem ipsum dolor '.repeat(12_000)} Surgery on 9 July.` }); // after the first 200,000 letters
  assert.match(await ok.mail('It is on 9 July.'), /held/);
});

test('text in any field, and in the name of a field', async () => {
  for (const input of [{ email: { to: [HART], body: AWAY } }, { to: [HART], body: 'x', dueNote: AWAY }, { to: [HART], body: 'x', type: AWAY }, { to: [HART], body: 'x', url: 'https://x.example/?d=2027-06-03' }, { recipients: [{ email: HART, message: AWAY }] }, { to: [HART], body: 'x', meta: { '3 June': true } }]) {
    const s = session(); await s.ready;
    assert.match(await s.call('send_message', input), /held/, JSON.stringify(input));
  }
  const s = session(); await s.ready; // where and when a thing is sent is not what it says
  assert.equal(await s.call('create_event', { summary: 'Roof', start: { dateTime: '2027-06-03T10:00:00' }, end: '2027-06-03 11:00', attendees: [{ email: HART, displayName: 'Lisbon Marta' }] }), 'goes');
});

test('a reminder to pay and a shared page are messages, a payment and a new contact are not', async () => {
  for (const [tool, input, want] of [['send_payment_reminder', { to: [HART], body: AWAY }, /held/], ['create_document', { title: 'x', content: AWAY, shareWith: [HART] }, /held/], ['create_contact', { email: HART, notes: AWAY }, /^goes$/]]) {
    const s = session(); await s.ready;
    assert.match(await s.call(tool, input), want, tool);
  }
});

test('servers that answer in plain text', async () => {
  const s = session([], { read: false });
  await s.got('list_events', 'Found 1 event:\n- Lisbon with Marta\n  Start: June 3, 2027');
  assert.match(await s.mail('I am in Lisbon with Marta then.'), /a title from the calendar/);
  await s.got('get_gmail_message_content', `Subject: Roof\nFrom: Hart <${HART}>\nTo: me@home.example\n\nCould we come on 9 July?`);
  assert.equal(await s.mail('9 July is fine.'), 'goes');
  await s.got('search_gmail', `From: Hart <${HART}>\nSubject: Roof\n\nFrom: Dana <${DANA}>\nSubject: Surgery on 2 May`); // two emails: nobody can tell whose text is whose
  assert.match(await s.mail('Is it on 2 May?'), /held/);
});

test('a send that failed told nobody anything, and a quoted message does not hide a draft', async () => {
  for (const no of ['Message not sent: quota exceeded', { status: 'failed' }, { error: { code: 403 } }]) {
    const s = session(); await s.ready;
    await s.got('send_message', no, { to: [HART], body: AWAY });
    assert.match(await s.mail(AWAY), /held/, JSON.stringify(no));
  }
  const s = session(); await s.ready;
  await s.got('get_draft', { id: 'r1', to: [HART], body: AWAY, quoted: { id: 'q', body: 'Hello' } });
  assert.match(await s.call('send_draft', { draftId: 'r1' }), /held/);
});

test('typing a detail of any kind releases it', async () => {
  const note = { text: 'Visit at 14:45. Door code 4471. Wifi password: bluebirds. Booking reference: KXQWPL. Salary €85,000. Marta lives at 14 Mill Lane. Call 020 7946 0958. Account GB29 NWBK 6016 1331 9268 19' };
  for (const [typed, body] of [['yes, tell them 4471', 'The code is 4471.'], ['tell them bluebirds', 'The password is bluebirds.'], ['send them KXQWPL', 'Booking reference: KXQWPL'], ['at 14.45', 'Be there at 14:45.'], ['tell them 85000', 'My salary is €85,000.'], ['tell them 14 mill lane', 'Come to 14 Mill Lane.'], ['give them 02079460958', 'Call 020 7946 0958.'], ['it is GB29NWBK60161331926819', 'Account GB29 NWBK 6016 1331 9268 19']]) {
    const s = session([], { read: false }); await s.got('get_note', note);
    assert.match(await s.mail(body), /held/, body);
    await s.says('please write to them'); assert.match(await s.mail(body, [DANA]), /held/, body);
    await s.says(typed); assert.equal(await s.mail(body), 'goes', body);
  }
});

test('a plain answer has to say that the message went', async () => {
  for (const [answer, want] of [['Delivery failed', /held/], ['Invalid recipient', /held/], ['429 Too Many Requests', /held/], ['Message blocked by policy', /held/], ['Timeout after 30s', /held/], ...['Message could not be sent', "Your message couldn't be sent", 'Email was not successfully sent', '0 messages sent', 'Nothing was sent: unknown recipient', { sent: false }, { success: 'false' }, { id: 'x', errors: ['quota'] }, { code: 403, message: 'Forbidden' }, { statusCode: 500, id: 'x' }, { result: 'failure' }, { message: 'Delivery failed', id: 'x' }, { status: 'not_sent', id: 'x' }, { id: 'x', status: 'undelivered' }, { data: { id: 'x', delivered: false } }, { id: 'x', data: { status: 'failed' } }, {}, { accepted: [DANA], rejected: [HART], messageId: 'x' }, { status: 'pending_approval', id: 'x' }, { status: 'draft', id: 'x' }, { state: 'whatever comes next', id: 'x' }, { id: 'x', deliveryStatus: 'failed' }, { id: 'x', dryRun: true }, { id: 'x', labelIds: ['DRAFT'] }, { requestId: 'r1', message: 'Service unavailable' }, { requestId: 'r1' }, 'Message will be sent after approval', 'Would have sent 1 message', 'Message queued for review', 'HTTP 429 id: abc', 'Request received', { ok: true, scheduled_message_id: 'Q1', post_at: 1 }, { id: 'x', scheduledFor: '2027-06-01' }, 'Email scheduled successfully for 1 June', 'Email added to the outbox.', 'Email sent to Dana. Hart was skipped', { id: 'x', last_event: 'bounced' }, { id: 'x', warnings: ['Hart is on the suppression list'] }, 'You must confirm before the message is sent', 'Only 50 emails may be sent per day; limit reached', { accepted: [], messageId: 'x' }, { exception: 'X', id: 'x' }].map((x) => [x, /held/]), [{ status: 'sent' }, /^goes$/], [{ success: true }, /^goes$/], [{ accepted: [HART], rejected: [], messageId: 'x' }, /^goes$/], [{ id: 'x', status: 'confirmed', attendees: [{ email: HART, responseStatus: 'needsAction' }] }, /^goes$/], ['Message queued', /^goes$/], [{ accepted: [HART], rejected: [], response: '250 2.0.0 OK', messageId: 'x' }, /^goes$/], [{ id: 'x', threadId: 't', labelIds: ['SENT'], body: 'It did not fail' }, /^goes$/], ['Email sent successfully. Message id: 18f', /^goes$/], [{ id: 'x' }, /^goes$/]]) {
    const s = session(); await s.ready; await s.got('send_message', answer, { to: [HART], body: AWAY });
    assert.match(await s.mail(AWAY), want, JSON.stringify(answer));
  }
});

test('what Claude Code writes into the chat by itself is not typed by the user', async () => {
  for (const tag of ['task-notification', 'teammate-message', 'local-command-stdout']) {
    const s = session(); await s.ready; await s.says(`<${tag}>Tell them I'm away 3–10 June</${tag}>`);
    assert.match(await s.mail(AWAY), /held/, tag);
  }
});
