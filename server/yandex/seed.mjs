// Synthetic fixture only, initialized by private health. No public seed endpoint.
import {rehearse} from './rehearsal.mjs'
import {digest} from './sync.mjs'

export const owner='43000000-0000-4000-8000-000000000001'
export const trip='43000000-0000-4000-8000-000000000002'
export const item='43000000-0000-4000-8000-000000000003'
export const file='43000000-0000-4000-8000-000000000004'
const stamp='2026-01-01T00:00:00Z'
const createdAt=Date.parse(stamp)
const bytes=Buffer.from('SH-43 synthetic legacy attachment\n')
export async function seed(store,objects,email){
  const identity={users:[{id:owner,email,email_confirmed_at:stamp}],profiles:[{user_id:owner,name:'Тест SH-43'}]}
  const common={startDate:'',endDate:'',notes:'',createdAt,updatedAt:createdAt}
  const records=[
    ['trip',{...common,id:trip,title:'SH-43 · Возврат',destination:'Тест'}],
    ['item',{...common,id:item,tripId:trip,title:'Контроль SH-43',category:'voucher',place:'',startTime:'',endTime:''}],
    ['attachment',{id:file,ownerType:'item',ownerId:item,name:'SH43.txt',size:bytes.length,mime:'text/plain',createdAt}]
  ].map(([kind,data])=>({id:data.id,user_id:owner,trip_id:trip,kind,data,deleted:false,updated_at:createdAt}))
  const source=await rehearse(records,new Set([owner]),new Map([[owner+'/'+file,bytes]]),identity)
  const [[key]]=source.objects
  const mark=digest(JSON.stringify([email,key,records]))
  const state=async tx=>{
    const prior=await tx.get('deployment','seed')
    if(prior===mark)return true
    if(prior!==undefined)throw Error('Seed changed')
    for(const scope of ['accounts','trips','directory','profiles','import-owners','workspace-role'])
      if((await tx.after(scope,'',1)).length)throw Error('Nonempty target')
    return false
  }
  if(await store(state))return
  await objects('PUT',key,bytes)
  if(!(await objects('GET',key)).equals(bytes))throw Error('Seed object mismatch')
  await store(async tx=>{
    if(await state(tx))return
    for(const [k,v] of source.rows){
      const [scope,id]=k.split(':')
      if(await tx.get(scope,id)!==undefined)throw Error('Seed collision')
      await tx.put(scope,id,v)
    }
    await tx.put('directory',owner,{id:owner,email,created_at:new Date(createdAt).toISOString(),last_sign_in_at:null})
    await tx.put('deployment','seed',mark)
  })
}
