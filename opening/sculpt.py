# The hound: one smooth surface with bone weights, normals and soft shade -> dog.bin, dog.json. With lo: a rough copy. With sit: the same head on a sitting body -> sit.bin, sit.json
import numpy as np,json,sys
LO='lo' in sys.argv;SITS='sit' in sys.argv;OUT='lo' if LO else 'sit' if SITS else 'dog'
def surface(F,h):
    # surface nets: one point in every small cube the surface passes through, four of them joined round every crossed edge
    n=np.array(F.shape)-1;I=F<0;c=np.stack(np.meshgrid(*[[0,1]]*3,indexing='ij'),-1).reshape(-1,3);at=lambda A,o:A[o[0]:o[0]+n[0],o[1]:o[1]+n[1],o[2]:o[2]+n[2]]
    k=sum(at(I,o).astype(np.int8) for o in c);cell=(k>0)&(k<8);q=np.argwhere(cell);ID=np.full(n,-1);ID[cell]=np.arange(len(q));P=np.zeros((len(q),3));m=np.zeros(len(q))
    for a in c:
        for d in range(3):
            if a[d]:continue
            b=a.copy();b[d]=1;fa,fb=F[tuple((q+a).T)],F[tuple((q+b).T)];x=(fa<0)!=(fb<0);t=np.where(x,fa/np.where(x,fa-fb,1),0);P+=x[:,None]*(a+t[:,None]*(b-a));m+=x
    T=[]
    for d in range(3):
        e=np.eye(3,dtype=int);u,w=e[(d+1)%3],e[(d+2)%3];s=[slice(None)]*3;z=[slice(None)]*3;s[d]=slice(1,None);z[d]=slice(None,-1);A,B=I[tuple(z)],I[tuple(s)]
        for flip,X in((False,A&~B),(True,B&~A)):
            g=np.argwhere(X);Q=[ID[tuple((g-o).T)] for o in(0*u,u,u+w,w)];Q=Q[::-1] if flip else Q;T+=[np.stack([Q[0],Q[1],Q[2]],1),np.stack([Q[0],Q[2],Q[3]],1)]
    return (q+P/m[:,None])*h,np.concatenate(T)
def cap(p,a,b,ra,rb,sy=1.):
    p=p*[1,sy,1];a,b=np.array(a,float)*[1,sy,1],np.array(b,float)*[1,sy,1];ba=b-a;h=np.clip(((p-a)@ba)/(ba@ba),0,1)
    return (np.linalg.norm(p-a-h[...,None]*ba,axis=-1)-(ra+(rb-ra)*h))/max(1,sy**.5)
def ell(p,c,r,a=0.):
    q=p-np.array(c);x=q[...,0]*np.cos(a)-q[...,2]*np.sin(a);z=q[...,0]*np.sin(a)+q[...,2]*np.cos(a);q=np.stack([x,q[...,1],z],-1)
    r=np.array(r);k0=np.linalg.norm(q/r,axis=-1);k1=np.linalg.norm(q/r**2,axis=-1);return k0*(k0-1)/np.maximum(k1,1e-6)
def smin(a,b,k):h=np.clip(.5+.5*(b-a)/k,0,1);return b*(1-h)+a*h-k*h*(1-h)
def join(k,*f):
    o=f[0]
    for g in f[1:]:o=smin(o,g,k)
    return o
LEG={'fl':1,'fr':-1,'bl':1,'br':-1}
def parts(p):
    d={}
    d['body']=join(.24,ell(p,(.40,0,1.33),(.43,.225,.385),-.22),cap(p,(.30,0,1.42),(-.42,0,1.555),.255,.165),ell(p,(-.64,0,1.505),(.29,.185,.215),.25))
    d['neck']=join(.10,cap(p,(.56,0,1.56),(.86,0,1.92),.205,.135),cap(p,(.86,0,1.92),(1.03,0,2.15),.135,.112))
    sk=ell(p,(1.13,0,2.235),(.185,.128,.128),.12);mz=cap(p,(1.24,0,2.215),(1.665,0,2.085),.092,.050);jaw=cap(p,(1.20,0,2.135),(1.585,0,2.045),.060,.034)
    d['head']=join(.05,join(.07,sk,mz),jaw,ell(p,(1.10,.075,2.19),(.10,.055,.085)),ell(p,(1.10,-.075,2.19),(.10,.055,.085)))
    for n,s in(('earl',1),('earr',-1)):
        d[n]=join(.03,cap(p,(1.065,.080*s,2.30),(.985,.150*s,2.76),.082,.012,1.9),cap(p,(1.075,.082*s,2.27),(1.045,.110*s,2.46),.078,.060,1.7))
    for n,s in LEG.items():
        if n[0]=='f':
            d[n+'u']=join(.09,ell(p,(.49,.150*s,1.34),(.19,.10,.31),.18),cap(p,(.47,.155*s,1.16),(.385,.165*s,.985),.108,.080))
            d[n+'l']=join(.03,cap(p,(.385,.165*s,.985),(.485,.160*s,.43),.076,.046),ell(p,(.487,.160*s,.43),(.047,.047,.08)))
            d[n+'p']=join(.045,cap(p,(.487,.160*s,.43),(.520,.160*s,.10),.043,.043),ell(p,(.585,.162*s,.052),(.128,.070,.054)))
        else:
            d[n+'u']=join(.10,ell(p,(-.60,.125*s,1.33),(.225,.110,.30),-.28),cap(p,(-.55,.145*s,1.18),(-.41,.160*s,.965),.145,.076))
            d[n+'l']=join(.07,cap(p,(-.405,.160*s,.965),(-.830,.158*s,.505),.074,.042),cap(p,(-.40,.160*s,1.02),(-.70,.158*s,.65),.074,.045))
            d[n+'p']=join(.045,cap(p,(-.835,.158*s,.505),(-.785,.158*s,.10),.044,.040),ell(p,(-.725,.160*s,.052),(.122,.066,.052)))
    T=[(-.84,0,1.53),(-1.05,0,1.32),(-1.18,0,1.02),(-1.27,0,.72),(-1.42,0,.50)];r=[.060,.046,.034,.024,.013]
    U=lambda a,b,c:[tuple((np.array(a)*(1-u)**2+2*np.array(b)*u*(1-u)+np.array(c)*u*u)) for u in np.linspace(0,1,5)]
    seg=lambda i,q,ra,rb:np.minimum.reduce([cap(p,q[j],q[j+1],ra+(rb-ra)*j/4,ra+(rb-ra)*(j+1)/4) for j in range(4)])
    d['t0']=seg(0,U(T[0],(-1.0,0,1.47),T[1]),r[0],r[1]);d['t1']=seg(1,U(T[1],(-1.13,0,1.19),T[2]),r[1],r[2]);d['t2']=seg(2,U(T[2],(-1.245,0,.80),T[4]),r[2],r[4])
    return d
stand=parts
def sitting(p):
    d={k:v for k,v in stand(p).items() if k in('head','earl','earr')}
    d['body']=join(.22,ell(p,(.53,0,1.17),(.42,.205,.27),-1.02),cap(p,(.44,0,1.06),(.0,0,.50),.235,.20),ell(p,(-.08,0,.38),(.29,.23,.30),.2))
    d['neck']=join(.10,cap(p,(.66,0,1.50),(.88,0,1.86),.205,.135),cap(p,(.88,0,1.86),(1.03,0,2.15),.135,.112))
    for n,s in LEG.items():
        if n[0]=='f':
            d[n+'u']=join(.09,ell(p,(.63,.145*s,1.20),(.17,.095,.30),.12),cap(p,(.61,.150*s,1.04),(.585,.155*s,.84),.105,.076))
            d[n+'l']=join(.03,cap(p,(.585,.155*s,.84),(.665,.150*s,.36),.073,.046),ell(p,(.667,.150*s,.36),(.047,.047,.08)))
            d[n+'p']=join(.045,cap(p,(.667,.150*s,.36),(.695,.150*s,.10),.043,.043),ell(p,(.76,.152*s,.052),(.128,.070,.054)))
        else:
            d[n+'u']=join(.10,ell(p,(.08,.165*s,.46),(.34,.125,.27),-.45),cap(p,(.10,.18*s,.47),(.33,.205*s,.55),.15,.085))
            d[n+'l']=cap(p,(.33,.205*s,.55),(-.04,.215*s,.12),.080,.050)
            d[n+'p']=join(.045,cap(p,(-.04,.215*s,.085),(.30,.235*s,.060),.052,.044),ell(p,(.40,.240*s,.052),(.122,.066,.052)))
    T=[np.array(q) for q in((-.24,0,.24),(-.50,0,.045),(-.82,0,.055),(-1.12,0,.075))];r=[.060,.044,.034,.014]
    for i in range(3):d[f't{i}']=cap(p,T[i],T[i+1],r[i],r[i+1])
    return d
if SITS:parts=sitting
def field(p):
    d=parts(p);f=smin(smin(d['body'],d['neck'],.16),d['head'],.075)
    for n in LEG:f=smin(f,join(.055,d[n+'u'],d[n+'l'],d[n+'p']),.11)
    f=smin(f,np.minimum(np.minimum(d['t0'],d['t1']),d['t2']),.10);return smin(smin(f,d['earl'],.03),d['earr'],.03)
lo=np.array([-1.46,-.36,-.05]);hi=np.array([1.78,.36,2.80]);h=.030 if LO else .0155 if SITS else .0150
ax=[np.arange(lo[i],hi[i],h) for i in range(3)];F=np.empty([len(a) for a in ax],np.float32);Y,Z=np.meshgrid(ax[1],ax[2],indexing='ij')
for i in range(0,len(ax[0]),12):
    xs=ax[0][i:i+12];s=(len(xs),)+Y.shape;F[i:i+12]=field(np.stack([np.broadcast_to(xs[:,None,None],s),np.broadcast_to(Y,s),np.broadcast_to(Z,s)],-1))
v,f=surface(F,h);v=v+lo
D=parts(v);names=list(D);M=np.stack([D[n] for n in names],1);W=np.exp(-np.maximum(M,0)/.030);W/=W.sum(1,keepdims=True)
g=np.stack([field(v+np.eye(3)[i]*.004)-field(v-np.eye(3)[i]*.004) for i in range(3)],-1);nrm=g/np.linalg.norm(g,axis=1,keepdims=True)
ao=np.ones(len(v))
for s in(.05,.11,.2,.32):ao-=.21*np.clip(s-field(v+nrm*s),0,None)/s
ao=np.clip(ao,0,1)
ix=np.argsort(-W,1)[:,:4];w=np.take_along_axis(W,ix,1);w/=w.sum(1,keepdims=True);wq=np.round(w*255).astype(int);wq[:,0]+=255-wq.sum(1)
ff=f[:,::-1];t=v[ff[:300]];o=np.einsum('ij,ij->i',np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]),nrm[ff[:300,0]]).mean()
if o<0:ff=f
assert len(v)<65536,len(v)
S=2.9;open(OUT+'.bin','wb').write(b''.join([np.round(v/S*32767).astype('<i2').tobytes(),ff.astype('<u2').tobytes(),np.round(nrm*127).astype('i1').tobytes(),np.round(np.c_[ao,ao]*255).astype('u1').tobytes(),ix.astype('u1').tobytes(),wq.astype('u1').tobytes()]))
json.dump({'nv':len(v),'nf':len(ff),'scale':S,'bones':names},open(OUT+'.json','w'));print(len(v),len(ff),v.min(0),v.max(0))
