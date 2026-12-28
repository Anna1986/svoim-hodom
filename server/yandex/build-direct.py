"""Run from server/yandex with esbuild 0.25.12 after npm ci --ignore-scripts."""
import base64, gzip, hashlib, pathlib, subprocess, sys
payload = subprocess.check_output(['esbuild','direct-run.mjs','--bundle','--platform=node','--format=cjs','--minify'])
script = pathlib.Path('direct-template.ps1').read_text().replace('@PAYLOAD@',
    base64.b64encode(gzip.compress(payload,mtime=0)).decode()).replace('@HASH@',hashlib.sha256(payload).hexdigest())
out = pathlib.Path(sys.argv[1])
out.write_bytes(script.encode('ascii'))
print(hashlib.sha256(out.read_bytes()).hexdigest(),out.name)
