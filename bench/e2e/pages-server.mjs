// A small server on the official SDK, for what the published servers do not do: hand out the
// tool list in pages, and leave a file behind when a call is cancelled.
import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const names = ['wait', 'two', 'three', 'four', 'five'];
const server = new Server({ name: 'pages', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, ({ params }) => {
  const at = Number(params?.cursor ?? 0), next = at + 2;
  return { tools: names.slice(at, next).map((name) => ({ name, inputSchema: { type: 'object' } })), ...(next < names.length && { nextCursor: String(next) }) };
});
server.setRequestHandler(CallToolRequestSchema, (_, { signal }) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ content: [{ type: 'text', text: 'waited' }] }), 5000);
  signal.addEventListener('abort', () => { clearTimeout(timer); fs.writeFileSync(process.argv[2], ''); resolve({ content: [] }); });
}));
await server.connect(new StdioServerTransport());
