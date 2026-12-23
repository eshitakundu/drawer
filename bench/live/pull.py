import json,subprocess,sys,hashlib,os
def curl(*a): return subprocess.run(["curl","-sSL","-m","1500",*a],capture_output=True,check=True).stdout
repo,tag,out=sys.argv[1:4]
tok=json.loads(curl(f"https://auth.docker.io/token?service=registry.docker.io&scope=repository:{repo}:pull"))["token"]
H=["-H",f"Authorization: Bearer {tok}"]
m=json.loads(curl(*H,"-H","Accept: application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",f"https://registry-1.docker.io/v2/{repo}/manifests/{tag}"))
l=max(m["layers"],key=lambda x:x["size"]); print(repo,tag,l["mediaType"],l["size"],l["digest"],flush=True)
curl("-f",*H,"-o",out+".part",f"https://registry-1.docker.io/v2/{repo}/blobs/{l['digest']}")
h=hashlib.sha256()
with open(out+".part","rb") as f:
    while b:=f.read(1<<22): h.update(b)
assert "sha256:"+h.hexdigest()==l["digest"]
os.rename(out+".part",out); print("ok",out)
