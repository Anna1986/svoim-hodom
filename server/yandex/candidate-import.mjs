// Private operator library, deliberately excluded from the source export kit.
// The separately authorized adapter supplies an exclusive, empty destination,
// complete listings, serializable YDB transactions and create-only object writes.
import {isDeepStrictEqual as equal} from 'node:util'
import {stageSnapshot} from './stage.mjs'
import {prepareCandidate} from './candidate.mjs'
import {verifySource} from './source-archive.mjs'
import {digest} from './sync.mjs'

const check=value=>{if(!value)throw Error('RETURN_TO_CLOSED_TARGET')}
export async function restoreCandidate({path,password,approval},target){
  const {source,receipt}=await verifySource(path,password,approval.sha256)
  check(equal(receipt,approval.receipt)&&approval.action==='RESTORE_CLOSED_CANDIDATE')
  const rows=new Map(),objects=new Map()
  const memory=fn=>fn({get:(s,k)=>rows.get(s+':'+k)?.value,
    put:(scope,key,value)=>rows.set(scope+':'+key,{scope,key,value})})
  const bytes=(m,k,v)=>m==='GET'?objects.get(k):objects.set(k,Buffer.from(v))
  const {id}=await stageSnapshot(source,memory,bytes)
  check(id===receipt.snapshot)
  await prepareCandidate(id,memory,bytes,{uid:approval.admin,snapshot:id})
  const expectedRows=[...rows.keys()].sort(),expectedObjects=[...objects.keys()].sort()
  const checkTarget=async complete=>{
    const state=await target.inventory()
    check(state.private===true&&state.exclusive===true&&state.purpose==='production-candidate'&&
      /^[a-f0-9]{64}$/.test(state.binding)&&approval.binding===state.binding)
    for(const [actual,expected] of [[state.rows,expectedRows],[state.objects,expectedObjects]]){
      check(Array.isArray(actual)&&new Set(actual).size===actual.length&&actual.every(k=>expected.includes(k)))
      if(complete)check(equal([...actual].sort(),expected))
    }
    return state
  }
  const existing=await checkTarget(false)
  const ready='ready-candidates:'+id
  const sealed=existing.rows.includes(ready)
  // Never repair a ready namespace. Detect divergence before any new writes.
  if(sealed)await checkTarget(true)
  const compareRow=async key=>{
    const r=rows.get(key)
    check(equal(await target.store(tx=>tx.get(r.scope,r.key)),r.value))
  }
  const compareFile=async key=>check(digest(await target.get(key))===digest(objects.get(key)))
  for(const key of existing.objects)await compareFile(key)
  for(const key of existing.rows)await compareRow(key)
  if(!sealed){
    for(const [key,body] of objects){
      if(!existing.objects.includes(key))await target.create(key,Buffer.from(body))
      await compareFile(key)
    }
    const insert=key=>target.store(async tx=>{
      const r=rows.get(key)
      const prior=await tx.get(r.scope,r.key)
      if(prior===undefined)await tx.put(r.scope,r.key,r.value)
      else check(equal(prior,r.value))
    })
    for(const key of rows.keys())if(key!==ready){
      await insert(key)
      await compareRow(key)
    }
    const staged=await checkTarget(false)
    check(staged.rows.length===rows.size-1&&!staged.rows.includes(ready)&&staged.objects.length===objects.size)
    await insert(ready)
    await checkTarget(true)
    await compareRow(ready)
  }
  return {status:sealed?'unchanged':'closed',snapshot:id,rows:rows.size,objects:objects.size}
}
