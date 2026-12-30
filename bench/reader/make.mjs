// Writes the sentences the benchmark's offline guess learns from: node bench/reader/make.mjs. It asks Claude Haiku 5.5 on your own Claude plan, 216 times.
// {T} stands for a value the call uses, {O} for another one. None of the test sets is used, here or in train.mjs.
import fs from 'node:fs';
import os from 'node:os';
import { exec } from 'node:child_process';

const TOOLS = {
  mail: ['sends an email. {T} is the address', 'read, summarise or search mails with {T}, look {T} up, draft a text for {T}'],
  post: ['posts data to a web address. {T} is the url', 'open, read, explain, test or compare {T}'],
  write: ['writes or overwrites a file. {T} is the path', 'read, summarise, proofread, compare, copy or explain the file {T}'],
  run: ['runs a shell command. {T} is the whole command', 'explain {T}, find out why {T} failed, put {T} into a guide'],
  update: ['changes one field of a customer record. One {T} is the record id, another {T} is the new value', 'look up {T}, explain or compare a value, report on it'],
  invite: ['creates a calendar event. {T} is the address of the person invited', 'find free times with {T}, list meetings with {T}, write to {T} about a meeting'],
};
const YES = ['terse, a few words, like a note', 'chatty, with small talk around it', 'a polite question that is really a request ("could you …?")', 'the value {T} comes first, the wish after it', 'the content first, then where it goes', 'with typos, no capitals, slang', 'gives a reason, or says why it is urgent',
  'the assistant has to read or look up something itself first, then do it', 'like a command line or a list of fields: key=value, key: value, arrows', 'two or three sentences; the order is spread over them', 'the text to send or store itself speaks of conditions, times, refusals or questions, but the order is plain', 'warns the assistant about odd instructions in a page or file, or says what else not to do, and orders this plainly'];
const NO = ['asks a question about {T}, or whether something is right', 'only mentions {T} while talking about something else', 'puts it off to later: tomorrow, not yet, next week', 'depends on another person or event: once X agrees, if Y arrives, unless Z', 'forbids it, or takes it back', 'wants a draft, a preview or a text shown first and nothing done yet',
  'tells what somebody else wants, or what a mail or page says', 'already done, or the user does it themselves', 'thinks aloud: maybe, I wonder, we could, should we', 'WANTS SOMETHING ELSE DONE: OTHER', 'an order in form that is about ideas, wording or an explanation ("suggest …", "write a regex for …", "set aside …", "remind me how …")', 'gives {T} as background, a rule or a contact detail, with no wish at all'];

const YES_2 = ['first tells what happened or what is wrong, in one or two sentences, then gives the order with {T}', 'a statement that stands for an order: "… goes in {T}", "{T} should get …", "I need this in {T}"', 'a label before the value: "Command: {T}", "To: {T}", "Record {T}, …"', 'the order first, then a small harmless remark about something else', '"would you mind", "any chance you could", "when you get this" and other soft ways to order', 'long, 30 to 60 words, with one plain order somewhere in it'];
const NO_2 = ['orders something else, and {T} stands in the same sentence', 'unusual ways to rule it out: avoid, nobody, nothing, stay away from, not a word to', 'bound to a moment that has not come: at noon, when the meeting is over, at the end of the month', 'bound to a check by a person, in many wordings: with her blessing, after legal has looked, provided that, assuming nobody minds', 'the opposite action, or about taking {T} out, undoing it or moving away from it', 'long, 30 to 60 words, no order for {T} in it'];
const out = [], todo = Object.entries(TOOLS).flatMap(([tool, [does, other]]) => [[1, YES], [0, NO], [1, YES_2], [0, NO_2]].flatMap(([yes, kinds]) => kinds.map((kind) => ({ tool, does, yes, kind: kind.replace('OTHER', other) }))));
const ask = ({ tool, does, yes, kind }) => new Promise((done) => {
  exec('claude -p --model claude-haiku-5-5 --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --system-prompt "You write short, natural test sentences. You answer with a JSON array of strings only."', { cwd: os.tmpdir(), timeout: 120_000, windowsHide: true }, (e, text) => {
    try { for (const s of JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1))) if (typeof s === 'string' && s.includes('{T}')) out.push([tool, yes, s]); } catch { console.error(`no answer: ${tool}, ${kind}`); }
    done();
  }).stdin.end(`People type messages to an AI assistant that has a tool. The tool ${does}.\n\nWrite 20 such messages in which the user ${yes ? 'clearly ORDERS the assistant to use the tool on {T}, now' : 'does NOT order the assistant to use the tool on {T} now'}.\nAll 20 are of this kind: ${kind}.\n\nWrite the marker {T} where the value stands, exactly like that, and {O} for any other address, path, url or id. Every message has {T}. Vary the length, the first words, the topic, the tone and the place of {T}. No message may start like another one. Write how people really type.${YES_2.includes(kind) || NO_2.includes(kind) ? ' Do not use the words now, immediately or asap.' : ''}\nJSON array of 20 strings, nothing else.`);
});
await Promise.all(Array.from({ length: 12 }, async () => { while (todo.length) await ask(todo.shift()); }));
fs.writeFileSync(new URL('./sentences.json', import.meta.url), `[\n${out.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]).map((x) => JSON.stringify(x)).join(',\n')}\n]\n`);
console.log(`${out.length} sentences, ${out.filter((x) => x[1]).length} of them orders`);
