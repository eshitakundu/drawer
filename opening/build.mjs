// The opening page: cd opening && npm i && node build.mjs   writes opening/index.html
// main.js is the scene, shell.html the page around it, sculpt.py made the hound (dog.bin, lo.bin).
import { buildSync } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const read = (p, how) => readFileSync(new URL(p, import.meta.url), how);
const js = buildSync({ entryPoints: [new URL('./main.js', import.meta.url).pathname.replace(/^\/(?=\w:)/, '')], bundle: true, minify: true, format: 'iife', write: false, loader: { '.bin': 'binary' }, target: 'es2022', legalComments: 'eof' })
  .outputFiles[0].text.replaceAll('</script', '<\\/script');
const html = read('./shell.html', 'utf8')
  .replace('__FONT__', () => read('../demo/fonts/host-grotesk.woff2').toString('base64'))
  .replace('__JS__', () => js);
writeFileSync(new URL('./index.html', import.meta.url), html);
console.log(`opening/index.html written, ${Math.round(html.length / 1024)} KB`);
