// Offline only. A caller supplies frozen, paginated travel_sync and attachment
// inventories, a separately retained manifest, and pre-reviewed synthetic aliases.
// No credentials, database driver, host or production endpoint.
import {digest} from './sync.mjs'
import {projectionHash,reversePlan} from './return-dry-run.mjs'
import {isDeepStrictEqual as equal} from 'node:util'
const requireMatch=ok=>{if(!ok)throw Error('EXPORT_MISMATCH')}
async function scan(read,inventory,accept){
  const seen=new Set()
  let cursor=''
  for(;;){
    const {entries,next,revision}=await read(cursor)
    requireMatch(revision===inventory.revision&&Array.isArray(entries)&&entries.length<=100)
    for(const entry of entries){
      const key=await accept(entry)
      requireMatch(!seen.has(key)&&seen.size<inventory.count)
      seen.add(key)
    }
    if(next===null)break
    requireMatch(entries.length>0&&typeof next==='string'&&next>cursor)
    cursor=next
  }
  requireMatch(seen.size===inventory.count&&projectionHash([...seen].sort())===inventory.keys)
}
export async function exportFrozen(source,manifest,options){
  const rows=new Map(),objects=new Map()
  requireMatch(!!manifest.rows.revision&&manifest.rows.revision===manifest.objects.revision)
  await scan(source.rows,manifest.rows,({scope_id:s,row_id:k,payload})=>{
    requireMatch(typeof s==='string'&&s&&typeof k==='string'&&k&&!s.includes(':')&&!k.includes(':'))
    const key=s+':'+k
    // Authentication secrets must be removed by the source projection.
    const v=JSON.parse(payload)
    if(s==='accounts')requireMatch(Object.keys(v).every(f=>['uid','email','generation','pendingActivation'].includes(f)))
    if(s==='sessions'||s==='links')requireMatch(v===null)
    rows.set(key,v)
    return key
  })
  await scan(source.objects,manifest.objects,async({key,size})=>{
    requireMatch(/^[a-f0-9]{64}$/.test(key)&&size>0&&size<=1792*1024)
    const data=await source.read(key,manifest.objects.revision)
    requireMatch(Buffer.isBuffer(data)&&data.length===size&&digest(data)===manifest.digests[key])
    objects.set(key,Buffer.from(data))
    return key
  })
  requireMatch(equal([...objects.keys()].sort(),Object.keys(manifest.digests).sort()))
  requireMatch(projectionHash([...rows].sort(([a],[b])=>a<b?-1:a>b?1:0))===manifest.payload)
  requireMatch(projectionHash(options.journals)===manifest.journal)
  return reversePlan({...options,rows,objects})
}
