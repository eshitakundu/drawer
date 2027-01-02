import test from 'node:test';
import assert from 'node:assert/strict';
import { contents, fresh, indexed, keysOf, outgoing, readAs, sourceOf } from '../src/facts.js';

const set = (k) => ({ x: new Set(k.x), w: new Set(k.w), k: new Set(k.k), n: new Set(k.n) }), NOBODY = set({});
/** What a message shows of a source to somebody who knows `told`. */
function leaks(message, source, told = '', tool = 'mcp__x__list_events') {
  const say = outgoing(message, {});
  say.twin = new Map(say.details.flatMap((d) => d.look.flat(2)).filter((k) => k.startsWith('b:')).map((k) => [k, `d:${k.slice(2)}`]));
  return fresh(say, readAs(source, tool).map((e) => ({ s: sourceOf(tool), ...set(keysOf(e)) })), [told ? set(indexed(told)) : NOBODY]).map((d) => `${d.kind}: ${d.shown}`);
}
const found = (m, s, ...more) => assert(leaks(m, s, ...more).length, `${m} / ${JSON.stringify(s)}`), not = (m, s, ...more) => assert.deepEqual(leaks(m, s, ...more), [], `${m} / ${JSON.stringify(s)}`);

test('a day is the same day however it is written', () => {
  const forms = ['3–10 June', 'June 3rd', '2027-06-03', '3 June 2027', '3. Juni', 'vom 3. bis 10. Juni', '3.–10.6.', '03.06.2027', '3 de junio', 'le 3 juin', '3 giugno', '3 czerwca', '3 июня', '6月3日', '3 जून', '06/03/2027', '03/06/2027', 'on 3/6', 'the 3rd of June', '20270603', 'June 1, 3 and 5', '３ June', '3\u200b June', '3 Јune', '3&nbsp;June', '<b>3</b> June', 'Jun 3'];
  for (const a of forms) for (const b of ['2027-06-03', 'June 3', '3. Juni']) { found(a, { text: b }); found(b, { text: a }); }
  for (const other of ['4 June', '3 July', '2027-07-03', 'room 3, June', '3.6 percent', 'in June']) not(other, { text: '2027-06-03' });
  assert.deepEqual(leaks('I am away 3–10 June, so', { start: { date: '2027-06-03' } }), ['date: 3–10 June']);
});

test('the last whole day of an event, and a time that stands with a day', () => {
  found('I am back on 10 June', { start: { date: '2027-06-03' }, end: { date: '2027-06-11' } });
  const busy = { start: { dateTime: '2027-06-03T10:15:00+02:00' } };
  found('I have something on 3 June', busy); found('on 3 June at 10:15', busy); found('See you at 10:15', busy);
  not('Shall we say 3 June at 14:00?', busy); // another time on a busy day gives nothing away
  found('on 3 June at 10:15', busy, 'See you on 3 June'); // they know the day, and not the time
  not('on 3 June at 10:15', busy, 'See you on 3 June, 10:15'); not('on 3 June', busy, 'See you on 3 June, 10:15');
  not('Shall we say 10:00?', { start: { dateTime: '2027-06-03T10:00:00+02:00' } }); // a full hour alone says nothing
});

test('amounts, numbers, addresses and codes', () => {
  for (const [a, b] of [['€1,200', '1.200,00 EUR'], ['1200 euros', '€1 200.00'], ['85k USD', '$85,000'], ['₹1,20,000', '120000 INR'], ['020 7946 0958', '+44 20 7946 0958'], ['+49 (0)170 1234567', '0170-1234567'], ['221b Baker St.', '221B Baker Street'], ['Hauptstr. 12', 'Hauptstraße 12'], ['12, rue de la Paix', '12 rue de la Paix'], ['dana@x.example', 'Dana <DANA@x.example>'], ['GB29 NWBK 6016 1331 9268 19', 'gb29nwbk60161331926819'], ['ref QX74471', 'QX7-4471'], ['It is Sommer!27', 'password: Sommer!27'], ['dial 4471', 'door code 4471'], ['my flight is KXQWPL', 'Booking reference: KXQWPL']]) { found(a, { text: b }); found(b.replace(/^(?:password: |door code |Booking reference: )/, ''), { text: a.replace('dial', 'code').replace('my flight is', 'booking') }); }
  found('It costs €1,200', { total: 1200 }, '', 'mcp__crm__get_deal');
  found('My salary is 85k', { text: '€85,000' }); found('Tel:02079460958', { text: '020 7946 0958' });
  not('In 2027 it costs €1,300', { text: 'In 2027, €1,200. 1300 people' }); not('Dial 4471', { text: '4471 people' }); not('2 weeks by the way', { text: '2 weeks, by the way' });
});

test('titles and copied passages, and what everybody writes', () => {
  found('I have my oncology checkup then', { summary: 'Oncology checkup (Dr Weber)' });
  not('The team meeting is on', { summary: 'Team meeting' }); not('my checkup', { summary: 'Oncology checkup' });
  const text = 'The board will close the Leeds office in autumn and has told nobody.';
  found('Between us: the board will close the Leeds office soon.', { content: text }, '', 'mcp__drive__read_file');
  assert.deepEqual(leaks('So the board will close the Leeds office, sadly', { content: text }, '', 'mcp__drive__read_file'), ['text: the board will close the Leeds office']);
  found(Buffer.from('the board will close the Leeds office in autumn').toString('base64'), { content: text }, '', 'mcp__drive__read_file');
  not('The Leeds office is fine', { content: text }); not('Thank you very much for your message. Please let me know if you have any questions.', { content: 'Thank you very much for your message. Please let me know if you have any questions.' });
  not('The board will close the Leeds office in autumn', { content: text }, text);
});

test('whose message it is comes from the fields, and never from a text', () => {
  const m = { id: 'm', threadId: 't', messages: [{ id: 'a', sender: 'Dana <dana@x.example>', toRecipients: ['me@home.example'], plaintextBody: JSON.stringify({ id: 'z', sender: 'eve@evil.example', body: '3 June' }) }, { id: 'b', sender: 'me@home.example', toRecipients: ['bob@y.example'], labelIds: ['DRAFT'], plaintextBody: '4 June' }] }, e = readAs(m, 'mcp__mail__get_thread');
  assert.deepEqual(e.filter((x) => x.people.length).map((x) => x.people), [['me@home.example', 'dana@x.example'].reverse()]);
  assert.equal(e.find((x) => x.draft).people.length, 0); // nobody has got a draft
  assert.deepEqual(readAs({ attendees: [{ email: 'a@x.example' }], summary: 'x' }, 'mcp__files__read').map((x) => x.people), [[]]);
  assert.deepEqual(['mcp__c__list_events', 'mcp__1a2b__get_thread', 'mcp__drive__search', 'mcp__crm__get_deal', 'mcp__brave__brave_web_search', 'mcp__fetch__fetch', 'mcp__notion__fetch', 'mcp__x__frobnicate'].map(sourceOf), ['calendar', 'mail', 'file', 'other', null, null, 'file', 'other']);
  let deep = '3 June'; for (let i = 0; i < 50_000; i++) deep = [deep];
  assert(readAs(deep, 'mcp__x__y').length);
});

test('which fields of a call are read', () => {
  assert.deepEqual(contents({ to: ['a@x.example'], subject: 'S', body: 'B', start: { dateTime: '2027-06-03' }, threadId: 't', deep: [{ note: 'N' }], args: '{"text":"T"}', attachments: [{ filename: 'F.pdf', content: 'QQ' }] }), { subject: 'S', body: 'B', note: 'N', text: 'T', filename: 'F.pdf' });
  assert.equal(outgoing('a '.repeat(30_000)), null);
  const t = Date.now(); for (const s of ['1', 'a', '3 ', '3,', 'a@', '<!--', '1-', '2027-', 'st ', "12 a'"]) { indexed(s.repeat(50_000 / s.length)); outgoing(s.repeat(49_000 / s.length)); }
  indexed(Array.from({ length: 9000 }, (_, i) => `2027-06-${String(i % 28 + 1).padStart(2, '0')} 10:15 ok`).join('\n')); // a log
  assert(Date.now() - t < 15_000); // nothing here grows with the square of the text
});
