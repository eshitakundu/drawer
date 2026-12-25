// node opening/frames.mjs [part/of]   draws the frames for browsers without a graphics chip, from opening/index.html
import {createRequire} from 'node:module';import fs from 'node:fs';import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)('playwright');(async()=>{const out=fileURLToPath(new URL('./frames',import.meta.url));fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch({args:['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist']});const p=await b.newPage({viewport:{width:1440,height:810}});await p.goto(new URL('./index.html#live',import.meta.url).href);await p.waitForTimeout(3000);
// 000-108 is the story, 36 frames a scene. 200, 300 and 400 start the loops the scenes rest in, 48 frames of 1/12 s, the last nine dissolving back into the first.
const AT={2:[2,8.4],3:[0,4],4:[1,6.2]},all=[...Array(109).keys(),...[300,400,200].flatMap(b=>[...Array(48).keys()].map(i=>b+i))],[part,of]=(process.argv[2]??'0/1').split('/').map(Number);
let n=0;for(const i of all.filter((_,k)=>k%of===part)){const u=await p.evaluate(async([i,AT])=>{const c=document.querySelector('canvas'),o=window.__o??=Object.assign(document.createElement('canvas'),{width:1280,height:720}),x=o.getContext('2d');
const M=8,loop=AT[Math.floor(i/100)];for(let m=0;m<(loop?3:M);m++){const q=m/(M-1)-.5;x.globalAlpha=1/(m+1);if(loop){const k=i%100;__errand.set(loop[0],loop[1]+(k+m*.2)/12,2.1)}else{const s=Math.min(3,Math.max(0,(i+q*.62*Math.min(1,Math.min(i%36,36-i%36)/4))/36));__errand.set(s,s>2?4-3.6*(3-s):4+s*2.2,2.1)}x.drawImage(c,0,0,1280,720)}
if(loop&&i%100>38){__errand.set(loop[0],loop[1]+(i%100-48)/12,2.1);x.globalAlpha=(i%100-38)/10;x.drawImage(c,0,0,1280,720)}
return o.toDataURL('image/webp',.5)},[i,AT]);const d=Buffer.from(u.split(',')[1],'base64');n+=d.length;fs.writeFileSync(`${out}/${String(i).padStart(3,'0')}.webp`,d)}
console.log('frames',(n/1048576).toFixed(1)+' MB');await b.close()})()
