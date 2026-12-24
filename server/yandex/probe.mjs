import {rehearse} from './rehearsal.mjs'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
export async function probe(store){
  const users=Array.from({length:6},(_,i)=>({id:randomUUID(),email:'probe'+i+'@example.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'}))
  const profiles=users.map(({id},i)=>({user_id:id,name:'Тест '+i}))
  const records=[], files=new Map()
  function add(kind,id,n,data){
    const user_id=users[n%6].id
    records.push({kind,id,user_id,trip_id:'t'+n,deleted:false,data:{id,...data}})
    return user_id
  }
  for(let i=0;i<10;i++)add('trip','t'+i,i,i>=8?{trashedAt:123}:{})
  for(let i=0;i<15;i++)add('item','i'+i,i%8,{tripId:'t'+(i%8)})
  for(let i=0;i<7;i++){
    const size=i?32:1296060
    const owner=add('attachment','f'+i,i,{size,ownerId:'i'+i,ownerType:'item',name:'test.bin'})
    files.set(owner+'/f'+i,Buffer.alloc(size,i))
  }
  for(let i=0;i<20;i++)records.push({kind:i===0?'trip':i<15?'item':'attachment',id:'d'+i,user_id:users[i%6].id,deleted:true,updated_at:101})
  const {counts,rows}=await rehearse(records,new Set(users.map(u=>u.id)),files,{users,profiles})
  const snapshot={counts,rows}
  const scope='diagnostic/migration-v1', key=randomUUID()
  try {
    await store(tx=>tx.put(scope,key,snapshot))
    const result=await store(tx=>tx.get(scope,key))
    if(!isDeepStrictEqual(result,snapshot))throw Error('MISMATCH')
  } finally {
    await store(tx=>tx.remove(scope,key))
    if(await store(tx=>tx.get(scope,key))!==undefined)throw Error('CLEANUP')
  }
  return {...counts,accounts:users.length,profiles:profiles.length}
}
