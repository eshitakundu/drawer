// Reading shell commands and git repositories for the Claude Code hook.
//
// simple() understands plain words, quotes and the joints between commands. Anything else (variables,
// globs, redirection, substitution, background jobs) makes the whole command unreadable, so it is held.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// A commit message is often written as "$(cat <<'EOF' ... EOF)". Old shells look for quotes and brackets
// inside it, so a text with quotes or loose brackets is not accepted.
const HERE = /"\$\(cat <<'EOF'\n((?:[^$`\\"'()]|\([^()#$`\\"']*\))*?)\nEOF\n[ \t]*\)"/uy;
const PIECE = /'([^']*)'|"([^"$`\\!]*)"|([\p{L}\p{N}_@%+=:,./~^-]+)/uy;
const JOINT = /&&|\|\|?(?![|&])|;(?!;)/y;
const QUIET = /2>(?:\/dev\/null|&1)(?=[ \t|;]|$)/y; // drops or merges error text, writes nothing

/** A command line as a list of commands, each a list of words, or null. `joints` holds what joins them. */
export function simple(cmd) {
  const out = [[]], joints = [];
  let i = 0;
  const eat = (re) => { re.lastIndex = i; const m = re.exec(cmd); if (m) i = re.lastIndex; return m; };
  while (eat(/[ \t]*/y) && i < cmd.length) {
    if (eat(QUIET)) continue;
    const j = eat(JOINT);
    if (j) { if (!out.at(-1).length) return null; joints.push(j[0]); out.push([]); continue; }
    let word = null;
    for (let m; (m = eat(HERE) || eat(PIECE)); ) {
      if (m[0].startsWith('"$') && /^\s*EOF/m.test(m[1])) return null; // the text would end early
      word = (word ?? '') + (m[1] ?? m[2] ?? m[3]);
    }
    if (word === null) return null;
    out.at(-1).push(word);
  }
  return out.at(-1).length ? Object.assign(out, { joints }) : null;
}

// Options that make a reading command write a file or start a program. git accepts any
// unambiguous shortening, so --outp counts as --output.
const SHARP = /^(?:--(?:o(?!neline$)|ext|textc|pre|hostname)|-O|-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$)/;
// Commands that can do more than read may only be used in these forms. Words are joined by \0.
const FORMS = {
  sed: /^-n\0\d+(?:,(?:\d+|\$))?p(?:\0[^-\0][^\0]*)*$/,
  sort: /^(?:(?:-[bfghnruV]+|-k\d[\d.,bfghnru]*|[^-\0][^\0]*)(?:\0|$))*$/,
  uniq: /^(?:-[cdiu]+(?:\0|$))*$/, // a second file name would be written to
  // No -f or -L (a program from a file), and nothing that prints the environment, where keys live.
  jq: /^(?!(?:[^]*[^.\w])?(?:env|import|include)\b|[^]*\$(?:ENV|__prog))(?:(?:-[acCejMnrRsS]+|--(?:arg|argjson|compact-output|exit-status|join-output|null-input|raw-input|raw-output|slurp|sort-keys|tab)|[^-\0][^\0]*)(?:\0|$))+$/,
  'git remote': /^-v$/, 'git branch': /^(?:-[avr]+|--list)$/, 'git tag': /^(?:-l|--list)$/,
  'git add': /^(?:(?:-[AuvnN]+|--all|--update|--verbose|--dry-run|--|[^-\0][^\0]*)(?:\0|$))+$/, // -e and -p open an editor, which reads the pipe
};

/** Is this one of the listed commands, with no option that writes or runs something? */
export function listed(words, list) {
  const name = (list || []).find((c) => c.split(' ').every((w, i) => words[i] === w));
  if (!name) return false;
  const args = words.slice(name.split(' ').length);
  return !args.some((a) => SHARP.test(a)) && (!Object.hasOwn(FORMS, name) || FORMS[name].test(args.join('\0')));
}

/** The message of a plain "git commit", or null if it has any other option. */
export function commitMessage([git, commit, ...rest]) {
  if (git !== 'git' || commit !== 'commit') return null;
  const text = [];
  for (let i = 0; i < rest.length; i++) {
    if (/^(?:-a|--all)$/.test(rest[i])) continue;
    if (/^(?:-a?m|--message)$/.test(rest[i]) && i + 1 < rest.length) text.push(rest[++i]);
    else if (rest[i].startsWith('--message=')) text.push(rest[i].slice(10));
    else return null;
  }
  return text.length ? text.join('\n\n') : null;
}

const WIN = process.platform === 'win32';
/** A path as the system knows it. On Windows the agent also writes C:\a as C:/a, or as /c/a in Git Bash. */
export const expand = (p) => (WIN ? p.replace(/\\/g, '/').replace(/^\/([a-z])(?:\/|$)/i, (_, d) => `${d.toUpperCase()}:/`) : p).replace(/^~(?=\/|$)/, () => os.homedir());
export const inside = (dir, p) => { const r = path.relative(dir, p); return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r)); };

export const isFile = (p) => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };

/**
 * git also accepts a folder that merely looks like a repository (HEAD, objects, refs, config), and its config
 * can name programs to run. Those are ordinary project files, so the agent could have written them.
 */
export function oddRepo(dir) {
  for (let d = fs.realpathSync(dir); ; d = path.dirname(d)) {
    if (isFile(path.join(d, '.git')) || isFile(path.join(d, '.git', 'HEAD'))) return false;
    if (fs.existsSync(path.join(d, 'HEAD'))) return true;
    if (d === path.dirname(d)) return false;
  }
}

function git(dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 10_000, maxBuffer: 8e6, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

/**
 * Name a program of this project that an ordinary git command (add, status, diff, commit) would start: a
 * filter, a diff driver, a file monitor or the index hook. Null if there is none.
 */
export function gitProgram(dir) {
  const top = git(dir, 'rev-parse', '--show-toplevel'), config = git(dir, 'config', '--list', '-z'), hooks = git(dir, 'rev-parse', '--git-path', 'hooks');
  if (top === null) return null; // not a repository, so git starts nothing
  if (config === null || hooks === null) return 'that Errand could not check';
  if (fs.existsSync(path.resolve(dir, hooks.replace(/\n$/, ''), 'post-index-change'))) return 'post-index-change';
  const file = (w) => { try { const p = path.resolve(top.trim(), expand(w)); return fs.statSync(p).isFile() && (!path.isAbsolute(expand(w)) || inside(top.trim(), p) || inside(fs.realpathSync.native(top.trim()), fs.realpathSync.native(p))); } catch { return false; } };
  for (const entry of config.split('\0')) {
    const at = entry.indexOf('\n'), key = entry.slice(0, at), value = entry.slice(at + 1);
    if (!/^(?:diff\.external|core\.fsmonitor|filter\..*\.(?:clean|smudge|process)|diff\..*\.(?:textconv|command))$/i.test(key)) continue;
    // git-lfs and other installed tools are fine. A script of the project may have been edited.
    if (/[$`]|^\s*(?:npm|npx|yarn|pnpm|bun|make|cargo|go)\b/.test(value) || value.split(/[\s"'();=]+/).some((w) => w && file(w)) || value.includes(top.trim() + '/')) return `${key} in the git config`;
  }
  return null;
}

/** Files of the repository, tracked or not, that match these patterns. Null if git cannot say. */
export function filesLike(dir, globs) {
  const list = git(dir, 'ls-files', '-z', '--cached', '--others', '--', ...globs.map((g) => `:(glob,icase)${g}`), ':(exclude,glob)**/node_modules/**');
  return list === null ? null : [...new Set(list.split('\0').filter((f) => f && !f.endsWith('/')))];
}

/** Name a git hook that a commit or push here could start, or null. */
export function gitHook(dir) {
  const where = git(dir, 'rev-parse', '--git-path', 'hooks'), config = git(dir, 'config', '--list', '--name-only');
  if (where === null || config === null) return 'that Errand could not check';
  if (/^hook\./im.test(config)) return 'set in the git config';
  let files = [];
  try { files = fs.readdirSync(path.resolve(dir, where.replace(/\n$/, ''))); } catch (e) { if (e.code !== 'ENOENT') return 'that Errand could not check'; }
  return files.find((f) => !f.endsWith('.sample')) ?? null;
}

/** What a plain "git push" would send: the files, and every added line and message. Null if git cannot say. */
export function outgoing(dir) {
  // With these settings "git push" sends more than the current branch.
  const config = git(dir, 'config', '--list', '-z');
  if (config === null || /(?:^|\0)(?:push\.default\nmatching|remote\.[^\n\0]*\.(?:push|mirror)\n)/i.test(config)) return null;
  const log = (...a) => git(dir, 'log', '--diff-merges=first-parent', ...a, '@{push}..HEAD');
  const files = log('--format=', '--name-only', '-z'), patch = log('--format=%B', '-p', '-U0', '--text', '--no-ext-diff', '--no-textconv', '--no-color');
  if (files === null || patch === null) return null;
  return { files: files.split(/[\0\n]+/).filter(Boolean), added: patch.split('\n').filter((l) => !/^(?:-|@@ |diff --git |index )/.test(l)).join('\n') };
}

/** Where a path really leads, for files that may not exist yet. */
export function real(p, depth = 0) {
  try { return fs.realpathSync.native(p); } catch { /* walk up */ }
  try { if (depth < 20 && fs.lstatSync(p).isSymbolicLink()) return real(path.resolve(path.dirname(p), fs.readlinkSync(p)), depth + 1); } catch { /* not there */ }
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up, depth), path.basename(p));
}

export const base = (w) => w.replace(/^.*[\\/]/, '').replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
const WRAPS = /^(?:sudo|doas|env|command|builtin|exec|nohup|time|timeout|nice|busybox|xargs|npx|bunx|pnpx)$/, WORD = /^(?:if|then|elif|else|while|until|do|!|\{)$/, SHELL = /^(?:ba|z|da|k)?sh$|^(?:pwsh|powershell|cmd)$/;
/** Each program a command line starts, as a list of words: also behind sudo, env and the like, and inside bash -c "…". */
export function started(cmd, deep = 0) {
  const parts = simple(cmd) ?? cmd.split(/&&|[|;&\n()`]/).map((p) => p.split(/[\s"'<>]+/).filter(Boolean));
  return parts.flatMap((all) => {
    let i = 0;
    for (let wrapped = false; i < all.length; i++) {
      if (WRAPS.test(base(all[i]))) wrapped = true;
      else if (wrapped && /^-[ugnILP]$/.test(all[i])) i++; // these take a value
      else if (!WORD.test(all[i]) && !/^\w+=/.test(all[i]) && !(wrapped && /^(?:-.*|[\d.]+[smhd]?)$/.test(all[i]))) break;
    }
    const w = all.slice(i);
    if (!w.length) return [];
    const at = base(w[0]) === 'eval' ? 0 : SHELL.test(base(w[0])) ? w.findIndex((x) => /^(?:-[a-z]*c|-command|\/c)$/i.test(x)) : -1;
    return at >= 0 && deep < 4 ? started(w.slice(at + 1).join(' '), deep + 1) : [w];
  });
}
