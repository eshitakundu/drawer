import * as T from 'three';
import bin from './dog.bin';import meta from './dog.json';import lobin from './lo.bin';import lometa from './lo.json';import sitbin from './sit.bin';import sitmeta from './sit.json';
const SITS=window.pose==='sit'; // the page says which body it wants before this runs
const {PI,sin,cos,min,max,abs,exp,tan,atan2,hypot}=Math,TAU=2*PI;
const still=matchMedia('(prefers-reduced-motion: reduce)').matches,live=location.hash.includes('live');
const canvas=document.querySelector('canvas'),root=document.documentElement;
let R;try{R=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'})}catch{root.classList.add('nogl');throw new Error('WebGL is off')}
// some software renderers do not own up to being slow, so ask for the name as well
const gl0=R.getContext(),drawnBy=gl0.getParameter(gl0.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??gl0.RENDERER);
const soft=!live&&(location.hash.includes('lite')||/swiftshader|llvmpipe|basic render/i.test(drawnBy)||!document.createElement('canvas').getContext('webgl2',{failIfMajorPerformanceCaveat:true}));
const sc=new T.Scene,cam=new T.PerspectiveCamera(30,1,.1,80);cam.up.set(0,0,1);
const V=(x,y,z)=>new T.Vector3(x,y,z),ss=x=>{x=min(1,max(0,x));return x*x*x*(x*(6*x-15)+10)};
// one small smoke texture, made once, feeds the haze, the water and the iris
const smoke=(()=>{const n=soft?1:256,rnd=(a,b,k)=>{const x=sin(a*127.1+b*311.7+k*74.7)*43758.5453;return x-Math.floor(x)},d=new Uint8Array(n*n*4);
 const layer=(x,y,f,k)=>{const u=x/n*f,v=y/n*f,i=u|0,j=v|0,a=u-i,b=v-j,s=a*a*(3-2*a),t=b*b*(3-2*b),g=(p,q)=>rnd(p%f,q%f,k);return(g(i,j)*(1-s)+g(i+1,j)*s)*(1-t)+(g(i,j+1)*(1-s)+g(i+1,j+1)*s)*t};
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)for(let c=0;c<4;c++){let v=0,a=.5,f=c<2?4:8;for(let o=0;o<5;o++){v+=a*layer(x,y,f,o*7+c*31);a*=.52;f*=2}d[(y*n+x)*4+c]=min(255,max(0,(v-.12)*1.25*255))}
 const t=new T.DataTexture(d,n,n);t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t})();
const PX={value:900};

const G={uT:{value:0},uSun:{value:1},uTex:{value:smoke}},EN=`uniform float uT,uSun;uniform sampler2D uTex;
vec3 film(vec3 c){return 1.-exp(-c*1.25);}float hand(vec2 p,float R,float w){float a=atan(p.y,p.x)/6.2831853,r=length(p),o=0.;for(int i=0;i<8;i++){float j=float(i),n=textureLod(uTex,vec2(a*2.+j*.137+uT*.010*(mod(j,2.)*2.-1.),j*.31),1.).r,m=textureLod(uTex,vec2(a*5.+j*.37-uT*.05*(mod(j,2.)*2.-1.),j*.17+.4),0.).g;
 float e=abs(r-R-(n-.5)*R*.075-(j-3.5)*R*.0042),th=R*(.0012+.0042*m*m);o+=smoothstep(th+w,max(th-w,0.),e)*smoothstep(.30,.62,textureLod(uTex,vec2(a*9.+j*.21,j*.43),0.).b+.12)*(.35+.65*m);}return min(o,1.6);}
float scr(vec2 p,float g,float w){float a=atan(p.y,p.x)/6.2831853,r=length(p),o=0.;for(int i=0;i<2;i++){float j=float(i),q=r*(15.+j*11.)+(textureLod(uTex,vec2(a*4.+j*.4,r*.10),1.).r-.5)*3.2,id=floor(q),f=abs(fract(q)-.5),n=textureLod(uTex,vec2(a*7.+id*.371+j*.2+uT*(.05+.09*fract(id*.618))*(mod(id,2.)*2.-1.),id*.173),0.).g,th=.46*smoothstep(.0,.42,g)*smoothstep(.44-.10*g,.66,n),aa=.03+w*(15.+j*11.);o+=smoothstep(th+aa,max(th-aa,0.),f)*step(.012,th)*(.45+.55*n);}return min(o,1.)*smoothstep(.2,.7,r);}
float dith(vec2 p){return (fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))))-.5)/300.;}
`,FULL='varying vec2 vP;void main(){vP=position.xy;gl_Position=vec4(position.xy,1.,1.);}',OUT='\n#include <colorspace_fragment>\n}';
// ---- the ring of light, its haze and the black water: rays in one flat pass
const skyU={...G,ro:{value:V(0,0,0)},cF:{value:V(0,0,0)},cR:{value:V(0,0,0)},cU:{value:V(0,0,0)},uV:{value:new T.Vector4},uPix:{value:.001},uWin:{value:0}};
const sky=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms:skyU,premultipliedAlpha:true,depthTest:false,depthWrite:false,vertexShader:FULL,fragmentShader:EN+`uniform vec3 ro,cF,cR,cU;uniform vec4 uV;uniform float uPix,uWin;varying vec2 vP;
vec3 wall(vec3 o,vec3 d,float soft){float t=(mix(1.5,-.6,uWin)-o.y)/d.y;vec2 p=(o+d*t).xz-vec2(.12,1.72);float r=length(p),e=abs(r-2.02),a=atan(p.y,p.x),k=.62+.38*sin(a-1.9),w=t*uPix+soft*.03;
 vec2 q=p*.085+vec2(uT*.0042,-uT*.0016);float f=texture2D(uTex,q+(texture2D(uTex,q*1.7).rg-.5)*.16).r*.7+texture2D(uTex,q*2.3-uT*.003).b*.3;f=smoothstep(.30,.80,f);
 float edge=smoothstep(6.6,1.4,length(p*vec2(.62,1.)))*smoothstep(-1.9,.5,p.y+.5*f)*(1.-uWin);
 float g=exp(-e*7.)*.30+(exp(-e*1.9)*.17*(.15+f)+exp(-r*.75)*.08*(.10+f))*edge;
 float ou=max(r-2.02,0.);vec2 sp=p*.105+vec2(uT*.004,-uT*.007);sp+=(textureLod(uTex,sp*1.6+uT*.002,0.).rg-.5)*.22;float smk=smoothstep(.40,.86,textureLod(uTex,sp,0.).r*.72+textureLod(uTex,sp*2.7-uT*.004,0.).b*.40);
	 float air=(smk*(exp(-ou*.62)*step(2.02,r)*.17+exp(-(2.02-min(r,2.02))*1.5)*step(r,2.02)*.05)+exp(-e*2.4)*.05)*k;
	 air+=exp(-abs(p.y+1.72)*2.3)*exp(-r*.34)*.30*smoothstep(.25,.8,textureLod(uTex,vec2(p.x*.09-uT*.006,p.y*.22+uT*.002),0.).r*.65+textureLod(uTex,vec2(p.x*.23+uT*.009,p.y*.4),0.).b*.45);
	 return vec3(.94,.95,.98)*(hand(p,2.02,w)*(.5+1.5*k)+air*(1.-uWin)+g*k*.10+scr(p,g*k*1.5,w)*(.10+1.5*g*k));}
void main(){vec2 n=vec2(vP.x+uV.x,vP.y+uV.y)*uV.zw;vec3 d=normalize(cF+cR*n.x+cU*n.y),c;
 float tf=d.z<0.?-ro.z/d.z:1e6,tw=(1.5-ro.y)/d.y,al=1.;
	 // as a window it lies over the hound: clear inside the ring, black outside
	 if(uWin>.5){float t=(-.6-ro.y)/d.y,e=length((ro+d*t).xz-vec2(.12,1.72))-2.02;al=smoothstep(-t*uPix,t*uPix,e);c=wall(ro,d,0.);}else
 if(tf<tw){vec2 h=(ro+d*tf).xy;float far=length(h-ro.xy);vec2 w=vec2(texture2D(uTex,h*vec2(.16,.30)+uT*.008).r,texture2D(uTex,h*vec2(.31,.62)-uT*.010).g)-.5;
  vec3 m=normalize(vec3(d.x+w.x*.055,d.y,-d.z+w.y*.050));vec3 b=vec3(0.);for(int i=-1;i<=1;i++)b+=wall(vec3(ro.xy,-ro.z),normalize(m+vec3(0.,0.,float(i)*.006)),1.);
  c=b/3.*mix(.15,.36,smoothstep(.35,.65,texture2D(uTex,h*.11).b))*smoothstep(30.,7.,far);}
 else c=wall(ro,d,0.);
 gl_FragColor=vec4(film(c*uSun)+dith(gl_FragCoord.xy),al);`+OUT}));sky.frustumCulled=false;sky.renderOrder=-10;sc.add(sky);
// the light behind the hound when it is seen through the ring
const glow=new T.Mesh(new T.PlaneGeometry(9,9).rotateX(PI/2),new T.ShaderMaterial({uniforms:G,side:2,depthTest:false,depthWrite:false,vertexShader:'varying vec2 vG;void main(){vec4 w=modelMatrix*vec4(position,1.);vG=w.xz;gl_Position=projectionMatrix*viewMatrix*w;}',fragmentShader:EN+`varying vec2 vG;
void main(){vec2 p=vG;float wet=step(p.y,0.);p.x+=wet*(texture2D(uTex,p*vec2(.2,1.3)+uT*.01).r-.5)*.8;p.y=abs(p.y);float r=length(p-vec2(.12,1.75)),f=texture2D(uTex,p*.11+vec2(uT*.005,-uT*.003)).r;
 vec2 q=p*.17+vec2(uT*.006,-uT*.009);q+=(textureLod(uTex,q*1.5-uT*.002,0.).rg-.5)*.26;float smk=smoothstep(.38,.86,textureLod(uTex,q,0.).r*.72+textureLod(uTex,q*2.6+uT*.004,0.).b*.40);
 gl_FragColor=vec4(film(vec3(.88,.93,1.)*(smk*exp(-r*.55)*.15+exp(-r*r*.45)*.045)*(.35+1.1*f)*mix(1.,.45,wet))+dith(gl_FragCoord.xy),1.);`+OUT}));glow.position.set(.12,1.2,1.72);glow.renderOrder=-10;glow.frustumCulled=false;sc.add(glow);
// ---- the hound
const BL=`float blood(vec3 p){return 0.;float n=sin(p.x*61.+p.z*37.+p.y*20.)*.45+sin(p.x*143.-p.z*190.+p.y*70.)*.38+sin(p.x*310.+p.z*260.-p.y*90.)*.30,h=(p.z-mix(2.145,2.08,clamp((p.x-1.4)*3.4,0.,1.)))/.07;return smoothstep(.34,.66,smoothstep(1.50,1.66,p.x)*.95-.55*abs(h+.45)-.10+n*.40)*.85*step(1.9,p.z)*step(1.36,p.x);}
`,N3=`float h3(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
`;
const load=(bin,{nv,nf,scale})=>{const buf=bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.byteLength);let at=0;const take=(K,n)=>{const a=new K(buf,at,n);at+=a.byteLength;return a};
 const q=take(Int16Array,nv*3),ix=take(Uint16Array,nf*3),nr=take(Int8Array,nv*3),co=take(Uint8Array,nv*2),si=take(Uint8Array,nv*4),sw=take(Uint8Array,nv*4),g=new T.BufferGeometry,B=(n,a,k,z)=>g.setAttribute(n,new T.BufferAttribute(a,k,z));
 B('position',Float32Array.from(q,x=>x/32767*scale),3);g.setIndex(new T.BufferAttribute(ix,1));B('normal',nr,3,true);B('coat',co,2,true);B('skinIndex',si,4);B('skinWeight',sw,4,true);return g};
const hi=SITS?load(sitbin,sitmeta):load(bin,meta),lo=load(lobin,lometa),BN=(SITS?sitmeta:meta).bones;
const bones=BN.map(()=>{const b=new T.Bone;b.matrixAutoUpdate=false;sc.add(b);return b}),I=new T.Matrix4,skel=new T.Skeleton(bones,bones.map(()=>I.clone())),B=Object.fromEntries(BN.map((n,i)=>[n,bones[i].matrix]));
const skin=o=>new T.ShaderMaterial({uniforms:{...G,uDim:{value:1},uWet:{value:0},...o},vertexShader:`#include <common>
#include <skinning_pars_vertex>
attribute vec2 coat;varying float vAo;varying vec3 vR,vN,vW;uniform float uWet,uT;
void main(){
#include <skinbase_vertex>
#include <beginnormal_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <skinning_vertex>
vAo=coat.x;vR=position;vec4 w=modelMatrix*vec4(transformed,1.);if(uWet>0.)w.x+=(sin(w.z*17.+uT*1.7)+.6*sin(w.z*41.-uT*2.3))*.012*min(1.,-w.z*1.4);
vW=w.xyz;vN=mat3(modelMatrix)*objectNormal;gl_Position=projectionMatrix*viewMatrix*w;}`,fragmentShader:EN+N3+BL+`uniform float uDim;varying float vAo;varying vec3 vR,vN,vW;
void main(){vec3 N=normalize(vN),E=normalize(cameraPosition-vW),K0=normalize(vec3(-.25,-.75,.55));
 for(int i=0;i<2;i++){vec3 g=vR*(i==0?vec3(130.,130.,64.):vec3(900.,1100.,2300.));float l=clamp(1.5-length(fwidth(g))*.9,0.,1.);if(l>0.)N=normalize(N+(vec3(n3(g),n3(g+31.7),n3(g+67.3))-.5)*(i==0?.08:.16)*l);}
 if(dot(N,E)<0.)N=normalize(N-E*dot(N,E)*1.02);float nv=max(dot(N,E),0.);vec3 r=reflect(-E,N),L=normalize(vec3(-.50,.80,.62)),L2=normalize(vec3(.70,.66,.55));
 float rim=pow(1.-nv,2.8)*smoothstep(-.25,.85,dot(N,L))*2.4+pow(1.-nv,3.2)*smoothstep(-.2,.9,dot(N,L2))*1.7;
 vec3 c=vec3(.0022)+vec3(.002)*max(dot(N,normalize(vec3(-.4,-.7,.6))),0.);
 c+=vec3(.90,.94,1.)*rim*uSun*vAo*.10;
 c+=vec3(.62,.68,.80)*smoothstep(.55,.98,dot(r,normalize(vec3(-.55,-.55,.63))))*.004*vAo+vec3(.62,.68,.80)*smoothstep(.80,.99,dot(r,normalize(vec3(.75,-.35,.55))))*.003*vAo;
 float bl=blood(vR);c=mix(c,vec3(.034,.0007,.0006)*(.35+1.2*max(dot(N,K0),0.))+vec3(.8,.05,.04)*rim*uSun*.09+vec3(1.,.42,.38)*pow(max(dot(r,K0),0.),30.)*.07,bl);
	 gl_FragColor=vec4(film(c*uDim)+dith(gl_FragCoord.xy),1.);`+OUT});
const put=(g,m,o)=>{const d=new T.SkinnedMesh(g,m);d.bindMode='detached';d.bind(skel,I);d.frustumCulled=false;d.renderOrder=o;sc.add(d);return d};
const body=put(hi,skin(),0),wet=put(lo,skin({uDim:{value:.34},uWet:{value:1}}),-5);wet.scale.z=-1;
// ---- its coat: single scratches that follow the body, each lit once at the root
const AX={body:[-1,0,-.12],neck:[-.62,0,-.78],head:[-1,0,.30],earl:[-.15,.12,1],earr:[-.15,-.12,1],t0:[-.7,0,-.7],t1:[-.4,0,-1],t2:[-.4,0,-1]};for(const l of['fl','fr','bl','br']){const f=l[0]=='f';AX[l+'u']=f?[-.25,0,-1]:[.35,0,-1];AX[l+'l']=f?[.12,0,-1]:[-.72,0,-.7];AX[l+'p']=f?[.15,0,-1]:[.12,0,-1]}
if(SITS)Object.assign(AX,{body:[-.62,0,-.78],neck:[-.5,0,-.86],t0:[-.8,0,-.6],t1:[-1,0,0],t2:[-1,0,.05]},...['fl','fr'].map(l=>({[l+'u']:[-.1,0,-1],[l+'l']:[.1,0,-1],[l+'p']:[.12,0,-1]})),...['bl','br'].map(l=>({[l+'u']:[-.45,0,-.9],[l+'l']:[-.65,0,-.75],[l+'p']:[1,0,-.1]})));
const HB=52000,HE=60000,uB={value:bones.map(()=>new T.Matrix4)},hairG=(()=>{const P=hi.attributes.position.array,M=hi.attributes.normal.array,I_=hi.index.array,SI=hi.attributes.skinIndex.array,SW=hi.attributes.skinWeight.array,CO=hi.attributes.coat.array,nf=I_.length/3;
 let sd=7;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647},near=[];for(let f=0;f<nf;f++){const a=I_[f*3]*3;if(P[a+1]<.04&&hypot(P[a]-1.285,P[a+1]+.105,P[a+2]-2.252)<.26)near.push(f)}
 const n=HB+HE,root=new Float32Array(n*4),nor=new Float32Array(n*4),flow=new Float32Array(n*4),bi=new Float32Array(n),d=V(0,0,0),m=V(0,0,0);
 for(let h=0;h<n;h++){const fine=h>=HB,f=fine?near[rnd()*near.length|0]:rnd()*nf|0;let u=rnd(),v=rnd();if(u+v>1){u=1-u;v=1-v}const a=I_[f*3],b=I_[f*3+1],c=I_[f*3+2],w=1-u-v,mix3=(A,k)=>A[a*3+k]*w+A[b*3+k]*u+A[c*3+k]*v;
  const x=mix3(P,0),y=mix3(P,1),z=mix3(P,2);m.set(mix3(M,0),mix3(M,1),mix3(M,2)).normalize();d.set(0,0,0);let best=0;for(let k=0;k<4;k++){const q=SW[a*4+k]/255,A=AX[BN[SI[a*4+k]]];d.x+=A[0]*q;d.y+=A[1]*q;d.z+=A[2]*q;if(SW[a*4+k]>SW[a*4+best])best=k}
  const wob=.55*sin(x*7+z*5)+.35*sin(z*13-x*9+y*8);d.x+=.22*wob;d.z+=.18*cos(x*8-z*6);d.addScaledVector(m,-d.dot(m)).normalize();const j=(rnd()-.5)*.45,e=V(0,0,0).crossVectors(m,d);d.addScaledVector(e,j).normalize();
  root.set([x,y,z,rnd()],h*4);nor.set([m.x,m.y,m.z,CO[a*2]/255],h*4);flow.set([d.x,d.y,d.z,fine?1:0],h*4);bi[h]=SI[a*4+best]}
 const g=new T.InstancedBufferGeometry;g.setAttribute('position',new T.BufferAttribute(new Float32Array([-1,0,0,1,0,0,-.8,.5,0,.8,.5,0,0,1,0]),3));g.setIndex([0,1,2,2,1,3,2,3,4]);for(const[k,a,z]of[['root',root,4],['nor',nor,4],['flow',flow,4],['bi',bi,1]])g.setAttribute(k,new T.InstancedBufferAttribute(a,z));return g})();
const hairU={...G,uB,uHP:{value:.001},uNear:{value:0},uLeft:{value:1},uFlip:{value:1},uE:{value:V(0,0,0)}},hair=(o,count,ord)=>{const g=hairG.clone();g.instanceCount=count;const m=new T.Mesh(g,new T.ShaderMaterial({uniforms:{...hairU,...o},side:2,vertexShader:`attribute vec4 root,nor,flow;attribute float bi;uniform mat4 uB[${BN.length}];uniform float uT,uSun,uHP,uNear,uFlip,uLeft;uniform vec3 uE;varying float vL,vE;
float blood(vec3 p){return 0.;float n=sin(p.x*61.+p.z*37.+p.y*20.)*.45+sin(p.x*143.-p.z*190.+p.y*70.)*.38+sin(p.x*310.+p.z*260.-p.y*90.)*.30,h=(p.z-mix(2.145,2.08,clamp((p.x-1.4)*3.4,0.,1.)))/.07;return smoothstep(.34,.66,smoothstep(1.50,1.66,p.x)*.95-.55*abs(h+.45)-.10+n*.40)*.85*step(1.9,p.z)*step(1.36,p.x);}
void main(){mat4 b=uB[int(bi+.5)];vec3 N=normalize(mat3(b)*nor.xyz),D=mat3(b)*flow.xyz,p=(b*vec4(root.xyz,1.)).xyz;float h=root.w,h2=fract(h*57.31),fine=flow.w;if(uFlip<0.){p.z=-p.z;N.z=-N.z;D.z=-D.z;p.x+=(sin(p.z*17.+uT*1.7)+.6*sin(p.z*41.-uT*2.3))*.012;}
 vec3 E=normalize(cameraPosition-p);float nv=dot(N,E),far=length(cameraPosition-p);vec3 Nl=uFlip<0.?vec3(N.xy,-N.z):N,L=normalize(vec3(-.50,.80,.62)),L2=normalize(vec3(.70,.66,.55)),K=normalize(vec3(-.45,-.62,.70)),K2=normalize(vec3(.75,-.45,.30));
 float rim=pow(1.-max(nv,0.),2.2)*(smoothstep(-.35,.8,dot(Nl,L))*1.5+smoothstep(-.3,.9,dot(Nl,L2))*1.2),key=pow(max(dot(Nl,K),0.),3.)*.62+pow(max(dot(Nl,K2),0.),5.)*.30;
 float l=(rim+key)*(.25+.75*nor.w)*uSun,cut=.06+.62*h2;float ey=exp(-length(p-uE)*62.)*(.75+.25*sin(uT*6.2831853/6.))*step(0.,uFlip),lit=smoothstep(cut*.75,cut*1.15,l),on=max(lit,max(ey*step(.55,h2),blood(root.xyz)*.7*step(.55,h2)*step(0.,uFlip)));ey*=1.-smoothstep(0.,.22,lit*l);
 float len=mix(.040+.055*h,.010+.020*h,fine)*(.55+.45*on),w=mix(.0021,.00050,fine)*(.6+.8*h2);w=clamp(w,uHP*far*mix(.42,.30,fine),uHP*far*mix(1.5,2.6,fine)*(.5+h2))*(.35+.65*on);len=min(len,uHP*far*mix(150.,210.,fine));
 float show=mix(1.-.0*uNear,uNear,fine);vec3 S=normalize(cross(D,E));vec3 q=p+N*.0035*(1.-.7*fine)+D*len*position.y+N*len*(.22*position.y-.16*position.y*position.y)+S*w*position.x;float wind=sin(p.x*3.1-uT*2.*6.2831853/6.+p.z*1.4)*.6+.4*sin(p.x*7.3-uT*3.*6.2831853/6.+h*6.28);wind*=1.-.55*uNear;q+=N*len*position.y*position.y*(.07+.20*wind)-D*len*position.y*.10*wind;
 float dead=(on<.02||nv<-.05||show<.02)?1.:0.;vL=on*(.16+1.15*min(l,1.2))*show*(.65+.7*h)*(.80+.42*smoothstep(-.3,1.,wind))*(.86+.95*exp(-pow((fract(p.x*.13+p.z*.09-uT/6.)-.5)*7.,2.)));vE=ey*show*(.25+.75*h)*.70;vL*=lit/max(on,.001);if(uFlip>0.){float bl=blood(root.xyz);vE=mix(vE,step(.55,h2)*(.08+.55*min(l,1.))*on*show*(.35+.6*h),bl);vL*=1.-.88*bl*step(.22,h);}vec4 C=projectionMatrix*viewMatrix*vec4(q,1.);vL*=mix(1.,smoothstep(-.62,.10,C.x/C.w)*.93+.07,uNear*uLeft);gl_Position=dead>.5?vec4(2.,2.,2.,1.):C;}`,
 fragmentShader:'uniform float uDim;varying float vL,vE;void main(){gl_FragColor=vec4(vec3(.94,.955,1.)*min(vL,1.15)*uDim+vec3(.72,.020,.018)*vE,1.);'+OUT}));m.frustumCulled=false;m.renderOrder=ord;sc.add(m);return m};
hair({uDim:{value:1}},HB+HE,1);hair({uDim:{value:.36},uFlip:{value:-1}},16000,-4);
// ---- mist round its legs, and dust hanging in the light
const mist=new T.Mesh(new T.PlaneGeometry(9,1.5).rotateX(PI/2),new T.ShaderMaterial({uniforms:G,side:2,transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending,vertexShader:'varying vec2 vG;void main(){vG=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:EN+`varying vec2 vG;
void main(){vec2 p=vG;float f=textureLod(uTex,vec2(p.x*.10+uT*.011,p.y*.24-uT*.003),0.).r*.6+textureLod(uTex,vec2(p.x*.27-uT*.008,p.y*.5+uT*.004),0.).b*.5;
 float o=smoothstep(.38,.85,f)*exp(-pow((p.y+.38)*3.4,2.))*exp(-p.x*p.x*.30)*.19;gl_FragColor=vec4(vec3(.86,.92,1.)*o*uSun+dith(gl_FragCoord.xy)*step(.002,o),1.);`+OUT}));mist.position.set(.12,-.5,.42);mist.renderOrder=2;sc.add(mist);
const ND=520,dustG=new T.BufferGeometry,dustU={...G,uHP:{value:.001}};{const a=new Float32Array(ND*3),h=(i,j)=>{const x=sin(i*71.3+j*19.7)*43758.5453;return x-Math.floor(x)};for(let i=0;i<ND;i++)a.set([h(i,1),h(i,2),h(i,3)],i*3);dustG.setAttribute('position',new T.BufferAttribute(a,3))}
const dust=new T.Points(dustG,new T.ShaderMaterial({uniforms:dustU,transparent:true,depthWrite:false,blending:T.AdditiveBlending,vertexShader:`uniform float uT,uHP,uSun;varying float vA;
void main(){vec3 k=position,p=vec3(k.x*8.-4.,k.y*9.-7.8,fract(k.z+uT*(.006+.008*k.x))*4.2);p.x+=.25*sin(uT*.21+k.z*40.);p.y+=.2*sin(uT*.17+k.x*50.);float far=length(cameraPosition-p),h=fract(k.x*91.7+k.y*37.1);
 float px=(.006+.016*h*h*h)/(uHP*far);gl_PointSize=clamp(px,1.6,26.);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 vA=uSun*(.35+.65*sin(uT*(.5+h)+h*50.))*exp(-length(p.xz-vec2(.12,1.72))*.42)*1.5*min(1.,px*px*.4)*mix(1.,.22,smoothstep(5.,22.,px))*smoothstep(.10,.5,far);}`,
 fragmentShader:'varying float vA;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(vec3(.92,.95,1.)*max(vA,0.)*smoothstep(1.,.25,r),1.);'+OUT}));dust.frustumCulled=false;dust.renderOrder=3.5;sc.add(dust);
// a drop gathers under the jaw now and then, and falls
const dropU={uT:G.uT,uHP:dustU.uHP,uJ:{value:V(0,0,0)}},drops=new T.Points(new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(new Float32Array([0,0,0]),3)),new T.ShaderMaterial({uniforms:dropU,vertexShader:`uniform float uT,uHP;uniform vec3 uJ;
void main(){float u=fract(uT*.13+.1),t=max(u-.45,0.)*7.6,z=uJ.z-.012*smoothstep(0.,.45,u)-2.4*t*t;vec3 p=vec3(uJ.x+position.x,uJ.y,z);gl_Position=z<0.?vec4(2.,2.,2.,1.):projectionMatrix*viewMatrix*vec4(p,1.);gl_PointSize=max(.020*smoothstep(0.,.4,u)/(uHP*length(cameraPosition-p)),1.5);}`,
 fragmentShader:'void main(){vec2 q=gl_PointCoord-.5;q.x*=1.7;if(length(q)>.5)discard;gl_FragColor=vec4(vec3(.42,.012,.010)+.3*smoothstep(.16,.0,length(q-vec2(-.12,.05))),1.);'+OUT}));drops.frustumCulled=false;drops.renderOrder=1.2;sc.add(drops);
// ---- the eye: drawn by formula, so it stays sharp however close you get
const EW=.037,eyeAt=V(1.285,-.105,2.252),eyeN=V(0,-1,0);{const p=hi.attributes.position,n=hi.attributes.normal;let b=9,j=0;for(let i=0;i<p.count;i++){const d=hypot(p.getX(i)-1.285,p.getY(i)+.11,p.getZ(i)-2.258);if(d<b){b=d;j=i}}eyeAt.set(p.getX(j),p.getY(j),p.getZ(j));eyeN.set(n.getX(j),n.getY(j),n.getZ(j)).normalize().lerp(V(.05,-1,.02),.45).normalize();eyeAt.addScaledVector(eyeN,.003)}
const eyeU={...G,uRim:{value:0},uOpen:{value:1},uLook:{value:new T.Vector2}},eyeM=new T.Mesh(new T.PlaneGeometry(3.6*EW,3.*EW),new T.ShaderMaterial({uniforms:eyeU,side:2,transparent:true,depthTest:false,depthWrite:false,premultipliedAlpha:false,vertexShader:'varying vec2 vE;void main(){vE=position.xy/'+EW+';gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:EN+`uniform float uOpen,uRim;uniform vec2 uLook;varying vec2 vE;
float fib(float a,float r){return textureLod(uTex,vec2(a*3.,r*.16),0.).r*.40+textureLod(uTex,vec2(a*9.,r*.22+.3),0.).g*.34+textureLod(uTex,vec2(a*23.,r*.30+.7),0.).b*.34;}
void main(){vec2 e=vE;float x=e.x,z=max(0.,1.-x*x);e.y-=.10*x;
 float up=.56*pow(z,.62)*uOpen*(1.+.10*x),dn=-.36*pow(z,.85),ax=max(fwidth(e.y),.0008);
 float in1=smoothstep(-ax,ax,up-e.y)*smoothstep(-ax,ax,e.y-dn)*step(abs(x),1.);
 vec2 c0=e-vec2(.03,.09)-uLook;float r=length(c0),a=atan(c0.y,c0.x)/6.2831853,R=.74,P=.20,ar=max(fwidth(r),.0008);
 // iris
 float u=clamp((r-P)/(R-P),0.,1.),f=fib(a,r*2.),f2=fib(a+.013,r*2.+.02);float cutl=textureLod(uTex,vec2(a*31.,r*.10),0.).r*.5+textureLod(uTex,vec2(a*57.,r*.16+.5),0.).g*.5;float ridge=smoothstep(.40,.60,f)*smoothstep(.40,.54,cutl)*1.25+.7*smoothstep(.54,.66,f2)*(1.-u);
 vec3 ir=mix(vec3(.30,.34,.41),vec3(.80,.87,.97),ridge*.8)*(.16+1.25*ridge);
 ir*=mix(1.25,.42,smoothstep(.10,.80,u))*(1.-.92*smoothstep(.74,1.,u));ir+=vec3(.85,.92,1.)*exp(-pow((u-.20+.06*(f-.5))*9.,2.))*.30*(.4+f);
 ir*=.45+.95*smoothstep(-.5,.45,dot(normalize(c0+1e-5),vec2(.35,-.94))*u);
 ir*=smoothstep(P-ar,P+ar+.012,r+.012*(f-.5));
 // the red behind the eye already shows at the edge of the iris, and closes in on the pupil as you go through
 float sp=u+.35*(f-.5)+.95*uRim;
 ir=mix(mix(ir,vec3(1.75,.045,.040)*pow(dot(ir,vec3(.36)),1.25),smoothstep(.18,.62,sp)),vec3(.62,.012,.010)*pow(dot(ir,vec3(.42)),1.7),uRim);
 vec3 wh=vec3(.030,.032,.038)*(1.-.75*smoothstep(.45,1.05,abs(x)));vec3 c=mix(ir,wh,smoothstep(R-.02-ar,R+.025+ar,r));
 c*=smoothstep(-.02,.30,up-e.y)*.86+.14;c*=smoothstep(-.01,.12,e.y-dn)*.6+.4;
 // the ring, seen in the eye
 vec2 q=(e-vec2(-.20,.27)-uLook*.4)*vec2(1.,1.12);float rr=length(q),k=.6+.4*sin(atan(q.y,q.x)-1.9);c+=vec3(.95,.97,1.)*(smoothstep(.0075+ar,.0075-min(ar,.007),abs(rr-.125))*1.6+exp(-abs(rr-.125)*34.)*.22)*k*(1.-uRim);
 c+=vec3(.8,.86,1.)*exp(-pow((e.y-dn-.030)*46.,2.))*.55*smoothstep(.95,.2,abs(x-.1))*(.5+texture2D(uTex,vec2(x*.7,.2)).r);
 c+=vec3(.95,.97,1.)*hand(c0,P,ar)*(.35+1.2*uRim);
 // lids
 float dU=(e.y-up),dD=(dn-e.y),out1=max(max(dU,dD),(abs(x)-1.)*.6);
 vec3 lid=vec3(.004)+vec3(.75,.82,.95)*(exp(-pow((dU-.055)*24.,2.))*.30*smoothstep(1.,-.5,x)+exp(-pow((dD-.045)*30.,2.))*.12*smoothstep(-1.,.6,x))*z;
 lid+=vec3(.5,.56,.66)*exp(-pow((dU-.24)*9.,2.))*.035*z;
 float hatch=smoothstep(.42,.62,texture2D(uTex,vec2(x*1.1+e.y*.5,e.y*.10+x*.05)).r*.5+texture2D(uTex,vec2(x*2.3+e.y*1.1,e.y*.2)).g*.5);lid*=.2+2.1*hatch;float al=max(in1,smoothstep(.17,.02,out1));c=mix(lid,c,in1);
 gl_FragColor=vec4(film(c*(.35+.65*uSun))+dith(gl_FragCoord.xy),al);`+OUT}));eyeM.matrixAutoUpdate=false;eyeM.frustumCulled=false;eyeM.renderOrder=3;sc.add(eyeM);
const eyeRest=(()=>{const z=eyeN.clone(),x=V(1,0,-.18).addScaledVector(z,-V(1,0,-.18).dot(z)).normalize(),y=z.clone().cross(x);return new T.Matrix4().makeBasis(x,y,z).setPosition(eyeAt)})(),pupil=V(.03*EW,.093*EW,0).applyMatrix4(eyeRest);
// ---- inside: your request goes through the ring, everything else breaks on it
const inn=new T.Scene,icam=new T.PerspectiveCamera(30,1,.02,200);
const back=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms:{...G,uV:skyU.uV,ro:{value:V(0,0,6)},cF:{value:V(0,0,0)},cR:{value:V(0,0,0)},cU:{value:V(0,0,0)},uK:{value:1},uPix:skyU.uPix},transparent:true,depthTest:false,depthWrite:false,vertexShader:FULL,fragmentShader:EN+`uniform vec4 uV;uniform vec3 ro,cF,cR,cU;uniform float uK,uPix;varying vec2 vP;
void main(){vec2 n=vec2(vP.x+uV.x,vP.y+uV.y)*uV.zw;vec3 d=normalize(cF+cR*n.x+cU*n.y);float t=-ro.z/d.z,on=step(0.,t);t=max(t,0.);vec2 p=(ro+d*t).xy;float r=length(p),e=abs(r-1.5),a=atan(p.y,p.x),k=.62+.38*sin(a-1.9),w=t*uPix;
 vec2 q=p*.12+vec2(uT*.005,-uT*.003);float f=smoothstep(.3,.8,texture2D(uTex,q+(texture2D(uTex,q*1.9).rg-.5)*.2).r);
 vec3 c=on*vec3(.93,.95,1.)*(hand(p,1.5,w)*(.6+1.6*k)+(exp(-e*7.)*.03*k+scr(p*1.35,(exp(-e*5.)*.42+exp(-e*1.6)*.16)*k,w)*(.10+.8*exp(-e*3.)*k))*smoothstep(1.35,1.5,r));
 c+=on*vec3(1.,.07,.04)*(exp(-max(r-1.5,0.)*1.5)*step(1.5,r)*.10*(.10+1.3*f));
 float s=length(d.xy/d.z),w0=uPix*.16,S=log(s+.004),in1=on*smoothstep(1.52,1.40,r)+1.-on,A=atan(d.y,d.x)/6.2831853+.5,tu=0.;
	 for(int i=0;i<3;i++){float j=float(i),N=97.+j*74.,id=floor(A*N),f=abs(fract(A*N)-.5),h=fract(sin(id*12.9898+j*78.2)*43758.5453),l=textureLod(uTex,vec2(id*.137+j*.31,S*(.20+.12*h)+ro.z*(.05+.03*h)-uT*(.02+.03*h)+h),0.).g,th=.19*smoothstep(.50,.74,l),aa=.05+w0*N/max(s,.01);tu+=smoothstep(th+aa,max(th-aa,0.),f)*smoothstep(0.,.07,th)*(.35+.65*h);}
	 c+=vec3(.86,.92,1.)*in1*tu*.8*smoothstep(.02,.13,s)*exp(-s*3.);
	 c+=vec3(.9,.95,1.)*(exp(-s*60.)*1.1+exp(-s*20.)*.07);
 gl_FragColor=vec4(film(c)+dith(gl_FragCoord.xy),uK);`+OUT}));back.frustumCulled=false;back.renderOrder=-5;inn.add(back);
const NR=5200,NW=260,sg=new T.InstancedBufferGeometry;sg.setAttribute('position',new T.BufferAttribute(new Float32Array([0,-1,0,0,1,0,1,-1,0,1,1,0]),3));sg.setIndex([0,2,1,1,2,3]);sg.instanceCount=NR+NW;
{const a=new Float32Array((NR+NW)*4),b=new Float32Array(NR+NW),h=(i,j)=>{const x=sin(i*91.7+j*37.3)*43758.5453;return x-Math.floor(x)};for(let i=0;i<NR+NW;i++){for(let j=0;j<4;j++)a[i*4+j]=h(i,j+1);b[i]=i<NW?1:0}sg.setAttribute('k',new T.InstancedBufferAttribute(a,4));sg.setAttribute('mine',new T.InstancedBufferAttribute(b,1))}
const strU={...G,uFew:{value:0},uLeft:{value:1},uK:{value:1},uAsp:{value:1.6},uPx:{value:.002},uLoop:{value:4}},streaks=new T.Mesh(sg,new T.ShaderMaterial({uniforms:strU,transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending,vertexShader:`attribute vec4 k;attribute float mine;uniform float uT,uAsp,uPx,uLoop,uLeft,uFew;varying vec4 vC;varying float vS;
vec3 bad(float u){float a=k.x*6.2831853,ro=1.56+.55*k.y*k.y,h=.56,r0=1.6+3.6*k.z;vec2 d=vec2(cos(a),sin(a));float a2=a+(k.w-.5)*1.1;vec2 aim=vec2(cos(a2),sin(a2))*ro;
 if(u<h){float v=u/h;v=v*v*(.55+.45*v);return vec3(mix(d*r0*vec2(1.25,1.),aim,v),mix(9.,.02,v));}
 float v=(u-h)/(1.-h),o=1.-pow(1.-v,2.6);vec2 dir=normalize(aim+vec2(1e-4));return vec3(aim+dir*o*(.5+k.z*2.4)*(.35+.65*k.w)+vec2(-dir.y,dir.x)*o*(k.x-.5)*.7,.02+.55*k.w*sin(v*3.14159)*(1.-v));}
vec3 good(float u){float a=k.x*6.2831853+u*5.,r=.004+.055*k.y*k.y*(1.+.5*sin(u*9.+k.z*6.));vec3 p=vec3(0.,-.0,mix(9.,-34.,u));p.y-=1.3*smoothstep(2.,9.,p.z);p.x-=.8*smoothstep(2.,9.,p.z);return p+vec3(cos(a),sin(a),0.)*r;}
void main(){float spd=mine>.5?1.:(k.w<.6?1.:2.),u=fract(k.z*7.31+k.x*3.7+uT/uLoop*spd),len=mine>.5?.10:(u<.56?.040:.075),u2=max(u-len,0.);if(mine<.5&&u>.56)u2=max(u2,.5605);
 vec3 a=mine>.5?good(u):bad(u),b=mine>.5?good(u2):bad(u2);vec4 A=projectionMatrix*modelViewMatrix*vec4(a,1.),B=projectionMatrix*modelViewMatrix*vec4(b,1.);
 bool cut=A.w<.05||B.w<.05||(uFew>0.&&(mine>.5||k.w>uFew));vec2 sa=A.xy/A.w,sb=B.xy/B.w,dv=(sa-sb)*vec2(uAsp,1.);float L=max(length(dv),1e-5);vec2 n=vec2(-dv.y,dv.x)/L/vec2(uAsp,1.);vec4 P=position.x>.5?A:B;
 float w=uPx*clamp((mine>.5?.0075:.0058)/uPx/P.w*2.4,.6,mine>.5?3.:2.);P.xy+=n*position.y*w*P.w;gl_Position=cut?vec4(2.,2.,2.,1.):P;vS=position.y;
 float v=(u-.56)/.44,fade=mine>.5?smoothstep(0.,.08,u)*smoothstep(.62,.36,u):(u<.56?smoothstep(.02,.30,u):pow(1.-v,1.7)*1.25)*smoothstep(1.,.95,u);float hit=mine>.5?0.:exp(-abs(u-.565)*70.);
 vC=vec4(mine>.5?vec3(.95,.97,1.):mix(vec3(.92,.030,.028),vec3(1.,.30,.22),hit),fade*(mine>.5?.35+.65*position.x:position.x*position.x)*(mine>.5?.8:.55*(.25+.75*k.y)+hit*1.1));
 vC.a*=mix(1.,smoothstep(-.80,.05,P.x/P.w),uLeft);}`,
fragmentShader:'uniform float uK;varying vec4 vC;varying float vS;void main(){gl_FragColor=vec4(vC.rgb*vC.a*(1.-vS*vS)*uK,1.);'+OUT}));streaks.frustumCulled=false;inn.add(streaks);
// ---- motion
const m1=new T.Matrix4,m2=new T.Matrix4,eu=new T.Euler,v1=V(0,0,0);
const rot=(out,par,x,y,z,ry=0,rz=0,rx=0)=>{eu.set(rx,ry,rz,'ZYX');m1.makeRotationFromEuler(eu);m2.makeTranslation(-x,-y,-z);m1.multiply(m2);m2.makeTranslation(x,y,z);m1.premultiply(m2);return out.multiplyMatrices(par,m1)};
const LEG={bl:[1,0],fl:[1,.25],br:[-1,.5],fr:[-1,.75]},base=new T.Matrix4;
const P_={neck:0,head:0,turn:0,look:0,up:0,earl:0,earr:0,yaw:0,x:0,y:0};let phase=.9;const eye={x:0,y:0,tx:0,ty:0};
// quick looks with rests between them, the way an animal watches
const glance=u=>{const h=i=>{const x=sin(i*127.1)*43758.5453;return (x-Math.floor(x))*2-1},i=Math.floor(u),f=ss(min(1,(u-i)*4));return h(i)*(1-f)+h(i+1)*f};
function pose(t,dt,w,head){
 const p=phase,c=TAU/6,br=sin(t*c*2)*1.9,ex=P_.look,ey=P_.up;
 base.makeRotationZ(P_.yaw||0).setPosition(P_.x||0,P_.y||0,0);
 rot(B.body,base,0,0,1.4,w*.012*sin(2*p+.6)+.0035*br*(1-w),0,w*.014*sin(p));
 rot(B.neck,B.body,.60,0,1.62,P_.neck+.015*br+w*(.05+.035*sin(2*p-.6))-.04*ey,-.05*head+.10*ex);
 rot(B.head,B.neck,1.03,0,2.16,P_.head+.012*sin(t*c-.7)+w*.03*sin(2*p-1.2)-.10*ey+.03,P_.turn-.16*head+.26*ex,.05*ex);
 for(const[n,s]of[['earl',1],['earr',-1]]){const f=(s>0?P_.earl:P_.earr);rot(B[n],B.head,1.06,.08*s,2.30,.17*f+w*.02*sin(2*p),s*.12*f)}
 for(const n in LEG){const[s,o]=LEG[n],a=p+o*TAU,sw=max(0,cos(a)),f=n[0]=='f';
  if(f){rot(B[n+'u'],B.body,.50,.15*s,1.42,w*(-.27*sin(a)-.10*sw));rot(B[n+'l'],B[n+'u'],.385,.165*s,.985,w*(.55*sw**1.3));rot(B[n+'p'],B[n+'l'],.487,.16*s,.43,w*(.75*sw**1.2))}
  else{rot(B[n+'u'],B.body,-.62,.13*s,1.46,w*(-.25*sin(a)-.16*sw));rot(B[n+'l'],B[n+'u'],-.405,.16*s,.965,w*(.50*sw**1.2));rot(B[n+'p'],B[n+'l'],-.835,.158*s,.505,w*(-.18*sw+.05*sin(a)))}}
 rot(B.t0,B.body,-.84,0,1.53,.03*br,.16*sin(t*c)+w*.05*sin(p));rot(B.t1,B.t0,-1.05,0,1.32,.03*sin(t*c-.6),.20*sin(t*c-.7)+w*.07*sin(p-.7));rot(B.t2,B.t1,-1.18,0,1.02,.04*sin(t*c-1.2),.26*sin(t*c-1.4)+w*.09*sin(p-1.4))}
// ---- page
const text=[...document.querySelectorAll('section')].map(e=>({e,l:[...e.querySelectorAll('.l>*')]})),bar=document.querySelector('.bar i'),cue=document.querySelector('.cue');
let W=0,H=0,pr=min(devicePixelRatio,1.5),target=0,s=0;
const N=3,ps=V(0,0,0),lk=V(0,0,0),pu=V(0,0,0),dir=V(0,-1,-.102).normalize(),home=V(.12,0,1.60),FT=tan(15*PI/180),LG=Math.log;
const scr=()=>{target=Math.round(N*min(1,max(0,scrollY/(root.scrollHeight-innerHeight))))};
// one scroll, one scene; the change then plays by itself
const go=dt=>{const d=target-s;k=dt*max(s+target>4?.45:.62,abs(d)*1.9-1.2);s=still||abs(d)<=k?target:s+Math.sign(d)*k};
let quiet=0,until=0,push=0,glide=0;addEventListener('wheel',e=>{if(e.ctrlKey||root.classList.contains('nogl'))return;e.preventDefault();const n=performance.now(),d=e.deltaY*(e.deltaMode?30:1);if(n-quiet>140){push=0;glide=0}
 // a trackpad keeps gliding after the fingers lift; fading deltas are not a new push
 const fading=glide&&(abs(d)<glide||abs(d)<20);quiet=n;if(glide)glide=abs(d);if(n<until||fading||(target-s)*Math.sign(d)>.12)return;push+=d;if(abs(push)<24)return;glide=abs(d);const i=min(N,max(0,target+Math.sign(push)));push=0;until=n+950;if(i!==target)scrollTo({top:i*innerHeight,behavior:'instant'})},{passive:false});
function size(){W=innerWidth;H=innerHeight;if(!soft){R.setPixelRatio(pr);R.setSize(W,H,false)}scr()}
addEventListener('scroll',scr,{passive:true});addEventListener('resize',size);size();s=target;
if(!still&&matchMedia('(pointer:fine)').matches)addEventListener('pointermove',e=>{eye.tx=e.clientX/W-.5;eye.ty=e.clientY/H-.5},{passive:true});
let intro=0,t=0,last=0,slow=0,avg=.016,was=0,capped=false;const top=pr,res=v=>{pr=v;R.setPixelRatio(pr);R.setSize(W,H,false)};
function words(io){for(let i=0;i<text.length;i++){const d=s-i,{e,l}=text[i],on=abs(d)<.62;if(e.on!==on){e.on=on;e.style.visibility=on?'visible':'hidden'}if(!on)continue;
 for(let j=0;j<l.length;j++){const n=l.length>1?j/(l.length-1):0,a=d<0?ss((-d-.10)/.36+(n*.14-.10)*(d<-.10)):ss((d-.12)/.34-n*.10*(d>.12)),u=i==0&&d<0?0:a,y=l[j].style,o=(1-u).toFixed(3);
  if(l[j].o===o)continue;l[j].o=o;y.transform=still||!u?'none':`translate3d(0,${((d<0||io<1?1:-1)*u*30).toFixed(1)}px,0)`;y.opacity=o}}
 bar.style.transform=`scaleX(${(s/N).toFixed(4)})`;cue.style.opacity=(max(0,1-s*5)*ss(io*2.2-1.2)).toFixed(2)}
// ---- one circle all the way: the ring behind the hound, the edge of its pupil, the gate inside. The last scroll goes on through the gate, and the light at the far end
// opens into the ring again, now a window with the hound in it, seen from its other side. The end is a full stop: the demo button stays put.
// The hound is the same on both sides, so its left side is its right side mirrored. The view turns over at s=2, while only the inside shows.
const side=out=>{skyU.uWin.value=out?1:0;sky.material.transparent=glow.visible=out;/* drawn after the hound, so what the fur hides costs nothing */sky.material.depthTest=!out;sky.renderOrder=out?4:1.5;body.material.side=wet.material.side=out?T.BackSide:T.FrontSide};
const PR=.20*EW,RC=V(.12,1.5,1.72),K=1.5/2.02,inside=(k,few=0)=>{back.visible=!few;strU.uFew.value=few;icam.updateMatrixWorld();const b=back.material.uniforms,m=icam.matrixWorld.elements;b.ro.value.copy(icam.position);b.cR.value.set(m[0],m[1],m[2]);b.cU.value.set(m[4],m[5],m[6]);b.cF.value.set(-m[8],-m[9],-m[10]);b.uK.value=strU.uK.value=k};
function draw(io,tt,dt){
 const asp=W/H,narrow=min(1,max(0,(1.25-asp)/.75)),wide=1-narrow,out=s>2,q=ss((s-2.02)/.6),mid=ss((s-.10)/.8)*(1-q),sx=-.17*wide*mid,sy=.092*(1-mid)*wide+narrow*.15,Zi=6.2*(1+narrow*.75),d0=(out?13.1:10.6)*(1+narrow*.90),d2=PR*Zi/1.5,fx=out?-1:1;side(out);G.uT.value=tt;
 skyU.uV.value.set(2*sx,-2*sy,FT*asp,FT);skyU.uPix.value=2*FT/(H*R.getPixelRatio());
 const z1=ss((s-.03)/.94),z2=ss((s-1.04)/.90),over=out?1-ss((s-2.32)/.24):ss((s-1.48)/.42);let d;
 pose(tt,dt,0,0);pu.copy(pupil).applyMatrix4(B.head);hairU.uE.value.copy(pu);dropU.uJ.value.set(1.60,0,2.022).applyMatrix4(B.head);
 if(out){d=exp(LG(150)+(LG(d0)-LG(150))*ss((s-2.04)/.92));lk.copy(home);ps.set(home.x,-d,home.z-.102*d0)}
 else{d=exp(LG(d0)+(LG(.235)-LG(d0))*z1+(LG(d2)-LG(.235))*z2);
  // the aim slides from the hound to its pupil at the same rate as the zoom, so the path reads as one straight line
  lk.copy(home).sub(pu).multiplyScalar(max(0,(d-.235)/(d0-.235))).add(pu);ps.copy(dir).multiplyScalar(d*(1+.05*(1-ss(io)))).add(lk)}
 if(over<1){eyeM.matrix.multiplyMatrices(B.head,eyeRest);eyeM.matrixWorldNeedsUpdate=true;
  cam.near=out?d*.25:min(.1,d*.25);cam.far=out?d*4:80;cam.position.copy(ps);cam.lookAt(lk);cam.aspect=asp;cam.setViewOffset(W,H,sx*W,sy*H,W,H);cam.projectionMatrix.elements[0]*=fx;cam.updateMatrixWorld();
  bones.forEach((b,i)=>uB.value[i].copy(b.matrix));hairU.uHP.value=dustU.uHP.value=skyU.uPix.value;hairU.uLeft.value=wide;hairU.uNear.value=1-min(1,max(0,(d-.6)/1.6));
  skyU.ro.value.copy(ps);const m=cam.matrixWorld.elements;skyU.cR.value.set(m[0]*fx,m[1]*fx,m[2]*fx);skyU.cU.value.set(m[4],m[5],m[6]);skyU.cF.value.set(-m[8],-m[9],-m[10]);
  G.uSun.value=.02+.98*ss(io*1.3);const bl=exp(-(((tt*.27+.35)%1-.5)**2)*5200);eyeU.uOpen.value=1-.92*bl*(z2>0?0:1);eyeU.uRim.value=out?0:ss((s-1.05)/.55);eyeU.uLook.value.set((eye.x*.10+.085*glance(tt*.8))*(1-z2),(-eye.y*.07+.035*glance(tt*.8+90.))*(1-z2));
  R.render(sc,cam)}
 const few=1-ss((s-.02)/.3);if(over>0||few>0){icam.aspect=asp;icam.setViewOffset(W,H,sx*W,sy*H,W,H);
  if(few>0){icam.position.set((ps.x-RC.x)*K,(ps.z-RC.z)*K,(RC.y-ps.y)*K);icam.lookAt((lk.x-RC.x)*K,(lk.z-RC.z)*K,(RC.y-lk.y)*K)}else{const z=out?Zi-(Zi+8)*ss((s-2)/.7):d*1.5/PR;icam.position.set(0,0,z);icam.lookAt(0,0,z-1)}
  if(over>0)inside(over);else inside(few*ss(io*2-1),.075);strU.uAsp.value=asp;strU.uLeft.value=wide*(1-q);strU.uPx.value=1/(H*min(1.5,R.getPixelRatio()));R.autoClear=over===1;R.render(inn,icam);R.autoClear=true}}
function frame(now){
 const raw=min(.1,(now-last)/1000||.016),dt=min(.034,raw);last=now;t+=dt;
 go(dt);
 eye.x+=(eye.tx-eye.x)*(1-exp(-dt*2.4));eye.y+=(eye.ty-eye.y)*(1-exp(-dt*2.4));intro=min(1,intro+dt/1.1);
 const io=still?1:intro;draw(io,still?0:t,still?0:dt);words(io);
 // hold the frame rate: give up a little sharpness before smoothness, and take it back if it bought nothing
 if(t>2&&!capped){avg+=(raw-avg)*.08;if(raw>.0215){if(++slow>24){slow=0;if(was&&avg>was*.88){capped=true;res(top)}else if(pr>.8){was=avg;res(max(.8,pr*.86))}}}else slow=max(0,slow-.5)}}

sky.visible=glow.visible=mist.visible=dust.visible=drops.visible=wet.visible=false;sc.children.filter(m=>m.renderOrder===-4).forEach(m=>m.visible=false);

// t<0: walks in from the left, in profile, then turns a little to the front and stops at t=0. 0..6: stands and watches, a loop.
const bump=(t,a,b,e=.5)=>ss((t-a)/e)*(1-ss((t-b)/e)),SPEED=1.35,STRIDE=1.5,SLOW=1.2,FAR=6.6;
const dist=t=>{const u=-t;return u<=0?0:u<SLOW*2?SPEED*u*u/(4*SLOW):SPEED*(u-SLOW)};
const head=d=>.86*ss(d/3.2);
const place=d=>{let x=0,y=0;const n=60,h=d/n;for(let i=0;i<n;i++){const a=head((i+.5)*h);x-=cos(a)*h;y-=sin(a)*h}return[x,y,head(d)]};
window.film=(t,mask,W_=1440,H_=900)=>{R.setPixelRatio(1);R.setSize(W_,H_,false);const d=dist(t),w=ss(d/1.1),[x,y,yaw]=place(d),k=(t%6+6)%6,on=t>=0?1:0;
 Object.assign(P_,{x,y,yaw,neck:-.03*w,head:.05*w,turn:0,look:on*(-.95*bump(k,1.1,2.7,.55)+.35*bump(k,3.7,4.6,.4)),up:on*.5*bump(k,3.7,4.6,.4),earl:on*(exp(-(((k-.75)/.10)**2))+.9*exp(-(((k-4.9)/.09)**2))),earr:on*exp(-(((k-3.45)/.10)**2))});
 phase=2.1-d/STRIDE*TAU;G.uT.value=t;G.uSun.value=SUN;pose(t,0,w,0);
 pu.copy(pupil).applyMatrix4(B.head);hairU.uE.value.copy(pu);eyeM.matrix.multiplyMatrices(B.head,eyeRest);eyeM.matrixWorldNeedsUpdate=true;eyeU.uOpen.value=1-.95*on*(exp(-(((k-2.05)/.07)**2))+exp(-(((k-5.35)/.07)**2)));eyeU.uLook.value.set(P_.look*.12,0);
 const f=27.2;cam.fov=f;cam.aspect=W_/H_;cam.near=.05;cam.far=80;cam.position.set(4.6,-3.2,2.2);cam.lookAt(.55,0,1.78);cam.setViewOffset(W_,H_,-.238*W_,-.06*H_,W_,H_);cam.updateProjectionMatrix();cam.updateMatrixWorld();
 bones.forEach((b,i)=>uB.value[i].copy(b.matrix));hairU.uHP.value=2*tan(f*PI/360)/H_;hairU.uLeft.value=0;hairU.uNear.value=0;
 const go=c=>{R.setClearColor(c,1);R.clear();R.render(sc,cam);return R.domElement.toDataURL('image/png')};return mask?[go(0),go(0xffffff)]:[go(0x650106)]};const SUN=2.1;
// The second film: it looks away, hears something, turns its head to you and lowers it. t<0 the turn, 0..5 the stare, a loop.
window.held=(t,mask,W_=1440,H_=900)=>{R.setPixelRatio(1);R.setSize(W_,H_,false);const q=ss((t+1.1)/.75),low=ss((t+.8)/.8),k=(t%6+6)%6,on=t>=0?1:0;
 Object.assign(P_,{x:0,y:0,yaw:0,neck:-.05+.13*low,head:.02+.07*low,turn:-.92*q,look:-.35*q,up:0,earl:.5*exp(-(((t+1.35)/.12)**2))+on*.6*exp(-(((k-3.6)/.1)**2)),earr:.8*exp(-(((t+1.25)/.12)**2))});
 phase=2.1;G.uT.value=t;G.uSun.value=SUN;pose(t,0,0,0);pu.copy(pupil).applyMatrix4(B.head);hairU.uE.value.copy(pu);eyeM.matrix.multiplyMatrices(B.head,eyeRest);eyeM.matrixWorldNeedsUpdate=true;eyeU.uOpen.value=1-.95*on*exp(-(((k-2.4)/.07)**2));eyeU.uLook.value.set(0,0);
 const f=19.5;cam.fov=f;cam.aspect=W_/H_;cam.near=.05;cam.far=80;cam.position.set(1.7,-5.2,2.3);cam.lookAt(.75,0,2.0);cam.setViewOffset(W_,H_,.2*W_,0,W_,H_);cam.updateProjectionMatrix();cam.updateMatrixWorld();bones.forEach((b,i)=>uB.value[i].copy(b.matrix));hairU.uHP.value=2*tan(f*PI/360)/H_;hairU.uLeft.value=0;hairU.uNear.value=0;
 const go=c=>{R.setClearColor(c,1);R.clear();R.render(sc,cam);return R.domElement.toDataURL('image/png')};return mask?[go(0),go(0xffffff)]:[go(0xe5301f)]};

// Sitting has a body of its own (sculpt.py sit), so only the neck, head, ears and tail move.
function sit(t){const c=TAU/6,I0=base.identity();for(const n of BN)B[n].copy(I0);
 rot(B.neck,I0,.66,0,1.50,P_.neck+.010*sin(t*c*2),.10*P_.look);rot(B.head,B.neck,1.03,0,2.16,P_.head+.012*sin(t*c-.7),P_.turn+.26*P_.look,.05*P_.look);
 for(const[n,s]of[['earl',1],['earr',-1]]){const f=s>0?P_.earl:P_.earr;rot(B[n],B.head,1.06,.08*s,2.30,.17*f,s*.12*f)}
 rot(B.t1,B.t0,-.50,0,.05,0,.10*sin(t*c));rot(B.t2,B.t1,-.82,0,.05,0,.16*sin(t*c-.9))}
const sitting=(t,mask,W_,H_)=>{R.setPixelRatio(1);R.setSize(W_,H_,false);G.uT.value=t;G.uSun.value=SUN;sit(t);pu.copy(pupil).applyMatrix4(B.head);hairU.uE.value.copy(pu);eyeM.matrix.multiplyMatrices(B.head,eyeRest);eyeM.matrixWorldNeedsUpdate=true;
 const f=29;cam.fov=f;cam.aspect=W_/H_;cam.near=.05;cam.far=80;cam.position.set(2.8,-5.7,1.6);cam.lookAt(.1,0,1.385);cam.clearViewOffset();cam.updateProjectionMatrix();cam.updateMatrixWorld();
 bones.forEach((b,i)=>uB.value[i].copy(b.matrix));hairU.uHP.value=2*tan(f*PI/360)/H_;hairU.uLeft.value=0;hairU.uNear.value=0;
 const go=c=>{R.setClearColor(c,1);R.clear();R.render(sc,cam);return R.domElement.toDataURL('image/png')};return mask?[go(0),go(0xffffff)]:[go(0x0a0a0a)]};
// The third film: it sits and watches. 0..6, a loop.
window.sit=(t,mask,W_=1440,H_=900)=>{const k=(t%6+6)%6;
 Object.assign(P_,{neck:0,head:0,turn:-.10,look:-.95*bump(k,1.1,2.9,.6),earl:exp(-(((k-.75)/.10)**2)),earr:exp(-(((k-3.45)/.10)**2))});eyeU.uOpen.value=1-.95*(exp(-(((k-2.05)/.07)**2))+exp(-(((k-5.0)/.07)**2)));eyeU.uLook.value.set(P_.look*.12,0);return sitting(t,mask,W_,H_)};
// The fourth: sitting, it turns its head to you and stares. t<0 the turn, 0..6 the stare, a loop.
window.turn=(t,mask,W_=1440,H_=900)=>{const q=ss((t+.85)/.6),low=ss((t+.6)/.6),k=(t%6+6)%6,on=t>=0?1:0;
 Object.assign(P_,{neck:.05*low,head:.10*low,turn:-.10-.86*q,look:-.5*q,earl:.6*exp(-(((t+.75)/.1)**2))+on*.6*exp(-(((k-3.6)/.1)**2)),earr:.8*exp(-(((t+.65)/.1)**2))});eyeU.uOpen.value=1-.95*on*exp(-(((k-2.4)/.07)**2));eyeU.uLook.value.set(0,0);return sitting(t,mask,W_,H_)};

window.shot=(o)=>{const w=o.w||1600,h=o.h||1000;R.setPixelRatio(1);R.setSize(w,h,false);Object.assign(P_,{neck:0,head:0,turn:0},o.pose);G.uT.value=4;G.uSun.value=o.sun??1;phase=o.phase??2.1;pose(4,0,o.walk||0,0);
 pu.copy(pupil).applyMatrix4(B.head);hairU.uE.value.copy(pu);eyeM.matrix.multiplyMatrices(B.head,eyeRest);eyeM.matrixWorldNeedsUpdate=true;eyeU.uOpen.value=1;eyeU.uRim.value=o.rim||0;eyeU.uLook.value.set(o.lx||0,o.ly||0);
 cam.fov=o.fov||20;cam.aspect=w/h;cam.near=.05;cam.far=80;cam.clearViewOffset();cam.position.set(...o.cam);cam.lookAt(...o.at);cam.updateProjectionMatrix();cam.updateMatrixWorld();
 bones.forEach((b,i)=>uB.value[i].copy(b.matrix));const px=2*tan((o.fov||20)*PI/360)/h;hairU.uHP.value=px*(o.fine||1);hairU.uLeft.value=0;const d=cam.position.distanceTo(V(...o.at));hairU.uNear.value=1-min(1,max(0,(d*(o.fov||20)/30-.6)/1.6));
 const go=c=>{R.setClearColor(c,1);R.clear();R.render(sc,cam);return R.domElement.toDataURL('image/png')};return o.alpha?[go(0x000000),go(0xffffff)]:[go(o.bg??0x000000)]};window.ok=1;