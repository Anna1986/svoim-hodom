"""Build the Windows bundle from repository sources, without credentials or deploy."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import zipfile

here = Path(__file__).resolve().parent
root = here.parents[1]
env = os.environ.copy()
env.setdefault("SOURCE_DATE_EPOCH", subprocess.check_output(
    ["git", "show", "-s", "--format=%ct", "HEAD"], cwd=root, text=True).strip())
subprocess.run(["npm.cmd" if os.name == "nt" else "npm", "run", "build:yandex"],
               cwd=root, env=env, check=True)

def archive(entries):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as z:
        for name, data in sorted(entries.items()):
            info = zipfile.ZipInfo(name, (2024, 1, 1, 0, 0, 0))
            info.external_attr = 0o100644 << 16
            info.create_system = 3
            z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return stream.getvalue()

def sha(data):
    return hashlib.sha256(data).hexdigest()

def source(path):
    return path.read_bytes().replace(b"\r\n", b"\n")

api = {p: source(here / p) for p in [
    "package.json", "package-lock.json", "auth.mjs", "seed.mjs", "import-accounts.mjs", "rehearsal.mjs", "companions.mjs", "files.mjs",
    "handler.mjs", "mail-budget.mjs", "postbox.mjs", "store.mjs", "sync.mjs", "test-service.mjs", "workspace.mjs", "events.mjs"]}
api["private-entry.mjs"] = source(here / "private-entry.mjs")
api["package.json"] = api["package.json"].replace(b'"type": "module"', b'"type": "commonjs"')
api["index.js"] = b"module.exports.handler = async (event, context) => (await import('./private-entry.mjs')).handler(event, context)\n"
site = root / "dist-yandex"
assets = {f.relative_to(site).as_posix(): f.read_bytes() for f in site.rglob("*") if f.is_file()}
if any(b".supabase.co" in data or b"sb_publishable_" in data for data in assets.values()):
    raise ValueError("Unexpected production dependency")
if any(p=='mail' or p.startswith('mail/') for p in assets) or "index.html" not in assets or "sw.js" not in assets:
    raise ValueError("Unexpected site")
files = {p: source(here / "windows" / p) for p in ["Deploy.ps1", "run.mjs", "cloud.mjs", "bridge.mjs", "START.txt"]}
files["WINDOWS.md"] = source(here / "WINDOWS.md")
files["api.zip"] = archive(api)
files["dist-yandex.zip"] = archive(assets)
size = len(files["api.zip"])
if size >= 3500000 or 4*((size+2)//3)+100000 >= 3500000 or len(files["dist-yandex.zip"]) > 20000000:
    raise ValueError("Bundle exceeds deployment limits")
files["manifest.json"] = json.dumps({
    "files": {p: sha(data) for p, data in files.items()},
    "assets": {p: sha(data) for p, data in sorted(assets.items())},
    "siteBytes": sum(map(len, assets.values())),
    "sourceDateEpoch": env["SOURCE_DATE_EPOCH"]
}, indent=2, sort_keys=True).encode()
files.update({"dist-yandex/"+k: v for k, v in assets.items()})
out = root / "build"
out.mkdir(exist_ok=True)
kit = archive(files)
for name, data in [("sh43-windows.zip", kit), ("api.zip", files["api.zip"]), ("dist-yandex.zip", files["dist-yandex.zip"])]:
    (out / name).write_bytes(data)
    print(name, len(data), sha(data))
