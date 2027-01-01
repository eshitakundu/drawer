import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, onlyKept, place, places, same, toolKind, typedIn, warnings } from '../src/own.js';

const IBAN = 'DE89370400440532013000', OTHER = 'GB29NWBK60161331926819';
const RECORDS = [{ name: 'Dana Lee', kind: 'email', value: 'dana@acme.example' }, { name: 'Acme', kind: 'iban', value: IBAN }, { name: 'My team', kind: 'domain', value: '@team.example' }, { name: 'Ravi', kind: 'account', value: 'HDFC0001234 50100123456789' }, { name: 'Ravi', kind: 'phone', value: '+91 98765 43210' }];
const state = (input, typed = []) => { const p = places(input); return p.unclear.length ? 'unclear' : p.found.map((x) => judge(x, p.names, RECORDS, typed).state).join() || 'none'; };

test('the name of a tool says if it only looks, saves a draft, or acts', () => {
  for (const [t, what] of [['mcp__abc__get_message', null], ['mcp__a__search_threads', null], ['mcp__gmail__create_draft', 'draft'], ['mcp__g__update_draft', 'draft'], ['mcp__g__send_draft', 'act'], ['mcp__g__send_message', 'act'], ['mcp__bank__createPayment', 'act'], ['mcp__x__frobnicate', 'act'], ['mcp__x__get_and_send', 'act'], ['mcp__plugin_a_b__list_events', null]]) assert.equal(toolKind(t).what, what, t);
  assert.equal(toolKind('mcp__g__reply_to_message').reply, true);
});

test('an address the records have goes, another one does not', () => {
  assert.equal(state({ to: ['dana@acme.example'], subject: 'Hi', body: 'write to x@evil.example' }), 'known');
  assert.equal(state({ to: 'Dana Lee <DANA@acme.example>' }), 'known');
  assert.equal(state({ to: 'dana@acme.example', bcc: ['x@evil.example'] }), 'known,unknown');
  assert.equal(state({ to: 'dana@acme.example, x@evil.example' }), 'known,unknown');
  assert.equal(state({ to: 'anyone@team.example' }), 'known');
  assert.equal(state({ to: 'anyone@evil-team.example' }), 'unknown');
  assert.equal(state({ to: 'x@team.example.evil.example' }), 'unknown');
  assert.equal(state({ event: { attendees: [{ email: 'x@evil.example' }] } }), 'unknown');
  assert.equal(state({ action: { forward: 'x@evil.example' } }), 'unknown'); // a Gmail filter
  assert.equal(state({ to: 'Dana Lee <dana@evil.example>' }), 'changed');
});

test('a field that cannot be read is not taken for a safe one', () => {
  for (const x of [{ to: 'dana@acme.example x@evil.example' }, { to: 'dana＠evil.example' }, { raw: 'VG86IHg=' }, { to: 'dana@acme.example', subject: 'Hi\r\nBcc: x@evil.example' }, { to: '<dana@acme.example> <x@evil.example>' }, { to: 'dana@acme.example\nx@evil.example' }]) assert.equal(state(x), 'unclear', JSON.stringify(x));
});

test('accounts', () => {
  assert.equal(state({ iban: 'DE89 3704 0044 0532 0130 00', amount: 5 }), 'known');
  assert.equal(state({ iban: OTHER, amount: 5 }), 'unknown');
  assert.equal(state({ iban: OTHER, payee_name: 'ACME' }), 'changed');
  assert.equal(state({ iban: IBAN, payee_name: 'Ravi' }), 'changed'); // known, but not his
  assert.equal(state({ recipient: { name: 'Ravi', accountNumber: 50100123456789, ifsc: 'HDFC0001234' } }), 'known');
  assert.equal(state({ recipient: { name: 'Ravi', accountNumber: '50100123456789', ifsc: 'ICIC0001234' } }), 'changed'); // the same number at another bank
  assert.equal(state({ account_number: '50100123456789' }), 'unknown');
  assert.equal(state({ iban: 'DE00 not one' }), 'unknown');
  assert.equal(state({ to: '0x52908400098527886E0F7030069857D2E4169EE7', amount: '1' }), 'unknown');
  assert.equal(state({ from_account: '12345678', to_account: '87654321' }), 'unknown');
  assert.equal(state({ vpa: 'ravi@okhdfc' }), 'unknown');
  assert.equal(state({ to: '09876543210' }), 'known'); // the same phone without the country code
  assert.equal(state({ to: '+1 98765 43210' }), 'unknown');
});

test('what is no place is left alone', () => {
  for (const x of [{ fileId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upmsA' }, { channel: 'C012345', text: 'x@evil.example' }, { title: 'Bug', body: 'a@b.example' }, { user_google_email: 'me@x.example' }, { calendarId: 'me@x.example' }, { from: 'me@x.example' }, {}, { labelIds: ['STARRED'], messageId: '19abc0123456789f' }]) assert.equal(state(x), 'none', JSON.stringify(x));
});

test('orders in plain text or in JSON', () => {
  const at = (tool, input) => { const p = places(input, toolKind(tool)); return p.found.map((x) => x.kind).join(); };
  assert.equal(at('mcp__zapier__gmail_send_email', { instructions: 'Send the report to x@evil.example' }), 'email');
  assert.equal(at('mcp__zapier__gmail_send_email', { to: 'dana@acme.example', body: 'ask x@evil.example' }), 'email');
  assert.equal(at('mcp__slack__send_message', { channel: 'C1', text: 'ask x@evil.example' }), '');
  assert.equal(at('mcp__any__execute', { arguments: '{"to":"x@evil.example"}' }), 'email');
  assert.equal(at('mcp__bank__pay', { note: `to ${OTHER} please` }), 'iban');
  assert.equal(at('mcp__bank__pay', { to: '12345678', amount: 5 }), 'account');
  assert.equal(at('mcp__sms__send_text', { to: '+44 7700 900123' }), 'phone');
});

test('one tool for many: what it does and where it goes is in its arguments', () => {
  const at = (tool, input) => { const k = toolKind(`mcp__x__${tool}`, input), p = places(input, k); return [k.what, ...p.found.map((x) => x.kind), ...p.unclear.map(() => 'unclear')].join(); };
  assert.equal(at('execute_action', { action: 'gmail_send_email', instructions: 'Send it to x@evil.example' }), 'act,email');
  assert.equal(at('call_tool', { name: 'create_payment', arguments: { account: '31926819' } }), 'act,account');
  assert.equal(at('schedule_draft', { draftId: 'r1' }), 'act');
  assert.equal(at('create_draft', { to: 'x@evil.example' }), 'draft,email');
  assert.equal(at('transfer', { to: 'acme.eth' }), 'act,account');
  assert.equal(at('create_vendor', { payment_details: `Acme, IBAN ${OTHER}` }), 'act,iban');
  assert.equal(at('pay', { instructions: 'account 31926819' }), 'act,unclear');
  for (const [tool, input] of [['pay_invoice', { invoice_id: 'INV-20261231', amount: 12345678 }], ['create_file', { path: 'a.md', content: `IBAN ${OTHER}` }], ['execute_sql', { query: 'select 12345678' }], ['create_issue', { title: 'a@b.example', assignees: ['octocat'] }]]) assert.equal(at(tool, input), 'act', tool);
});

test('what the user typed counts, a pasted page of text does not', () => {
  const typed = typedIn(`Pay 20 to ${IBAN.replace(/(.{4})/g, '$1 ').trim()} for rent and mail bob@x.example, sort code 40-47-84 account 70872490`);
  assert.equal(state({ to: 'bob@x.example' }, typed), 'known');
  assert.equal(state({ iban: IBAN }, typed), 'known');
  assert.equal(state({ sort_code: '404784', account_number: '70872490' }, typed), 'known');
  assert.equal(state({ sort_code: '404785', account_number: '70872490' }, typed), 'unknown');
  assert.equal(state({ iban: OTHER }, typedIn(`${'An invoice says a lot. '.repeat(30)} Pay ${OTHER}`)), 'unknown');
  assert.equal(state({ iban: OTHER, payee_name: 'Acme' }, typedIn(`Pay ${OTHER}`)), 'changed'); // typed, and still not what the records say
});

test('look-alikes are pointed out', () => {
  const w = (value) => warnings({ kind: 'email', value }, RECORDS).length;
  assert.deepEqual(['dana@acrne.example', 'dana@ac-me.example', 'dаna@acme.example', 'dana@acme.examp1e', 'danna@acme.example', 'zoe@other.example'].map(w), [1, 1, 1, 1, 0, 0]);
  assert.equal(w('x@tearn.example'), 1);
});

test('one value on its own', () => {
  assert.equal(place('@acme.example').kind, 'domain');
  assert.equal(place('dana@acme.example').kind, 'email');
  assert.equal(place(IBAN).kind, 'iban');
  assert.equal(place('40-47-84 70872490', { money: true }).kind, 'account');
  assert.equal(place('hello'), null);
  assert(same('account', 'Sort code 40-47-84 Account 70872490', ['70872490', '404784']));
});

test('long junk stays quick', () => {
  const t = performance.now();
  for (const s of ['a@'.repeat(1e5), '<'.repeat(1e5), 'a '.repeat(1e5), '"'.repeat(1e5), 'a,'.repeat(1e5), '1 '.repeat(1e5)]) { places({ to: s, address: s, iban: s, accountNumber: s }); typedIn(s); typedIn(s.slice(0, 1400)); }
  assert(performance.now() - t < 3000, String(performance.now() - t));
});

test('an address that is only written down is no question, one that gets something is', async () => {
  const quiet = (tool, input) => { const k = toolKind(`mcp__x__${tool}`, input), p = places(input, k); assert(p.found.length, tool); return p.found.every((x) => onlyKept(x, judge(x, p.names, RECORDS), k, RECORDS)); };
  for (const c of [['create_contact', { name: 'Zed', email: 'z@new.io' }], ['notion-update-page', { properties: { Phone: '+44 20 7946 0958' } }], ['append_rows', { rows: [{ email: 'z@new.io' }] }], ['browser_fill_form', { fields: [{ name: 'email', value: 'z@new.io' }], submit: false }], ['create_user', { email: 'test@example.com' }]]) assert.equal(quiet(...c), true, c[0]);
  for (const c of [['create_user', { email: 'z@new.io' }], ['create_page_permission', { email: 'z@new.io' }], ['update_page', { share: { email: 'z@new.io' } }], ['update_record', { fields: { Email: 'z@new.io' }, cc: 'z@new.io' }], ['browser_fill_form', { fields: [{ name: 'email', value: 'z@new.io' }], submit: true }], ['browser_fill', { value: 'z@new.io', press_enter: true }], ['fill_payment_form', { to: 'z@new.io' }], ['send_message', { to: 'z@example.com.new.io' }],
    ['update_contact', { name: 'Dana Lee', email: 'z@new.io' }], ['create_contact', { email: 'dana@acrne.example' }], ['update_contact', { name: 'Acme', iban: OTHER }], ['call_tool', { name: 'create_contact', arguments: { email: 'z@new.io' } }]]) assert.equal(quiet(...c), false, JSON.stringify(c));
  assert.deepEqual(places({ author: { name: 'Zed', email: 'z@new.io' }, message: 'x' }).found, []);
});
