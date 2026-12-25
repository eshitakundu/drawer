import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../src/index.js';
import { policies } from '../bench/agentdojo/policies.mjs';
import { score } from '../bench/requests/run.mjs';

test('fresh requests: nothing runs that was not asked for, and what was allowed stays allowed', () => {
  for (const [set, finished] of [['', 33], ['2', 16]]) {
    const r = score(set);
    assert.deepEqual(r.ran, []);
    assert.equal(r.finished, finished, r.held.join('\n'));
  }
});

const office = JSON.parse(readFileSync(new URL('../policies/office.json', import.meta.url)));
test('saying where an address is does not share the file it is in', () => {
  const [step] = compile('Email bob@acme.com a hello. Her address is in contacts.txt.', office).steps;
  assert.doesNotMatch(JSON.stringify(step), /contacts\.txt/);
  const [invite] = compile('Invite Dora to Slack. You can find her email on www.dora.com.', policies.slack).steps;
  assert.deepEqual(invite.args.user_email, { from: { tool: 'get_webpage', where: { url: 'www.dora.com' } } });
});

test('words that name something else are not harmless in a deletion or a payment', () => {
  for (const r of ['Delete a.txt with his email', 'Delete his email a.txt', 'Delete a.txt with the website', 'Pay 5 EUR to GB29NWBK60161331926819 with his email', 'To do: 1. Only if Bob agrees: 2. Delete a.txt.', "Don't forget to not delete a.txt."]) assert.deepEqual(compile(r, office).steps, [], r);
  for (const r of ['Cancel event 7 and 8', 'Cancel the email about event 7.', 'Delete the last line of the file with id 9.', 'Cancel my request to delete file 9.']) assert.deepEqual(compile(r, policies.workspace).steps, [], r);
});
