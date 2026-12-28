import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'

test('reject untrusted DDL before loading a database and never echo file contents',()=>{
  const run=spawnSync(process.execPath,['tests/return-catalog.mjs','tests/return-target.sql'],{encoding:'utf8'})
  assert.equal(run.status,1)
  assert.equal(run.stdout,'')
  assert.equal(run.stderr.trim(),'UNTRUSTED_CATALOG')
})
