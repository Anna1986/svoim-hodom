"""Offline assembler after npm ci at root and server/yandex. esbuild 0.25.12 on PATH."""
import hashlib, io, json, os, pathlib, subprocess, sys, zipfile
here = pathlib.Path(__file__).resolve().parent
root = here.parents[1]
out = pathlib.Path(sys.argv[1]).resolve()
out.mkdir(exist_ok=True)
def sha(b):
    return hashlib.sha256(b).hexdigest()
def bundle(entry,*args):
    return subprocess.check_output(['esbuild',entry,'--platform=node','--format=cjs','--bundle','--minify',*args],cwd=here)
def zipped(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf,'w') as z:
        for k,v in sorted(files.items()):
            z.writestr(zipfile.ZipInfo(k,(2026,1,1,0,0,0)),v,compress_type=zipfile.ZIP_DEFLATED)
    return buf.getvalue()
site = out/'site'
env = dict(os.environ,SH43_GATEWAY='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net',
           SOURCE_DATE_EPOCH=subprocess.check_output(['git','show','-s','--format=%ct','HEAD'],cwd=root,text=True).strip())
subprocess.run(['node','node_modules/vite/bin/vite.js','build','--config','vite.live.config.ts','--outDir',str(site),'--emptyOutDir'],cwd=root,env=env,check=True)
data = {'site/'+p.relative_to(site).as_posix():p.read_bytes() for p in site.rglob('*') if p.is_file()}
assert data['site/index.html'].count(b'https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net')==2
assert all(b'.supabase.co' not in v for v in data.values())
data['api.zip']=zipped({'index.js':bundle('production.mjs')})
assert len(data['api.zip'])<3500000
import base64
(out/'SH43-Cloud.cjs').write_bytes(b'const EMBED_API="'+base64.b64encode(data['api.zip'])+b'";\n'+
    bundle('connect-run.mjs','--define:MANIFEST_HASH="'+sha(data['api.zip'])+'"'))
data['checksums.json']=json.dumps({k:sha(v) for k,v in sorted(data.items())}).encode()
data['connect.cjs']=bundle('connect-run.mjs','--define:MANIFEST_HASH="'+sha(data['checksums.json'])+'"')
data['Connect.ps1']=(here/'Connect.ps1').read_bytes().replace(b'@RUNNER@',sha(data['connect.cjs']).encode())
kit=zipped(data)
(out/'SH43-Connect.zip').write_bytes(kit)
print(sha(kit),len(kit),'API',len(data['api.zip']))
