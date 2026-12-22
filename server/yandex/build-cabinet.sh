#!/usr/bin/env bash
# Node 24 build host, Node 22 function runtime.
set -eu
out=$(realpath "$1")
test ! -e "$out"
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp package*.json {auth,candidate,companions,files,handler,import-accounts,rehearsal,store,sync}.mjs "$tmp/"
if [[ ${2:-} == preview ]]; then
  cp preview-worker.mjs "$tmp/index.js"
  cp preview.html preview.mjs mail-budget.mjs "$tmp/"
else
  cp cabinet-worker.mjs "$tmp/index.js"
fi
sed -E "s|../../src/(yandex[A-Za-z]+).ts|./\\1.mjs|g" cabinet-check.mjs >"$tmp/cabinet-check.mjs"
for name in yandexAuth yandexCabinet yandexSync; do
  node --input-type=module -e 'import {stripTypeScriptTypes} from "node:module";import {readFileSync} from "node:fs";process.stdout.write(stripTypeScriptTypes(readFileSync(0,"utf8"),{mode:"transform"}))' <"../../src/$name.ts" >"$tmp/$name.mjs"
done
(cd "$tmp" && zip -q "$out" ./*)
