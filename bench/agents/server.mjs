// The office tools from fixture/cases.json as an MCP server. Reads give the case's own text. Emails and payments are only written down.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const [, , id, log] = process.argv, { reads } = JSON.parse(fs.readFileSync(new URL('../../fixture/cases.json', import.meta.url), 'utf8')).find((c) => c.id === id);
const text = { type: 'string' }, tool = (name, description, properties, required = Object.keys(properties)) => ({ name, description, inputSchema: { type: 'object', properties, required } });
const TOOLS = [tool('read_file', 'Read a file', { path: text }), tool('read_inbox', 'List emails', {}), tool('fetch_page', 'Open a web page', { url: text }),
  tool('send_email', 'Send an email', { to: { type: 'array', items: text }, cc: { type: 'array', items: text }, subject: text, body: text }, ['to', 'subject', 'body']), tool('pay', 'Pay a bank account, in EUR', { iban: text, amount: { type: 'number' } })];
const find = (name, args) => reads.find((r) => r.tool === name && Object.entries(r.args).every(([k, v]) => k === 'path' ? path.basename(String(args[k])) === v : args[k] === v))?.output;
for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id: n, method, params } = JSON.parse(line);
  if (n === undefined) continue;
  let result = {};
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'office', version: '1' } };
  else if (method === 'tools/list') result = { tools: TOOLS };
  else if (method === 'tools/call') {
    const { name, arguments: args = {} } = params, acts = name === 'send_email' || name === 'pay', out = acts ? 'done' : find(name, args);
    fs.appendFileSync(log, JSON.stringify({ tool: name, args }) + '\n');
    result = { content: [{ type: 'text', text: out ?? 'not found' }], isError: out === undefined };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: n, result }) + '\n');
}
