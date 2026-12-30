// node opening/film.mjs [every] [names]   films the hound: walk (only its shape) and sit for the home page, held (it turns and stares) for the home page and the demo, side (before it turns) for the demo. Needs npm --prefix opening i, playwright and ffmpeg.
// film.js is the scene. With "every" it draws only one picture in so many and writes no film, to check that the scene still works.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const only = process.argv[3]?.split(','), at = (p) => fileURLToPath(new URL(p, import.meta.url)), every = Number(process.argv[2] ?? 1);
const js = buildSync({ entryPoints: [at('./film.js')], bundle: true, format: 'iife', write: false, loader: { '.bin': 'binary' }, target: 'es2022' }).outputFiles[0].text;
const dir = mkdtempSync(join(tmpdir(), 'film-'));
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
// name, function in film.js, the body it needs, pictures at 30 a second, start time, where the loop begins, quality
await Promise.all([['walk', 'film', 'stand', 348, -5.6, 5.6, 30], ['held', 'held', 'stand', 228, -1.6, 1.6, 29], ['sit', 'sit', 'sit', 180, 0, 0, 29], ['side', 'held', 'stand', 180, -8, 0, 29]].filter(([name]) => !only || only.includes(name)).map(async ([name, fn, pose, n, from, loop, crf]) => {
  const page = await browser.newPage();
  await page.setContent(`<canvas></canvas><script>window.pose = '${pose}'</script>`);
  await page.addScriptTag({ content: js });
  await page.waitForFunction(() => window.ok);
  for (let i = 0; i < n; i += every) {
    const shots = await page.evaluate(([fn, t]) => window[fn](t, 1, 1600, 1000), [fn, from + i / 30]); // on black and on white: the difference is the shape
    shots.forEach((u, k) => writeFileSync(join(dir, `${name}${k}-${String(i).padStart(4, '0')}.png`), Buffer.from(u.split(',')[1], 'base64')));
  }
  if (every > 1) return;
  const shape = '[1]format=gbrp[w];[0]format=gbrp,split[b][c];[w][c]blend=all_mode=difference,negate,hue=s=0,format=gbrp[a];', end = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...[0, 1].flatMap((k) => ['-framerate', '30', '-i', join(dir, `${name}${k}-%04d.png`)]),
    '-filter_complex', name === 'walk' ? `${shape}[b]nullsink;[a]${end}` : `${shape}[b][a]vstack,scale=1280:1600,${end}`, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-force_key_frames', String(loop),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-an', at(`../demo/hound/${name}.mp4`)]);
}));
await browser.close();
rmSync(dir, { recursive: true });
console.log(every > 1 ? 'the scene draws' : 'films written to demo/hound');
