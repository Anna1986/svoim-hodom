// Operator only. No cloud destination, credentials, or plaintext files.
import {createCipheriv,createDecipheriv,randomBytes,scryptSync} from 'node:crypto'
import {open,link,unlink} from 'node:fs/promises'
import {isDeepStrictEqual as equal} from 'node:util'
import {sourceKeys} from './migration-source.mjs'
import {stageSnapshot} from './stage.mjs'
import {digest} from './sync.mjs'

const magic=Buffer.from('SH43-SOURCE-1\n')
const cap=50*1024*1024
const check=ok=>{if(!ok)throw Error('ARCHIVE_MISMATCH')}
const hash=value=>digest(JSON.stringify(value))
function derive(password,salt){
  check(typeof password==='string'&&password.length>=20&&password.length<=512&&!password.startsWith('sb_secret_'))
  return scryptSync(password,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024})
}

// Index encrypted rows by the SHA-256 of each source primary key.
// Includes deleted records, historical links (hashed token only), and every object.
function inventory(data){
  const {users,objects,records,profiles,history}=data
  check(data.format==='source-projection-v1'&&Object.keys(history).length===Object.keys(sourceKeys).length-2)
  const result={}
  const add=(name,rows,keys)=>{
    check(Array.isArray(rows))
    const index=new Map()
    for(const row of rows){
      const values=keys.map(k=>row[k])
      check(values.every(v=>v!=null))
      const key=hash(values)
      check(!index.has(key))
      index.set(key,hash(row))
    }
    result[name]=Object.fromEntries([...index].sort())
  }
  add('users',users,['id'])
  add('objects',objects,['path'])
  for(const [name,pk] of Object.entries(sourceKeys)){
    const rows=name==='records'?records:name==='profiles'?profiles:history[name]
    add(name,rows,pk.split(',').map(k=>k==='token'?'token_sha256':k))
  }
  return result
}

async function inspect(data,files){
  const archive=Buffer.from(JSON.stringify(data))
  check(!/"(?:password|access_token|refresh_token|encrypted_password|token|authorization|verifier|salt)"\s*:/i.test(archive.toString()))
  const index=inventory(data)
  check(files.size===data.objects.length)
  let bytes=0
  for(const meta of data.objects){
    const body=files.get(meta.path)
    check(Buffer.isBuffer(body)&&body.length===meta.size&&digest(body)===meta.sha256)
    bytes+=body.length
  }
  const historyCounts=Object.fromEntries(Object.entries(data.history).map(([name,rows])=>[name,rows.length]))
  const source={users:data.users,profiles:data.profiles,records:data.records,files,archive,
    trip_members:data.history.trip_members,historyCounts}
  // Stage from the canonical projection both times, never the original JSON property order.
  const rows=new Map(),objects=new Map()
  const store=fn=>fn({get:(s,k)=>rows.get(s+':'+k),put:(s,k,v)=>rows.set(s+':'+k,structuredClone(v))})
  const storage=(m,k,v)=>m==='GET'?objects.get(k):objects.set(k,Buffer.from(v))
  const {id,summary}=await stageSnapshot(source,store,storage)
  const counts={accounts:summary.accounts,profiles:summary.profiles,records:data.records.length,
    trips:summary.trips,trash:summary.trash,items:summary.items,archiveBytes:archive.length,
    largestFile:data.objects.reduce((n,o)=>Math.max(n,o.size),0),
    tombstones:summary.tombstones,files:summary.files,bytes,history:historyCounts}
  check(summary.trips+summary.trash+summary.items+summary.files+summary.tombstones===counts.records)
  return {source,index,receipt:{snapshot:id,projection:digest(archive),inventory:hash(index),counts}}
}

export async function verifySource(path,password,expected){
  const fd=await open(path,'r')
  let blob
  try{
    const stat=await fd.stat()
    check(stat.isFile()&&stat.size<=cap)
    blob=await fd.readFile()
  }finally{await fd.close()}
  check(digest(blob)===expected&&blob.subarray(0,magic.length).equals(magic))
  const offset=magic.length
  const key=derive(password,blob.subarray(offset,offset+16))
  try{
    const decipher=createDecipheriv('aes-256-gcm',key,blob.subarray(offset+16,offset+28))
    decipher.setAAD(magic)
    decipher.setAuthTag(blob.subarray(-16))
    const plain=Buffer.concat([decipher.update(blob.subarray(offset+28,-16)),decipher.final()])
    const {data,objects,index,receipt}=JSON.parse(plain)
    const files=new Map()
    for(const [path,value] of objects){
      const bytes=Buffer.from(value,'base64')
      check(bytes.toString('base64')===value&&!files.has(path))
      files.set(path,bytes)
    }
    const loaded=await inspect(data,files)
    check(equal(index,loaded.index)&&equal(receipt,loaded.receipt))
    return loaded
  }finally{key.fill(0)}
}

export async function sealSource(snapshot,path,password){
  const data=JSON.parse(snapshot.archive)
  const {index,receipt,source}=await inspect(data,snapshot.files)
  check(source.archive.equals(snapshot.archive)&&equal(source.users,snapshot.users)&&
    equal(source.records,snapshot.records)&&equal(source.profiles,snapshot.profiles)&&equal(source.historyCounts,snapshot.historyCounts))
  const objects=[...snapshot.files].map(([path,b])=>[path,b.toString('base64')])
  const salt=randomBytes(16),nonce=randomBytes(12),key=derive(password,salt)
  let blob
  try{
    const cipher=createCipheriv('aes-256-gcm',key,nonce)
    cipher.setAAD(magic)
    blob=Buffer.concat([magic,salt,nonce,cipher.update(JSON.stringify({data,objects,index,receipt})),cipher.final(),cipher.getAuthTag()])
    check(blob.length<=cap)
  }finally{key.fill(0)}
  const sha256=digest(blob),tmp=path+'.'+randomBytes(12).toString('hex')
  const fd=await open(tmp,'wx',0o600)
  try{
    try{await fd.writeFile(blob);await fd.sync()}finally{await fd.close()}
    const copy=await verifySource(tmp,password,sha256)
    check(equal(copy.receipt,receipt)&&equal(copy.source.files,snapshot.files))
    await link(tmp,path) // same local volume, no replacement
  }finally{await unlink(tmp)}
  return {sha256,...receipt}
}

export function delta(before,after){
  const result={}
  for(const [name,old] of Object.entries(before.index)){
    const current=after.index[name]
    result[name]={added:Object.keys(current).filter(k=>!old[k]).length,
      changed:Object.keys(old).filter(k=>current[k]&&old[k]!==current[k]).length,
      removed:Object.keys(old).filter(k=>!current[k]).length}
  }
  return result
}
