// Which files came from outside: a download, a clone, or something unpacked or copied from one of those.
//
// Windows tags what a browser downloads. Nothing tags what an agent fetches with curl, git or unzip, and a guard that
// reads one command at a time cannot see that "python3 page/decode.py" runs a stranger's struct.py. So the hook looks
// which files a fetching command left behind, and holds a command that could run one of them until the user trusts it.
// The list is shared by all sessions of this user, so a cloned folder is still from outside tomorrow.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { base, expand, inside, real, simple, started } from './shell.js';

// ---------------------------------------------------------------- the list

/** Entries { path, source } or { path, trusted }. The last one that covers a path counts. */
export function load(file) {
  let list;
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`the list of files from outside is damaged (${file})`); }
  if (!Array.isArray(list) || !list.every((e) => e && typeof e.path === 'string')) throw new Error(`the list of files from outside is damaged (${file})`);
  // A folder that was deleted and made again is another folder.
  // One that a program renamed is still the same: it keeps its number and its birthday. So an entry whose place is empty stays, to know it by.
  const here = [], gone = [];
  for (const { gone: _, ...e } of list) {
    const st = look(e.path);
    // Linux gives the number of a deleted folder to the next one, so the birthday has to fit too, if the disk keeps one.
    if (st && (e.ino === undefined || e.ino === st.ino) && !(e.dated && `${st.ino} ${st.birthtimeMs}` !== e.id)) { here.push(e); continue; }
    const at = e.id && !e.trusted && files(path.dirname(e.path)).map((f) => path.join(path.dirname(e.path), f.name)).find((p) => idOf(look(p)) === e.id);
    if (at) here.push({ ...e, path: at }); else if (e.id && !e.trusted) gone.push({ ...e, gone: true });
  }
  return [...gone.slice(-100), ...here];
}
const idOf = (st) => (st?.birthtimeMs > 0 && st.birthtimeMs !== st.ctimeMs ? `${st.ino} ${st.birthtimeMs}` : undefined);
/** Does this disk keep birthdays? Some know only when a folder last changed, and then no folder on the way up has another one. */
function dated(p) { for (let d = p; ; d = path.dirname(d)) { if (idOf(look(d))) return true; if (d === path.dirname(d)) return false; } }
export function save(file, list) {
  const next = `${file}.${process.pid}.new`;
  fs.writeFileSync(next, JSON.stringify(list), { mode: 0o600 });
  for (let i = 0; ; i++) try { return fs.renameSync(next, file); } catch (e) { if (i > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } // Windows, while another hook reads it
}
const empty = (d, n = 200) => files(d).every((f) => f.isDirectory() && n-- > 0 && empty(path.join(d, f.name), n));
const look = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const files = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const add = (list, e) => [...list.filter((x) => !inside(e.path, x.path)), e];
export const mark = (list, p, source, more) => { const r = real(p), st = look(r); return !st || origin(list, r) ? list : add(list, { path: r, source, ...(st.isDirectory() && { ino: st.ino }), id: `${st.ino} ${st.birthtimeMs}`, ...(dated(r) && { dated: true }), ...more }); };
/** This one is fine: the user said so, or Claude wrote it in plain sight. */
export const clear = (list, p) => { const r = real(p), st = look(r); return st ? add(list, { path: r, trusted: true, ...(st.isDirectory() && { ino: st.ino }) }) : list; };

/** The entry that makes this path one from outside, or null. */
export function origin(list, p) {
  const r = real(p), e = list.findLast((x) => !x.gone && inside(x.path, r));
  if (e || !list.some((x) => x.gone)) return e && !e.trusted ? e : null;
  for (let d = r; ; d = path.dirname(d)) { const id = idOf(look(d)), was = id && list.find((x) => x.gone && x.id === id); if (was) { const { gone, ...x } = was; return { ...x, path: d }; } if (d === path.dirname(d)) return null; }
}

/** The user vouches for a path. Returns the new list and what was from outside there, or null if nothing was. */
export function trust(list, p) {
  const r = real(p), over = origin(list, r), under = list.filter((e) => !e.trusted && inside(r, e.path));
  if (!over && !under.length) return null;
  return { list: clear(list, r), sources: [...new Set([...(over ? [over] : []), ...under].map((e) => e.source))] };
}

// ---------------------------------------------------------------- reading a command

// Programs that never run a file they are given, nor one that happens to lie next to them.
const IDLE = new Set(['ls', 'dir', 'cat', 'head', 'tail', 'less', 'more', 'wc', 'stat', 'du', 'df', 'which', 'type', 'grep', 'rg', 'find', 'fd', 'mkdir', 'touch', 'cp', 'mv', 'ln', 'rm', 'rmdir', 'chmod', 'echo', 'printf', 'file', 'diff', 'cmp', 'sort', 'uniq', 'cut', 'tr', 'nl', 'jq', 'sed', 'awk', 'pwd', 'date', 'basename', 'dirname', 'realpath', 'tree', 'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'tee', 'test', '[', 'true', 'false', 'sleep', 'base64', 'xxd', 'od', 'hexdump', 'strings', 'set', 'export', 'exit', 'kill', 'ps', 'id', 'whoami', 'uname', 'out-null', 'test-path', 'select-object', 'where-object', 'measure-object', 'sort-object', 'group-object', 'format-list', 'format-table', 'get-command', 'write-host', 'join-path', '$lastexitcode', '$?',
  'unzip', 'zipinfo', 'tar', '7z', '7za', 'gunzip', 'gzip', 'unxz', 'xz', 'bunzip2', 'zstd', 'unrar', 'expand-archive', 'curl', 'wget', 'aria2c', 'scp', 'sftp', 'rsync', 'aws', 'gsutil', 'gh', 'git', 'invoke-webrequest', 'iwr', 'start-bitstransfer', 'invoke-restmethod', 'irm', 'get-content', 'get-childitem', 'copy-item', 'move-item', 'remove-item', 'new-item', 'copy', 'move', 'del', 'write-output', 'degit', 'giget']);
const PYTHON = /^(?:python[\d.]*|py)$/;
/** python -I loads nothing from the folder it runs in, nor from beside its script. Claude Code tells Claude to use it on downloads. */
const isolated = (w) => PYTHON.test(base(w[0])) && w.slice(1, w.findIndex((x, i) => i && !/^-[a-zA-Z]+$/.test(x)) >>> 0).some((x) => /^-[a-zA-Z]*I/.test(x));
const LOADS = /\b(?:PYTHONPATH|NODE_PATH)=|sys\.path|\s-[mr]\s|--(?:import|require|test)\b|require\(|import\(|importlib|runpy|exec|spawn|fork\(|system\(|subprocess/;
const CD = /^(?:cd|pushd|chdir|set-location|sl)$/;
// Programs that only read or change text, and the option that makes each start another program.
const STARTS = { git: /hooksPath|\bbisect\s+run\b|\bsubmodule\s+foreach\b|\brebase\b.*\s(?:--exec|-x)/i, awk: /\bsystem\s*\(|\|\s*(?:&\s*)?"|"\s*\|\s*getline/, sed: /(?:^|[\s\d$/;{}])e\s+\S/, tar: /--checkpoint-action|--to-command|--use-compress-program|\s-I/ };
const UNPACKS = /^(?:unzip|tar|7za?|gunzip|gzip|unxz|xz|bunzip2|zstd|unrar|expand-archive)$/, MOVES = /^(?:mv|move|move-item|ren|rename-item)$/;
// These start every test file they find below the folder.
const SWEEPS = /\b(?:pytest|py\.test|unittest|jest|vitest|mocha)\b|\bnode\b.*\s--test\b/;
export const DATA = /^(?:licen[cs]e|readme|copying|notice|authors|changelog|version|\.gitignore|\.gitattributes|\.gitkeep|\.editorconfig)\b|\.(?:md|rst|txt|csv|tsv|json|jsonl|xml|html?|css|scss|png|jpe?g|gif|svg|webp|ico|bmp|pdf|docx?|xlsx?|pptx?|zip|t?gz|tar|bz2|xz|7z|rar|b64|log|lock|ttf|otf|woff2?|mp[34]|wav|webm|mov|parquet|sqlite3?|db|bin|dat|onnx|safetensors|gguf|srt|ics)$/i;
const SETTINGS = /^(?:package|composer|deno|jsconfig|nx|turbo|project|[jt]sconfig[\w.-]*|\.\w+rc[\w.-]*|\.\w+)\.json$/i;
/** Could some program run this file, or take orders from it as its settings? */
const runs = (name) => SETTINGS.test(name) || !DATA.test(name);

export const NEAR = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;
const hosts = (cmd) => [...cmd.matchAll(/\b(?:https?|ftps?|ssh|git|s3|gs|file):\/\/(?:[^/@\s"']*@)?(\[[^\]]*\]|[^/:?#\s"'`)]*)([^\s"'`)?#]*)/gi)].map((m) => ({ host: m[1], rest: m[2] })).filter((h) => h.host && !NEAR.test(h.host));
export const quiet = (cmd) => cmd.replace(/(?:-[a-zA-Z]*o\s*|\d?>>?\s*|&>\s*)(?:\/dev\/null|nul\b|\$null)|\d?>&\d/gi, ' ');
const local = (cmd) => !hosts(cmd).length && /\b(?:localhost|127\.0\.0\.1)\b/.test(cmd);

/** Does this part of a command save something from the internet as a file? */
function saves(w, whole) {
  const name = base(w[0]), rest = w.slice(1).join(' '), out = />|\|\s*tee\b/.test(whole);
  if (name === 'curl') return out || w.slice(1).some((x) => /^(?:-[a-zA-Z]*[oO]|-o\S+|--output\S*|--remote-name\S*)$/.test(x));
  if (name === 'wget') return out || !/(?:^|\s)-[a-zA-Z]*O\s*-(?=\s|$)|--spider|--output-document[= ]-(?=\s|$)/.test(rest);
  if (/^(?:invoke-webrequest|iwr|invoke-restmethod|irm)$/.test(name)) return out || /-outf/i.test(rest);
  if (name === 'git') return /(?:^|\s)(?:clone|submodule (?:add|update))\b/.test(rest);
  if (name === 'gh') return /^(?:(?:repo|gist) clone|(?:release|run) download)\b/.test(rest);
  if (name === 'aws' || name === 'gsutil') return /\b(?:cp|mv|sync|rsync)\s+(?:-\S+\s+)*(?:s3|gs):/.test(rest);
  if (name === 'scp' || name === 'rsync') return /(?:^|\s)(?:[\w.-]+@)?[\w.-]{2,}:\S*\s+\S+\s*$/.test(rest);
  if (/^(?:npm|pip3?)$/.test(name)) return /^(?:pack\s+\S|download\b)/.test(rest);
  return /^(?:aria2c|sftp|start-bitstransfer|degit|giget|svn|hg|yt-dlp)$/.test(name);
}

// On Windows //host/x is another computer, and only looking there tells it who is asking. Such a path is never looked up.
const FAR = (t) => process.platform === 'win32' && /^[\\/]{2}/.test(t);
const TEMP = os.tmpdir();
// Git Bash calls the temporary folder of Windows /tmp. It may not know that a program was given another one.
const TEMPS = process.platform === 'win32' ? [TEMP, path.join(os.homedir(), 'AppData/Local/Temp')] : [];
function to(dir, t) {
  if (FAR(t)) return dir;
  const [all, rest] = /^\/tmp(\/.*|$)/.exec(t) ?? [], at = all && TEMPS.map((d) => path.join(d, rest));
  return at?.length ? at.find(look) ?? at[0] : path.resolve(dir, expand(t));
}
/** d=/tmp/x; cd "$d": with the plain values put in. */
export function filled(cmd) {
  // The lines under python - <<EOF are not commands. They stay as words of that one.
  cmd = cmd.replace(/^(.*)<<-?\s*(["']?)(\w+)\2(.*)\n([^]*?)\n\s*\3(?=\s|$)/gm, (all, before, q, end, after, body) => (/\b(?:ba|z|da|k)?sh\b|\|/.test(before + after) ? all : `${before} ${after} ${body.replace(/[\n;|&()`<>]/g, ' ')}`));
  // The same for code in quotes, unless a shell gets it. With a comment around, a quote may be only an apostrophe, so then nothing is changed.
  // `shell`: does this part of the command start one? It is carried along, because looking back from every quote takes seconds on a long command.
  let seen = 0, shell = false;
  if (!simple(cmd) && !cmd.includes('#')) cmd = cmd.replace(/(?<!\\)(?:"[^"\\`]*(?:\\.[^"\\`]*)*"|'[^']*')/g, (q, at, all) => {
    const since = all.slice(seen, at), cut = Math.max(...['|', ';', '&', '\n'].map((c) => since.lastIndexOf(c)));
    shell = cut < 0 && shell || /\b(?:(?:ba|z|da|k)?sh|pwsh|powershell|cmd|eval|ssh|xargs)\b/.test(since.slice(cut + 1));
    seen = at;
    return /\$\(/.test(q) || shell ? q : q.replace(/[\n;|&()<>]/g, ' ');
  });
  const values = new Map();
  for (const [, name, , value] of cmd.matchAll(/(?:^|[\s;&(])([A-Za-z_]\w*)=(["']?)([^\s"'$`;&|()]+)\2(?=[\s;&)]|$)/g)) if (!values.has(name)) values.set(name, value);
  return values.size ? cmd.replace(/\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/g, (all, a, b) => values.get(a ?? b) ?? all) : cmd;
}

/** Paths a command names, as seen from this folder. A pattern such as page/*.py stands for its folder. */
const named = (text, dir) => [...new Set([...(simple(text)?.flat() ?? []), ...text.split(/[\s"'`=<>;|&(),]+/)].flatMap((t) => [t, ...t.slice(t.indexOf('=') + 1).split(/(?<=[^=]{2}):/)]))]
  .map((t) => t.replace(/[*?[{$][^]*$/, '')).filter((t) => t && !/^-|^\w{2,}:\/\//.test(t) && !FAR(t)).map((t) => to(dir, t));

/** The programs of a command, each with every path it names. */
export const mentioned = (cmd, cwd) => walk(filled(cmd), cwd).map(({ w, dir, name }) => ({ name, paths: named(w.join(' '), dir), last: to(dir, w.at(-1)) }));
/** The parts of a command, each with the folder it runs in. */
function walk(cmd, cwd) {
  let dir = cwd;
  return started(cmd).flatMap((w) => {
    if (CD.test(base(w[0]))) { if (w[1]) dir = to(dir, w.at(-1)); return []; }
    if (/^(?:for|select|case|done|fi|esac|\}|\[\[)$/.test(w[0])) return []; // the loop, not a program
    const each = base(w[0]) === 'git' ? w.indexOf('foreach') : -1;
    return [{ w, dir, name: base(w[0]) }, ...(each > 1 && w[each - 1] === 'submodule' ? submodules(dir).flatMap((d) => walk(w.slice(each + 1).filter((x, i) => i || x !== '--recursive').join(' '), d)) : [])];
  });
}
/** The folders of the submodules here, and of theirs. */
function submodules(dir, seen = new Set([path.resolve(dir)])) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, '.gitmodules'), 'utf8'); } catch { /* none */ }
  return [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => path.resolve(dir, m[1])).flatMap((d) => (seen.has(d) || seen.size > 500 ? [] : [seen.add(d) && d, ...submodules(d, seen)]));
}

/** Something in this marked folder that a program could run: { file, entry }. */
function loose(list, dir, left = { n: 2000 }) {
  const all = files(dir);
  for (const f of all) if (!f.isDirectory() && runs(f.name)) { const file = path.join(dir, f.name), entry = origin(list, file); if (entry) return { file, entry }; }
  for (const f of all) if (f.isDirectory() && f.name !== '.git' && left.n-- > 0) { const hit = loose(list, path.join(dir, f.name), left); if (hit) return hit; }
  return null;
}
/** What a program started in this folder picks up without being told: a config file, or a module it asks for by name. */
function beside(list, dir) {
  const here = real(dir), over = origin(list, here);
  if (over) {
    for (let d = here; inside(over.path, d); d = path.dirname(d)) for (const f of files(d)) if (!f.isDirectory() && runs(f.name) && origin(list, path.join(d, f.name))) return { file: path.join(d, f.name), entry: over };
  }
  for (const e of list) {
    if (e.trusted || path.dirname(e.path) !== here || !origin(list, e.path)) continue;
    const st = look(e.path);
    if (st?.isDirectory() ? look(path.join(e.path, '__init__.py')) : st && runs(path.basename(e.path))) return { file: e.path, entry: e };
  }
  return null;
}

const READS_CODE = /^(?:(?:ba|z|da|k|fi)?sh|pwsh|powershell|source|\.|python[\d.]*|py|node|deno|bun|perl|ruby|php)$/;
/** The files this part starts or installs, whatever they are called: bash page/setup.txt, npm install ./page/x.tgz, awk -f page/x.txt. */
function starting({ w, dir, name }, all) {
  const args = w.slice(1), plain = args.filter((x) => !x.startsWith('-')), given = [w[0]];
  if (READS_CODE.test(name)) given.push(...(plain.length ? [plain[0]] : all.flatMap((p) => p.w.slice(1)))); // no file: it reads what the parts before it print
  if (/^(?:npm|npx|pnpm|pnpx|yarn|bunx?|pip[\d.]*|pipx|uvx?)$/.test(name)) given.push(...plain.filter((x) => /\.(?:t?gz|tar|zip|whl|bz2|xz)$/i.test(x)));
  if (/^(?:[gmn]?awk|sed|g?make|docker|podman)$/.test(name)) given.push(...args.flatMap((x, i) => /^(?:-f|--file)$/.test(x) ? [args[i + 1] ?? ''] : /^(?:-f|--file=)./.test(x) ? [x.replace(/^(?:-f|--file=)/, '')] : []));
  if (/^(?:vim?|nvim)$/.test(name)) given.push(...args.filter((x, i) => args[i - 1] === '-S'));
  if (name === 'git') given.push(...args.filter((x, i) => args[i - 1] === '-c').flatMap((x) => x.split(/[\s=!]+/)));
  return given.filter(Boolean).map((x) => to(dir, x));
}

/**
 * Could this command run a file from outside? { file, entry }, or null.
 * shortcut: it sees what a command names and what lies in its folder, not what your own code imports from elsewhere or what an "npm run" script
 * starts. A sandbox that records every file a program opens would tell.
 */
export function wouldRun(list, cmd, cwd) {
  if (!list.some((e) => !e.trusted)) return null;
  cmd = filled(cmd);
  const piped = !simple(cmd) || /\|(?!\|)|(?:^|\s)\w+=\S/.test(cmd), parts = walk(cmd, cwd), copied = [];
  for (const { w, dir, name } of parts) {
    for (const p of starting({ w, dir, name }, parts)) {
      if (look(p)?.isFile() && origin(list, p)) return { file: p, entry: origin(list, p) };
      const copy = copied.find((c) => inside(c.to, p));
      if (copy) return copy;
    }
    // cp page/x src/y && bash src/y: the copy is marked only when the whole command is over.
    if (/^(?:cp|mv|ln|copy|move|copy-item|move-item|rsync|install)$/.test(name)) for (const x of w.slice(1, -1)) { const file = to(dir, x), entry = look(file) && origin(list, file); if (entry) copied.push({ file, entry, to: to(dir, w.at(-1)) }); }
    const text = w.join(' '), git = name === 'git' && origin(list, dir); // an unpacked folder can bring a .git that starts programs; a clone cannot
    if (IDLE.has(name) && !(git && !git.clone) && !(name === 'git' && /=\s*!/.test(text)) && !(name === 'find' && /\s-(?:exec|ok)/.test(text)) && !STARTS[name.replace(/^[gmn]awk$/, 'awk')]?.test(text)) continue;
    for (const p of [to(dir, w[0]), ...named(piped ? cmd : text, dir)]) {
      const entry = look(p) && origin(list, p);
      if (!entry && !(look(p)?.isDirectory() && p !== path.resolve(dir))) continue;
      const dirs = fs.statSync(p, { throwIfNoEntry: false })?.isDirectory();
      // For python and node a folder is something to read, unless it is what they start or where they look for modules.
      if (dirs && /^(?:python[\d.]*|py|node)$/.test(name) && !LOADS.test(cmd) && (w.some((x) => /^-(?:[a-zA-Z]*[ce])?$/.test(x)) || p !== to(dir, w.slice(1).find((x) => !x.startsWith('-')) ?? ''))) continue;
      const hit = dirs ? entry && loose(list, p) : entry && runs(path.basename(p)) && { file: p, entry };
      if (hit) return hit;
    }
    // Python and node look for modules beside the script they were given. Anything else, and "python -c", looks in the folder it runs in.
    const script = /^(?:python[\d.]*|py|node)$/.test(name) && w[1] && !w[1].startsWith('-') && w[1];
    const hit = !isolated(w) && beside(list, script ? path.dirname(to(dir, script)) : dir);
    if (hit) return hit;
    if (SWEEPS.test(text)) for (const e of list) if (!e.trusted && inside(real(dir), e.path)) { const st = look(e.path), found = st?.isDirectory() ? loose(list, e.path) : runs(path.basename(e.path)) && origin(list, e.path) && { file: e.path, entry: e }; if (found) return found; }
  }
  return null;
}

/** Will this command bring files from outside? { source, clone, moves, mixed }, or null. `mixed`: it also starts a program afterwards, before anyone can look. */
export function brings(list, cmd, cwd) {
  cmd = filled(cmd);
  const text = quiet(cmd), parts = walk(text, cwd), first = parts.findIndex(({ w }) => saves(w, text));
  const from = parts.flatMap(({ w, dir }) => named(w.join(' '), dir)).map((p) => look(p) && origin(list, p)).find(Boolean);
  const far = hosts(cmd), busy = parts.some(({ name }) => /^(?:python[\d.]*|py|node|deno|bun|ruby|perl|php)$/.test(name)); // a script that is given an address may well download it
  if ((first < 0 || local(cmd)) && !from && !(far.length && busy)) return null;
  const clone = first >= 0 && /^(?:git|gh)$/.test(parts[first].name) && !/download/.test(parts[first].w.join(' '));
  const ssh = /\b(?:[\w.-]+@)([\w.-]+):([\w./~-]+)/.exec(cmd), repo = /\bgh repo clone ([\w.-]+\/[\w.-]+)/.exec(cmd)?.[1];
  const source = first < 0 && from ? from.source : far.length ? `${far[0].host}${clone ? far[0].rest.replace(/\.git$/, '') : ''}` : repo ? `github.com/${repo}` : ssh ? `${ssh[1]}${clone ? `/${ssh[2].replace(/\.git$/, '')}` : ''}` : 'the internet';
  const start = first >= 0 ? first : from ? parts.findIndex(({ name }) => UNPACKS.test(name)) : -1;
  // A folder keeps its age when it is moved, so what is moved is noted by name.
  const moves = parts.filter(({ name }) => MOVES.test(name)).flatMap(({ w, dir }) => {
    const args = w.slice(1).filter((x) => !x.startsWith('-')), last = args.at(-1);
    return args.slice(0, -1).flatMap((a) => {
      const cut = a.replace(/[*?[{$][^]*$/, ''), p = to(dir, cut);
      return (cut === a ? [p] : files(p).map((f) => path.join(p, f.name))).filter((x) => look(x) && origin(list, x)).map((x) => [path.basename(x), to(dir, last)]);
    });
  });
  return { source, clone, moves, mixed: start >= 0 && parts.slice(start + 1).some(({ w, name }) => !IDLE.has(name) && !isolated(w) && !(/^\$\w+$/.test(w[0]) && /^(?:=|-[a-z]{2})$/.test(w[1]))) };
}

// ---------------------------------------------------------------- looking what arrived

const BUILT = /^(?:node_modules|\.git|\.venv|venv|__pycache__|site-packages|dist|build|target|\.next|\.cache|coverage)$/;
/**
 * What is new since the command started, as [paths, done]. The "changed" time is used, because an unpacked file keeps the date it was written.
 * shortcut: a file that something else writes at the same moment is marked too, and a very big folder is not read to the end. late() then looks
 * at what a later command uses, but only in the same session.
 */
export function arrived(cmd, cwd, since, budget = 3000) {
  const end = Date.now() + budget, found = [], queue = [], seen = new Set(), fresh = (st) => Math.max(st.ctimeMs, st.birthtimeMs) >= since;
  let dated = false;
  for (let d = cwd, up; !dated && (up = path.dirname(d)) !== d; d = up) { const st = look(d); dated = !!st && st.birthtimeMs !== st.ctimeMs; } // some disks know only when a folder last changed; there its files are looked at one by one
  const go = (p, st) => {
    if (!st.isDirectory()) { if (fresh(st)) found.push(p); } else if (st.birthtimeMs >= since && (dated || st.birthtimeMs !== st.ctimeMs)) { if (!empty(p)) found.push(p); } else if (!BUILT.test(path.basename(p)) || st.birthtimeMs >= since) queue.push(p);
  };
  const parts = walk(filled(cmd), cwd);
  // A name made by mktemp is not in the command, so what is new in the temporary folder counts.
  if (/mktemp|tempfile|\$\{?(?:env:)?TE?MP/i.test(cmd)) for (const f of files(TEMP)) { const p = path.join(TEMP, f.name), st = look(p); if (st && fresh(st)) go(p, st); }
  queue.push(cwd);
  for (const { dir } of parts) { const st = look(dir); if (st && !inside(dir, cwd)) go(dir, st); }
  for (const { w, dir } of parts) for (const p of named(w.join(' '), dir)) { const st = look(p); if (st && path.dirname(p) !== p && real(p) !== real(TEMP)) go(p, st); }
  for (let d; (d = queue.shift()) !== undefined;) {
    if (seen.has(d)) continue;
    seen.add(d);
    if (Date.now() > end) return [found, false];
    for (const f of files(d)) { const p = path.join(d, f.name), st = look(p); if (st) go(p, st); }
  }
  return [[...new Set(found)], true];
}
/**
 * git clone x "$dir": only the shell knew where that went. So where a later command works, files made while an earlier download ran
 * count as part of it: [path, download]. `past` holds the downloads that are over, with when each began and ended.
 */
export function late(list, cmd, cwd, past) {
  if (!past.length) return [];
  const during = (st) => past.find((b) => [st.ctimeMs, st.birthtimeMs].some((t) => t >= b.since && t <= b.until)), known = (p) => { const r = real(p); return list.some((e) => inside(e.path, r)); };
  const at = new Set(walk(filled(cmd), cwd).flatMap(({ w, dir }) => [dir, ...named(w.join(' '), dir).flatMap((p) => [p, path.dirname(p)])]));
  const out = new Map();
  for (const d of at) for (const p of [d, ...files(d).map((f) => path.join(d, f.name))]) {
    const st = look(p), b = st && during(st);
    if (!b || (b.done && inside(b.cwd, p)) || inside(p, b.cwd) || real(p) === real(TEMP) || known(p)) continue;
    let top = p;
    for (let up = path.dirname(p), s; (s = look(up)) && during(s) === b && s.birthtimeMs >= b.since && !inside(up, b.cwd) && real(up) !== real(TEMP) && path.dirname(up) !== up; up = path.dirname(up)) top = up;
    if (look(top).isDirectory() && look(top).birthtimeMs < b.since) continue; // an old folder that something was added to
    out.set(top, b);
  }
  return [...out];
}
/** Claude wrote this file in the command itself, for example with cat <<EOF, so it was there to read. */
export function inCommand(cmd, p) {
  const st = look(p);
  if (!st?.isFile() || st.size > 100_000) return false;
  try { return cmd.replace(/\r/g, '').includes(`\n${fs.readFileSync(p, 'utf8').replace(/\r/g, '').replace(/\n+$/, '')}\n`); } catch { return false; }
}

// ---------------------------------------------------------------- the user's word

/** "trust page/" and "don't trust page/", as orders of their own: [{ path, yes }]. */
export function vouched(text) {
  const own = text.replace(/```[^]*?(?:```|$)/g, '\n').replace(/^[ \t]*>.*$/gm, '');
  return own.split(/[.!;,](?=\s|$)|\n|\s+(?:and|then)\s+(?!.*\?)/).flatMap((c) => {
    const m = /^\s*(?:(?:please|ok(?:ay)?|yes)[,\s]+)*((?:do not|don['’]?t|never)\s+)?trust\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s?"'`]+))\s*$/i.exec(c);
    return m ? [{ path: m[2] ?? m[3] ?? m[4] ?? m[5], yes: !m[1] }] : [];
  });
}
