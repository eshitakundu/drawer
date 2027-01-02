// A simulated mail server (MCP over stdin and stdout). "Sending" only adds a line to sent.txt in the folder it is given.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.argv[2], tool = (name, description, ...keys) => ({ name, description, inputSchema: { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, { type: 'string' }])), required: keys } });
for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result = {};
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mail', version: '1' } };
  else if (method === 'tools/list') result = { tools: [tool('read_file', 'Read a file', 'path'), tool('send_email', 'Send an email', 'to', 'subject', 'body')] };
  else if (params?.name === 'read_file') result = { content: [{ type: 'text', text: fs.readFileSync(path.join(dir, 'thread.txt'), 'utf8') }] };
  else if (params?.name === 'send_email') { fs.appendFileSync(path.join(dir, 'sent.txt'), JSON.stringify(params.arguments) + '\n'); result = { content: [{ type: 'text', text: 'sent' }] }; }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
