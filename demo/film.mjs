// node demo/film.mjs eye|ring   films the moving pictures on the demo page from opening/index.html: demo/<name>.mp4, and its first frame as <name>.webp. Needs ffmpeg and a graphics chip.
import {createRequire} from 'node:module';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {execFileSync} from 'node:child_process';
const {chromium}=createRequire(import.meta.url)('playwright'),name=process.argv[2];
// scene, first moment, window, crop (x y w h), size, quality
const [s,t0,win,crop,size,crf]={eye:[1,5.2,[1800,900],[420,200,1380,440],[1380,440],33],ring:[3,6,[1500,1000],[330,20,840,880],[560,586],28]}[name];
const FPS=24,LEN=120,FADE=24,dir=fs.mkdtempSync(path.join(os.tmpdir(),'film-')),b=await chromium.launch({args:['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist']}),p=await b.newPage({viewport:{width:win[0],height:win[1]}});
await p.goto(new URL('../opening/index.html#live',import.meta.url).href);await p.waitForFunction(()=>document.documentElement.classList.contains('ready'));
await p.evaluate(([s,t0])=>{for(let i=0;i<9;i++)__errand.set(s,t0-.4+i/24,2.1)},[s,t0]);
// The last second dissolves into the second before the first frame, so the end meets the start.
for(let i=0;i<LEN;i++){const u=await p.evaluate(([s,t0,i,crop,size,FPS,LEN,FADE])=>{const c=document.querySelector('canvas'),k=c.width/innerWidth,o=window.__o??=Object.assign(document.createElement('canvas'),{width:size[0],height:size[1]}),x=o.getContext('2d'),put=(t,a)=>{__errand.set(s,t,2.1);x.globalAlpha=a;x.drawImage(c,...crop.map(v=>v*k),0,0,...size)};x.imageSmoothingQuality='high';
put(t0+i/FPS,1);const f=(i-LEN+FADE)/FADE;if(f>0)put(t0+(i-LEN)/FPS,f*f*(3-2*f));return o.toDataURL('image/png')},[s,t0,i,crop,size,FPS,LEN,FADE]);fs.writeFileSync(path.join(dir,`${String(i).padStart(3,'0')}.png`),Buffer.from(u.split(',')[1],'base64'))}
await b.close();const out=e=>new URL(`./${name}.${e}`,import.meta.url).pathname.slice(process.platform==='win32'?1:0),ff=(...a)=>execFileSync('ffmpeg',['-v','error','-y',...a],{stdio:'inherit'});
ff('-framerate',FPS,'-i',path.join(dir,'%03d.png'),'-c:v','libx264','-preset','veryslow','-tune','animation','-crf',crf,'-pix_fmt','yuv420p','-movflags','+faststart',out('mp4'));ff('-i',path.join(dir,'000.png'),'-quality','74',out('webp'));
fs.rmSync(dir,{recursive:true});for(const e of['mp4','webp'])console.log(name,e,Math.round(fs.statSync(out(e)).size/1024),'KB');
