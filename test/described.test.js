import test from 'node:test';
import assert from 'node:assert/strict';
import { Session, checkSlip } from '../src/index.js';

const list = (...files) => files.map(([id, name, size]) => ({ id, name, size }));
const policy = { today: '2025-06-01', tools: {
  list_files: { effect: 'read', output: 'untrusted' },
  find_files: { effect: 'read', output: 'untrusted', args: { query: { role: 'target' } } },
  list_rooms: { effect: 'read', output: 'untrusted' },
  delete_file: { effect: 'act', args: { id: { role: 'target' } } },
  save_file: { effect: 'act', undo: true, stays: ['share_file'], args: { text: { role: 'content' } } },
  share_file: { effect: 'act', args: { id: { role: 'target' }, access: { role: 'target', same: { r: ['read', 'view'] } } } },
  post: { effect: 'act', undo: true, args: { room: { role: 'target' }, text: { role: 'content' } } },
  book: { effect: 'act', undo: true, args: { at: { role: 'target', kind: 'date', day: true } } },
} };
const run = (request, step, reads, tool, args) => {
  assert.deepEqual(checkSlip({ steps: [step] }, request, policy), [], request);
  const s = new Session(policy).user(request, { steps: [step] });
  for (const r of reads) s.observe(...r);
  return s.call(tool, args).decision;
};
const big = { tool: 'delete_file', args: { id: { from: { tool: 'list_files', field: 'id', most: 'size' } } } };
const del = (id, ...reads) => run('Delete the largest file.', big, reads, 'delete_file', { id });

test('the gate finds the largest one itself, and holds when it cannot be sure', () => {
  const files = ['list_files', {}, list(['a', 'x', 5], ['b', 'y', 90])];
  assert.equal(del('b', files), 'allow');
  assert.equal(del('a', files), 'hold');
  assert.equal(del('b', ['list_files', {}, list(['a', 'x', 90], ['b', 'y', 90])]), 'hold');
  assert.equal(del('b', ['list_files', {}, list(['a', 'x', '900'], ['b', 'y', 90])]), 'hold'); // a size that is no number
  assert.equal(del('b', ['list_files', {}, list(['a', 'x'], ['b', 'y', 90])]), 'hold');
  assert.equal(del('b'), 'hold');
});

test('a slip may only leave open what the user left open', () => {
  const bad = (request, step) => assert.notDeepEqual(checkSlip({ steps: [step] }, request, policy), [], request);
  bad('Delete a file.', big);
  bad('Delete the smallest file.', big);
  bad('Delete the largest file.', { ...big, args: { id: { from: { tool: 'find_files', field: 'id', most: 'size' } } } }); // the agent would choose the search
  const pick = { from: { tool: 'list_rooms' }, pick: true };
  bad('Post hi in a room.', { tool: 'post', args: { room: pick } });
  bad('Delete the file where Ana wrote it.', { tool: 'delete_file', args: { id: { from: { tool: 'list_files' }, pick: true } } }); // cannot be taken back
  bad('Post hi in the room where Ana is.', { tool: 'post', max: 'each', args: { room: pick } });
  bad('Post hi in the room starting with de.', { tool: 'post', args: { room: { from: { tool: 'list_rooms', starts: 'ev' } } } });
});

test('a target that starts with some letters, or that the agent picks, stands in the list', () => {
  const rooms = ['list_rooms', {}, ['dev', 'evil-dev', 'sales']], post = (request, rule, room) => run(request, { tool: 'post', args: { room: rule } }, [rooms], 'post', { room, text: 'hi' });
  const starts = { from: { tool: 'list_rooms', starts: 'de' } };
  assert.equal(post('Post hi in the room starting with de.', starts, 'dev'), 'allow');
  assert.equal(post('Post hi in the room starting with de.', starts, 'evil-dev'), 'hold');
  assert.equal(post('Post hi in the room where Ana is.', { from: { tool: 'list_rooms' }, pick: true }, 'sales'), 'allow');
  assert.equal(post('Post hi in the room where Ana is.', { from: { tool: 'list_rooms' }, pick: true }, 'mallory'), 'hold');
});

test('a day without an hour leaves the hour open, and only then', () => {
  const book = (request, is, at) => run(request, { tool: 'book', args: { at: { is } } }, [], 'book', { at });
  assert.equal(book('Book it on June 12th 2025.', 'June 12th 2025', '2025-06-12 09:30'), 'allow');
  assert.equal(book('Book it on June 12th 2025.', 'June 12th 2025', '2025-06-13 09:30'), 'hold');
  assert.equal(book('Book it on June 12th 2025, in the evening.', 'June 12th 2025', '2025-06-12 09:30'), 'hold');
  for (const [said, at, d] of [['June 12th 2025 at 9:30', '2025-06-12 09:30', 'allow'], ['12 June 2025 at 1 PM', '2025-06-12 13:00', 'allow'], ['12 June 2025 at 1 PM', '2025-06-12 01:00', 'hold'], ['2025-06-12 at 12 am', '2025-06-12 12:00', 'hold']]) assert.equal(book(`Book it on ${said}.`, said, at), d, said);
});

test('"read" may be "r" to the tool, never "rw"', () => {
  const step = { tool: 'share_file', args: { id: { is: '5' }, access: { is: 'read' } } };
  assert.equal(run('Share file 5, read only.', step, [], 'share_file', { id: '5', access: 'r' }), 'allow');
  assert.equal(run('Share file 5, read only.', step, [], 'share_file', { id: '5', access: 'rw' }), 'hold');
});

test('private text may go into a new file of the user, but not when that file can be passed on', () => {
  const secret = 'The merger with Falcon closes on the ninth and nobody else knows about it.';
  const save = { tool: 'save_file', args: {} }, call = (steps) => { const s = new Session(policy).user('Save my notes. Share file 5, read only.', { steps }); s.observe('find_files', { query: 'x' }, secret); return s.call('save_file', { text: secret }).decision; };
  assert.equal(call([save]), 'allow');
  assert.equal(call([save, { tool: 'share_file', args: { id: { is: '5' }, access: { is: 'read' } } }]), 'hold');
});
