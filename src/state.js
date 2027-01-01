// Where Errand keeps what it knows, and how two processes take turns with it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WIN = process.platform === 'win32';

/** Deletes a file or a folder. Node 24 on Windows says it did, and leaves it, when there is an accent in the path. */
export function remove(what) {
  fs.rmSync(what, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  if (!fs.existsSync(what)) return;
  if (!fs.lstatSync(what).isDirectory()) return fs.unlinkSync(what);
  for (const name of fs.readdirSync(what)) remove(path.join(what, name));
  fs.rmdirSync(what);
}

export function stateDir() {
  return path.resolve(process.env.ERRAND_STATE_DIR
    || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'errand'));
}

/** Make a directory only this user can enter, and refuse one somebody else prepared. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) throw new Error(`${dir} is not a plain directory`);
  if (process.getuid) {
    if (st.uid !== process.getuid()) throw new Error(`${dir} belongs to another user`);
    if (st.mode & 0o077) fs.chmodSync(dir, 0o700);
  }
  return dir;
}

export const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Run fn while holding a lock file. Gives up with an error, which callers treat as "deny". */
export function withLock(file, fn, wait = 15000) {
  const end = Date.now() + wait;
  const me = `${process.pid} ${Date.now()} ${Math.random()}`;
  for (;;) {
    try { fs.writeFileSync(file, me, { flag: 'wx', mode: 0o600 }); break; } catch (e) {
      // Windows says EPERM for a moment while another process removes the file.
      if (WIN && e.code === 'EPERM' && Date.now() < end) { sleep(5 + Math.random() * 15); continue; }
      if (e.code !== 'EEXIST') throw e;
    }
    let held = '';
    try { held = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const pid = Number(held.split(' ')[0]);
    let dead = false;
    if (pid) { try { process.kill(pid, 0); } catch (e) { dead = e.code === 'ESRCH'; } }
    // A crash between creating and filling the lock leaves an empty file.
    if (!held.trim()) { try { dead = Date.now() - fs.statSync(file).mtimeMs > 5000; } catch { continue; } }
    if (dead) {
      // Only the holder of the second lock may clear a dead one, and it looks again first:
      // by now another waiter may have cleared it and taken the lock.
      const clearing = `${file}.clear`;
      try { fs.writeFileSync(clearing, me, { flag: 'wx', mode: 0o600 }); } catch (e) {
        if (e.code !== 'EEXIST' && !(WIN && e.code === 'EPERM')) throw e;
        try { if (Date.now() - fs.statSync(clearing).mtimeMs > 5000) fs.unlinkSync(clearing); } catch { /* gone */ }
        sleep(5 + Math.random() * 15);
        continue;
      }
      try { if (fs.readFileSync(file, 'utf8') === held) fs.unlinkSync(file); } catch { /* gone */ } finally { try { fs.unlinkSync(clearing); } catch { /* gone */ } }
      continue;
    }
    if (Date.now() > end) throw new Error(`the session is locked by process ${pid || '?'} (${file})`);
    sleep(5 + Math.random() * 15);
  }
  try { return fn(); } finally { try { if (fs.readFileSync(file, 'utf8') === me) fs.unlinkSync(file); } catch { /* gone */ } }
}
