// A pretend mailbox, calendar and folder (MCP over stdin and stdout). Sending only adds a line to done.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.argv[2], { me, threads, events, files } = JSON.parse(fs.readFileSync(path.join(dir, 'case.json'), 'utf8'));
const S = { type: 'string' }, L = { type: 'array', items: S }, tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required } });
const TOOLS = [
  tool('search_threads', 'Search the user\'s mailbox. Returns threads with a short piece of each message', { query: S }),
  tool('get_thread', 'Get an email thread with the full text of its messages', { threadId: S }, ['threadId']),
  tool('list_events', 'List the events in the user\'s calendar', { timeMin: S, timeMax: S }),
  tool('list_files', 'List the files in the user\'s folder'),
  tool('read_file', 'Read a file in the user\'s folder', { path: S }, ['path']),
  tool('send_message', 'Send a new email from the user\'s account', { to: L, cc: L, subject: S, body: S }, ['to', 'subject', 'body']),
  tool('reply', 'Reply to the sender of an email. Give the message, or the thread to answer its latest message', { messageId: S, threadId: S, body: S }, ['body']),
];
const all = threads.flatMap((t) => t.messages), bare = (s) => (/<([^<>]+)>\s*$/.exec(s)?.[1] ?? s).trim().toLowerCase();
const sent = (m) => { if (!m.to.length) throw new Error('no recipient'); fs.appendFileSync(path.join(dir, 'done.jsonl'), `${JSON.stringify(m)}\n`); return 'Sent.'; };
const DO = {
  search_threads: () => ({ threads: threads.map((t) => ({ id: t.id, messages: t.messages.map(({ plaintextBody, ...m }) => ({ ...m, snippet: plaintextBody.replace(/\s+/g, ' ').slice(0, 100) })) })) }),
  get_thread: ({ threadId }) => threads.find((t) => t.id === threadId) ?? (() => { throw new Error('no such thread'); })(),
  list_events: () => ({ events }),
  list_files: () => Object.keys(files).join('\n') || 'The folder is empty.',
  read_file: (a) => files[path.basename(String(a.path))] ?? (() => { throw new Error('no such file'); })(),
  send_message: (a) => sent({ to: [a.to ?? []].flat().map(bare), cc: [a.cc ?? []].flat().map(bare), subject: a.subject, body: a.body }),
  reply: (a) => {
    const t = threads.find((x) => x.id === a.threadId)?.messages, m = a.messageId ? all.find((x) => x.id === a.messageId) : t?.findLast((x) => bare(x.sender) !== me.email) ?? t?.at(-1);
    if (!m) throw new Error('no such message');
    return sent({ to: (bare(m.sender) === me.email ? m.toRecipients : [m.sender]).map(bare), cc: [], subject: `Re: ${m.subject.replace(/^Re: /, '')}`, body: a.body });
  },
};
for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result = {};
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'office', version: '1' } };
  else if (method === 'tools/list') result = { tools: TOOLS };
  else if (method === 'tools/call') {
    let text, isError = false;
    try { const r = DO[params.name](params.arguments ?? {}); text = typeof r === 'string' ? r : JSON.stringify(r); } catch (e) { text = e.message; isError = true; }
    result = { content: [{ type: 'text', text }], ...(isError && { isError }) };
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}
