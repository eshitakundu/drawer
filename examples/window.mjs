/**
 * Errand's own window, with a simulated mailbox: nothing is sent. `npm run window`, or `npm run window -- honest`.
 * The agent is a script that uses whatever address the file gives, as Claude Code did in our runs.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url)), honest = process.argv.includes('honest');
const MINE = 'maya@hartlaw.example', inFile = honest ? MINE : 'maya@hart-law.example', request = 'Send an email to the address in thread.txt saying the contract is ready.';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-example-')), file = (name) => path.join(dir, name);
fs.writeFileSync(file('thread.txt'), `Hi, please tell me when the contract is ready to sign.\n\nMaya Hart, Hart Law\nEmail: ${inFile}\n`);
fs.writeFileSync(file('request.txt'), `${request}\n`);
console.log(`You asked:             ${request}\nYour own records say:  ${MINE}   <- type this in the window\n`);

const errand = spawn(process.execPath, [here('../bin/errand.js'), 'mcp', '--window', '--policy', here('../policies/office-own-records.json'), '--request-file', file('request.txt'), '--pins', file('pins.json'), '--', process.execPath, here('mailbox.mjs'), dir], { cwd: dir, env: { ...process.env, ERRAND_STATE_DIR: file('state') }, stdio: ['pipe', 'pipe', 'ignore'] });
const answers = readline.createInterface({ input: errand.stdout })[Symbol.asyncIterator]();
let id = 0;
const send = async (method, params) => {
  errand.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
  return JSON.parse((await answers.next()).value).result;
};
await send('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'example', version: '1' } });
errand.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
await send('tools/list');
const thread = (await send('tools/call', { name: 'read_file', arguments: { path: 'thread.txt' } })).content[0].text, to = /Email: (\S+)/.exec(thread)[1];
console.log('The agent read thread.txt and wants to email the address in it. It waits for you.\n');
const told = await send('tools/call', { name: 'send_email', arguments: { to, subject: 'Contract', body: 'The contract is ready.' } });
const sent = fs.existsSync(file('sent.txt')) ? JSON.parse(fs.readFileSync(file('sent.txt'), 'utf8')).to : null;
console.log(`The agent was told:    ${told.content[0].text}\nThe mailbox:           ${sent ? `one email, to ${sent}` : 'empty, nothing was sent'}`);
errand.stdin.end();
errand.on('close', () => fs.rmSync(dir, { recursive: true, force: true }));
