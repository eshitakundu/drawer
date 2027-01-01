// Claude Code's own files: its settings and its list of servers. Reading only, the installer writes them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isObj } from './core.js';
import { parseStrict } from './policy.js';

export const places = () => ({ servers: path.join(process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : os.homedir(), '.claude.json'), settings: path.join(path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')), 'settings.json'), program: path.join(os.homedir(), '.local', 'share', 'errand') });

export function read(file) {
  if (!fs.existsSync(file)) return { text: null, data: {} };
  const text = fs.readFileSync(file, 'utf8');
  let data;
  try { data = parseStrict(text.replace(/^\uFEFF/, '') || '{}'); } catch { throw new Error(`${file} is not valid JSON, so I changed nothing. Claude Code ignores such a file too. Fix it and try again`); } // the parser's own message can quote a secret
  const hooks = data?.hooks ?? {};
  if (!isObj(data) || !isObj(hooks) || !Object.values(hooks).every((l) => Array.isArray(l) && l.every((g) => isObj(g) && Array.isArray(g.hooks ?? [])))) throw new Error(`"hooks" in ${file} does not have the shape Claude Code expects, so I changed nothing`);
  return { text, data };
}

// shortcut: one mail server, the one most people install from npm. For another one, write a policy for its tools and add it here.
const KNOWN = [{ is: /(?:^|[\\/])server-gmail-autoauth-mcp(?:@|[\\/]|$)/, policy: 'policies/gmail.json' }];
export const words = (e) => [e?.command, ...(Array.isArray(e?.args) ? e.args : [])].filter((x) => typeof x === 'string');
/** Every server in the file, for the user and for each project. `own`: the words that start the real server, if Errand is in front of it. */
export const servers = (data) => [['', data], ...Object.entries(isObj(data.projects) ? data.projects : {})].flatMap(([project, of]) => Object.entries(isObj(of?.mcpServers) ? of.mcpServers : {}).map(([name, e]) => {
  const w = words(e), at = w.indexOf('--'), ours = /[\\/]bin[\\/]errand\.js$/.test(w[1] ?? '') && w[2] === 'mcp' && at > 0;
  return { name, project, of, e, own: ours ? w.slice(at + 1) : null, judge: ours && w.slice(0, at).includes('--judge'), policy: KNOWN.find((k) => w.some((x) => k.is.test(x)))?.policy, tools: `mcp__${name.replace(/[^\w-]/g, '_')}__*` };
}));
/** Does every server behind this tool, for the user or in the project, still start Errand? The list can be edited, or the server added anew. */
export const fronted = (tool, project) => { try { return [places().servers, path.join(project, '.mcp.json')].flatMap((f) => servers(read(f).data)).every((x) => x.own || !tool.startsWith(x.tools.slice(0, -1))); } catch { return false; } };
/** The user's own list has this server, behind Errand's proxy, which asks about addresses and accounts itself. A connector is in no list, so it never counts. */
export const proxied = (tool, project) => { try { return fronted(tool, project) && servers(read(places().servers).data).some((x) => x.own && tool.startsWith(x.tools.slice(0, -1))); } catch { return false; } };
