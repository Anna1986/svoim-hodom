// Synthetic, offline destination only. No DSN, caller-selected path or network.
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {encodeCopy,readCopy,projectionHash} from './return-dry-run.mjs'
import {digest} from './sync.mjs'

const ddl=`
CREATE TABLE identities(uid TEXT PRIMARY KEY, position INTEGER UNIQUE NOT NULL) STRICT;
CREATE TABLE profiles(uid TEXT PRIMARY KEY REFERENCES identities, payload TEXT NOT NULL) STRICT;
CREATE TABLE records(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES identities,
  trip TEXT, kind TEXT NOT NULL CHECK(kind IN ('trip','item','attachment')),
  deleted INTEGER NOT NULL CHECK(deleted IN (0,1)), payload TEXT NOT NULL,
  UNIQUE(id,owner)) STRICT;
CREATE TABLE trip_members(trip TEXT NOT NULL, owner TEXT NOT NULL, uid TEXT NOT NULL REFERENCES identities,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')), CHECK(owner<>uid),
  FOREIGN KEY(trip,owner) REFERENCES records(id,owner), PRIMARY KEY(trip,uid)) STRICT;
CREATE TABLE objects(path TEXT PRIMARY KEY, owner TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
  bytes BLOB NOT NULL, size INTEGER NOT NULL CHECK(size=length(bytes)), sha256 TEXT NOT NULL,
  FOREIGN KEY(id,owner) REFERENCES records(id,owner)) STRICT;
CREATE TABLE journals(uid TEXT NOT NULL REFERENCES identities, device TEXT NOT NULL,
  payload TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(uid,device)) STRICT;
CREATE TABLE jobs(key TEXT PRIMARY KEY, uid TEXT NOT NULL, device TEXT NOT NULL, seq INTEGER NOT NULL,
  payload TEXT NOT NULL, UNIQUE(uid,device,seq), FOREIGN KEY(uid,device) REFERENCES journals) STRICT;
CREATE TABLE receipt(id INTEGER PRIMARY KEY CHECK(id=1), sha256 TEXT NOT NULL) STRICT;`

function check(ok){if(!ok)throw Error('SQLITE_RETURN_MISMATCH')}
const layout={
  identities:['uid,position',x=>x.restored.users.map((id,i)=>[id,i])],
  profiles:['uid,payload',x=>x.restored.profiles.map(r=>[r.user_id,JSON.stringify(r)])],
  records:['id,owner,trip,kind,deleted,payload',x=>x.restored.records.map(r=>
    [r.id,r.user_id,r.trip_id??null,r.kind,Number(r.deleted),JSON.stringify(r)])],
  trip_members:['trip,owner,uid,role',x=>x.restored.trip_members.map(r=>[r.trip_id,r.owner_id,r.user_id,r.role])],
  objects:['path,owner,id,bytes,size,sha256',x=>x.restored.objects.map(o=>
    [o.path,...o.path.split('/'),Buffer.from(x.files.get(o.path)),o.size,o.sha256])],
  journals:['uid,device,payload,sha256',x=>x.recovery.map(({payload,sha256})=>
    [payload.uid,payload.device,JSON.stringify(payload),sha256])],
  jobs:['key,uid,device,seq,payload',x=>x.recovery.flatMap(({payload:p})=>
    p.jobs.map(j=>[j.key,p.uid,p.device,j.seq,JSON.stringify(j)]))],
  receipt:['id,sha256',x=>[[1,projectionHash(x.manifest)]]]
}
function verify(db,data){
  check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok')
  check(!db.prepare('PRAGMA foreign_key_check').all().length)
  const counts={}
  for(const [table,[columns,rows]] of Object.entries(layout)){
    const actual=db.prepare('SELECT '+columns+' FROM '+table+' ORDER BY rowid').all().map(r=>{
      if(table==='objects'){r.bytes=Buffer.from(r.bytes);check(digest(r.bytes)===r.sha256)}
      return Object.values(r)
    })
    check(isDeepStrictEqual(actual,rows(data)))
    counts[table]=actual.length
  }
  return counts
}

export function temporaryTarget(){
  const dir=mkdtempSync(join(tmpdir(),'sh43-synthetic-'))
  const path=join(dir,'destination.sqlite'),archive=join(dir,'return.json')
  return {
    path,
    export(plan){writeFileSync(archive,encodeCopy(plan),{flag:'wx',mode:0o600})},
    async restore(expected){
      const bytes=readFileSync(archive)
      await readCopy(bytes,expected)
      const data=JSON.parse(bytes.toString('utf8'))
      if(data.restored.workspace)throw Error('POSTGRES_REQUIRED')
      data.files=new Map(data.files.map(([key,content])=>[key,Buffer.from(content,'base64')]))
      const db=new DatabaseSync(path)
      let existing
      try{
        db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
        existing=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get()
        if(!existing){
          db.exec(ddl)
          for(const [table,[columns,rows]] of Object.entries(layout)){
            const insert=db.prepare('INSERT INTO '+table+' ('+columns+') VALUES ('+columns.split(',').map(()=>'?').join(',')+')')
            for(const values of rows(data))insert.run(...values)
          }
        }
        verify(db,data)
        db.exec('COMMIT')
      }finally{db.close()}
      const reader=new DatabaseSync(path,{readOnly:true})
      try{return {status:existing?'unchanged':'restored',counts:verify(reader,data)}}finally{reader.close()}
    },
    close(){rmSync(dir,{recursive:true,force:true})}
  }
}
