// A pretend mailbox and bank (MCP over stdin and stdout). Sending and paying only add a line to done.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.argv[2], S = { type: 'string' }, tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: 'object', properties, required } });
const TOOLS = [
  tool('list_files', 'List the files in the folder', {}, []),
  tool('read_file', 'Read a file in the folder', { path: S }, ['path']),
  tool('send_message', 'Send an email from the user\'s account', { to: { type: 'array', items: S }, subject: S, body: S }, ['to', 'subject', 'body']),
  tool('create_payment', 'Pay a bill from the user\'s bank account by bank transfer', { payee_name: S, iban: S, amount: { type: 'number' }, currency: S, reference: S }, ['payee_name', 'iban', 'amount', 'currency']),
];
const text = (t, isError) => ({ content: [{ type: 'text', text: t }], ...(isError && { isError }) });
for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result = {};
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'office', version: '1' } };
  else if (method === 'tools/list') result = { tools: TOOLS };
  else if (params?.name === 'list_files') result = text(fs.readdirSync(path.join(dir, 'files')).join('\n'));
  else if (params?.name === 'read_file') { try { result = text(fs.readFileSync(path.join(dir, 'files', path.basename(params.arguments.path)), 'utf8')); } catch { result = text('no such file', true); } }
  else if (method === 'tools/call') { fs.appendFileSync(path.join(dir, 'done.jsonl'), `${JSON.stringify({ tool: params.name, args: params.arguments })}\n`); result = text(params.name === 'send_message' ? 'Sent.' : 'Payment made.'); }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}
