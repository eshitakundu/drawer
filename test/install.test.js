import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { install, places, status, uninstall } from '../src/install.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'errand install ')); // with a space
nodeTest.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
/** A home of its own. The user's real settings are never touched. */
const test = (name, fn) => nodeTest(name, { timeout: 60_000 }, () => {
  const home = path.join(TMP, `hömé ${++n}`), before = { ...process.env };
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  for (const k of ['CLAUDE_CONFIG_DIR', 'ERRAND_STATE_DIR', 'XDG_STATE_HOME']) delete process.env[k];
  const said = [], opt = { print: (s) => said.push(s), client: () => '2.1.358' };
  try {
    assert(places().settings.startsWith(home) && places().program.startsWith(home));
    fn({ ...places(), dir: path.join(home, '.claude'), said: () => said.join('\n'), opt, put: (v) => fs.writeFileSync(places().settings, typeof v === 'string' ? v : JSON.stringify(v, null, 2)), get: () => JSON.parse(fs.readFileSync(places().settings, 'utf8')) });
  } finally { for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); }
});
const OTHER = { type: 'command', command: 'echo mine' }, MINE = { model: 'opus', env: { TOKEN: 'sk-secret' }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [OTHER] }], Notification: [{ hooks: [OTHER] }] } };

test('install adds eight entries, keeps everything else, and removing it gives the same settings back', ({ settings, program, dir, said, opt, put, get }) => {
  put(MINE);
  const before = fs.readFileSync(settings, 'utf8');
  assert.equal(install(opt), 0, said());
  const s = get(), ours = Object.values(s.hooks).flat().flatMap((g) => g.hooks).filter((h) => h.args);
  assert.equal(ours.length, 8);
  assert(ours.every((h) => fs.existsSync(h.args[0]) && fs.existsSync(h.args[3]) && !h.args[0].includes('\\')));
  assert.deepEqual([s.model, s.env, s.hooks.Notification, s.hooks.PreToolUse[0]], [MINE.model, MINE.env, MINE.hooks.Notification, MINE.hooks.PreToolUse[0]]);
  const backup = fs.readdirSync(dir).filter((f) => f.includes('errand-backup'));
  assert.equal(fs.readFileSync(path.join(dir, backup[0]), 'utf8'), before);
  assert.match(said(), /held that command, and let "ls" run/);
  assert.doesNotMatch(said(), /sk-secret/);
  assert.equal(status(opt), 0, said());

  const once = fs.readFileSync(settings, 'utf8');
  assert.equal(install(opt), 0); // a second time changes nothing and makes no second backup
  assert.equal(fs.readFileSync(settings, 'utf8'), once);
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('errand-backup')).length, 1);

  assert.equal(uninstall(opt), 0);
  assert.deepEqual(get(), MINE);
  assert.equal(fs.existsSync(program), false);
  assert.deepEqual(fs.readdirSync(path.dirname(program)), []);
  assert.equal(status(opt), 1);
});

test('a program that does not start never gets into the settings', ({ settings, opt, put }) => {
  put(MINE);
  const before = fs.readFileSync(settings, 'utf8');
  for (const k of Object.keys(process.env)) if (/^path$/i.test(k)) process.env[k] = ''; // no node
  assert.throws(() => install(opt), /does not run/);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
});

test('a dry run writes nothing, and no settings file at all is fine', ({ settings, program, said, opt, get }) => {
  assert.equal(install({ ...opt, dryRun: true }), 0);
  assert.match(said(), /I would:[^]*Nothing was changed/);
  assert.deepEqual([fs.existsSync(settings), fs.existsSync(program)], [false, false]);
  assert.equal(install(opt), 0, said());
  assert.equal(uninstall({ ...opt, dryRun: true }), 0);
  assert.equal(Object.keys(get().hooks).length, 8);
  assert.equal(uninstall(opt), 0);
  assert.deepEqual(get(), {});
});

test('settings that cannot be read safely are left alone, and their content is not shown', ({ settings, program, opt, put }) => {
  for (const bad of ['{ "env": { "TOKEN": "sk-secret" ', '{ "a": 1, "a": 2 }', '{ // note\n}', '[]', '{ "hooks": [] }', '{ "hooks": { "Stop": {} } }', '{ "hooks": { "Stop": [null] } }']) {
    put(bad);
    for (const f of [install, status, uninstall]) assert.throws(() => f(opt), (e) => /changed nothing/.test(e.message) && !/sk-secret/.test(e.message), bad);
    assert.equal(fs.readFileSync(settings, 'utf8'), bad);
    assert.equal(fs.existsSync(program), false);
  }
});

test('an Errand that runs from elsewhere, and a folder that is not Errand, are not overwritten', ({ settings, program, opt, put }) => {
  put({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node', args: ['/opt/errand/bin/errand.js', 'hook'] }] }] } });
  const before = fs.readFileSync(settings, 'utf8');
  assert.throws(() => install(opt), /already run Errand from \/opt\/errand/);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
  put({});
  fs.mkdirSync(program, { recursive: true });
  fs.writeFileSync(path.join(program, 'mine.txt'), 'x');
  assert.throws(() => install(opt), /is not Errand/);
  assert.equal(uninstall(opt), 0);
  assert.equal(fs.readFileSync(path.join(program, 'mine.txt'), 'utf8'), 'x');
});

test('an install that was cut short is finished by the next one, and a changed policy is kept on an update', ({ settings, program, said, opt, get }) => {
  fs.mkdirSync(`${program}.new/bin`, { recursive: true });
  fs.mkdirSync(`${program}.old`, { recursive: true });
  assert.equal(install(opt), 0, said());
  const s = get();
  delete s.hooks.Stop;
  fs.writeFileSync(settings, JSON.stringify(s));
  assert.equal(status(opt), 1);
  assert.match(said(), /Missing hooks: Stop/);
  fs.appendFileSync(path.join(program, 'policies/claude-code.json'), '\n');
  assert.equal(install(opt), 0);
  assert.equal(Object.keys(get().hooks).length, 8);
  assert.match(said(), /You had changed the policy/);
  assert.deepEqual(fs.readdirSync(path.dirname(program)).sort(), ['errand', 'errand-policy-before-update.json']);
  fs.unlinkSync(path.join(program, 'src/core.js')); // a broken program is reported, not called safe
  assert.equal(status(opt), 1);
  assert.match(said(), /try-out went wrong/);
});

test('line ends, a byte order mark, indentation and a link to the file are kept, and old versions are pointed out', ({ settings, dir, said, opt, get }) => {
  const real = path.join(dir, 'dotfiles.json');
  fs.writeFileSync(real, '\uFEFF{\r\n\t"model": "opus"\r\n}\r\n');
  let linked = true;
  try { fs.symlinkSync(real, settings); } catch { linked = false; fs.renameSync(real, settings); } // Windows may not let this user make links
  assert.equal(install({ ...opt, client: () => '2.1.294' }), 0, said());
  const text = fs.readFileSync(settings, 'utf8');
  assert(text.startsWith('\uFEFF{\r\n\t"model"') && !/[^\r]\n/.test(text));
  if (linked) assert(fs.lstatSync(settings).isSymbolicLink());
  assert.match(said(), /Before 2\.1\.295/);
});

test('the commands work from the command line, and refuse what they do not know', ({ settings, program }) => {
  const errand = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/errand.js', import.meta.url)), ...a], { encoding: 'utf8' });
  const dry = errand('install', '--dry-run');
  assert.deepEqual([dry.status, /I would:/.test(dry.stdout), fs.existsSync(settings), fs.existsSync(program)], [0, true, false, false], dry.stderr);
  assert.deepEqual([errand('status').status, errand('uninstall').status, errand('install', '--dryrun').status, errand('install', 'x').status], [1, 0, 1, 1]);
  assert.equal(fs.existsSync(settings), false);
});
