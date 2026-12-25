// 000-035 calm: head up, breathing loop, blink at 021-024. 036-049 tilt: head goes down and the eye narrows (play backwards to go up).
// 050-085 watching: head down, eye narrowed, breathing loop. Also writes eye.json: the pupil centre per frame, as fractions of the frame.
// usage: node hound.mjs <path to opening/index.html> <out folder> [webp quality 0-1, default .62]   (needs playwright, see ../env.sh)
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [src,out,quality=.62]=process.argv.slice(2);
if(!src||!out)throw new Error('usage: node hound.mjs <path to opening/index.html> <out folder> [quality]');

// The landing build, with its camera, gaze and blink handed over to this script. Each target must exist exactly once.
let html=readFileSync(src,'utf8');
for(const [a,b] of [
 ['p<1){Ss.matrix.multiplyMatrices','p<1){window.__cam&&__cam(Ri,hi,Ql);Ss.matrix.multiplyMatrices'], // camera
 ['window.__errand={','window.__errand={an,'],
 ['qn.near=Et(.1,f*.25)','qn.near=.02'],
 ['yo=i=>{','yo=i=>{return 0;'],                         // no random gaze, so the loops close
 ['.1*ht(i*.6)','0'],
 ['ht(i*1.35)*1.9','ht(i*1.35)*.34'],                    // breath: full size is far too much this close
 ['.012*ht(i*1.15-.7)','.0022*ht(i*1.35-.7)'],
 ['i*.31+(c>0?0:.37)','i*.21486+(c>0?0:.37)'],           // one ear flick a loop
 ['_s(-(((e*.27+.35)%1-.5)**2)*5200)','(window.__bl||0)'],
 ['vo.uLook.value.set(','vo.uLook.value.set(window.__lk[0],window.__lk[1]),new Ze().set('],
]){const n=html.split(a).length-1;if(n!==1)throw new Error(`landing build changed: found ${n} times: ${a}`);html=html.replace(a,()=>b)}

const PERIOD=4.654,LOOP=36,TILT=14,blink={21:.45,22:1,23:.9,24:.4},shots=[];
for(let k=0;k<LOOP;k++)shots.push({time:k/LOOP*PERIOD,ay:-2.4,look:[.12,.05],bl:blink[k]||0});
for(let k=0;k<TILT;k++){let u=(k+1)/(TILT+1);u=u*u*(3-2*u);shots.push({time:k/LOOP*PERIOD,ay:-2.4-.75*u,look:[.12-.02*u,.05-.16*u],bl:.24*u})}
for(let k=0;k<LOOP;k++)shots.push({time:(TILT+k)%LOOP/LOOP*PERIOD,ay:-3.15,look:[.1,-.11],bl:.24});

const browser=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
const page=await browser.newPage({viewport:{width:1440,height:810}});
page.on('pageerror',e=>console.error('page error:',e.message));
await page.route('**/*',r=>r.request().url()==='http://hound.test/'?r.fulfill({body:html,contentType:'text/html'}):r.abort());
await page.addInitScript(()=>{window.__lk=[0,0]});
await page.goto('http://hound.test/#live');
await page.waitForFunction(()=>window.__errand,null,{timeout:60000});
await page.evaluate(()=>{ // camera fixed on where the eye sits in a middle pose
 const D=Math.PI/180,az=-74*D,el=-6*D,dist=.64,ex=.35,ey=.47,tan=Math.tan(15*D),asp=1440/810,dot=(m,n)=>m[0]*n[0]+m[1]*n[1]+m[2]*n[2];
 const f=[-Math.cos(el)*Math.cos(az),-Math.cos(el)*Math.sin(az),-Math.sin(el)],r=[-Math.sin(az),Math.cos(az),0],up=[r[1]*f[2]-r[2]*f[1],r[2]*f[0]-r[0]*f[2],r[0]*f[1]-r[1]*f[0]];
 window.__cam=(eyePos,target,q)=>{const H=tan*dist;if(window.__aim)window.__base=[q.x,q.y,q.z];const base=window.__base;if(!base)return;
  const t=[0,1,2].map(i=>base[i]-r[i]*(ex*2-1)*H*asp+up[i]*(ey*2-1)*H);
  target.set(...t);eyePos.set(...t.map((v,i)=>v-f[i]*dist));
  const d=[q.x-eyePos.x,q.y-eyePos.y,q.z-eyePos.z],z=dot(d,f);
  // + the landing's own view offset, measured at this step
  window.__eye=[.5+dot(d,r)/z/tan/asp/2+.085,.5-dot(d,up)/z/tan/2-.037]};
 // light falls off away from the page on the right; dark under the words and behind the request
 const w=1280,h=720,c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d',{willReadFrequently:true}),clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),light=new Float32Array(w*h);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){const X=i/w,Y=j/h;light[j*w+i]=clamp(1.22-.62*Math.hypot((X-.66)*1.78,Y-.6),.5,1.12)*(1-.93*Math.exp(-(((X-.16)/.27)**4+((Y-.93)/.27)**4)))*(1-clamp((X-.8)/.05,0,1)*clamp((.45-Y)/.1,0,1))}
 x.imageSmoothingQuality='high';
 window.__shot=(s,quality)=>{const E=__errand;E.an.x=E.an.tx=0;E.an.y=E.an.ty=s.ay;__lk=s.look;__bl=s.bl;E.set(.5,s.time,2.1);
  x.drawImage(document.querySelector('canvas'),0,0,w,h);const im=x.getImageData(0,0,w,h),p=im.data;
  for(let i=0;i<w*h;i++)for(let n=0;n<3;n++)p[i*4+n]=clamp((p[i*4+n]-9)*1.05,0,255)*light[i];
  x.putImageData(im,0,0);return [c.toDataURL('image/webp',quality).split(',')[1],__eye.map(v=>+v.toFixed(4))]}});
const shot=s=>page.evaluate(([s,q])=>__shot(s,q),[s,+quality]);
// aim the camera once, at the eye in the middle pose; it never moves again
await page.evaluate(()=>{window.__aim=true});
await shot({time:1,ay:-2.75,look:[0,0],bl:0});
await page.evaluate(()=>{window.__aim=false});
mkdirSync(out,{recursive:true});
const eyes=[];let bytes=0;
for(const [i,s] of shots.entries()){const [b64,eye]=await shot(s),buf=Buffer.from(b64,'base64');writeFileSync(`${out}/${String(i).padStart(3,'0')}.webp`,buf);bytes+=buf.length;eyes.push(eye)}
writeFileSync(`${out}/eye.json`,JSON.stringify(eyes));
console.log(`${shots.length} frames, ${(bytes/1e6).toFixed(2)} MB`);
}finally{await browser.close()}
