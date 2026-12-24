// Offline only. No database or network client. Accept an isolated snapshot.
import { importAccounts } from './import-accounts.mjs'
import { digest, sync } from './sync.mjs'
import { maxBytes } from './files.mjs'
import { transactional } from './store.mjs'
const check = ok => { if (!ok) throw Error('Inconsistent snapshot') }
const valid = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
export async function rehearse(records, confirmedOwners, files, identity, orders=[]) {
  const rows = new Map(), objects = new Map(), source = new Map()
  const key = (scope,id) => scope + ':' + id
  const store = transactional(run => run({
    get: (s,k) => rows.get(key(s,k)),
    write: (s,k,v) => v===undefined ? rows.delete(key(s,k)) : rows.set(key(s,k),v),
    range: (s,c,n) => [...rows].filter(([k]) => k.startsWith(s+':') && k>key(s,c))
      .sort(([a],[b])=>a.localeCompare(b)).slice(0,n).map(([k,v])=>[k.slice(s.length+1),v])
  }))
  const counts = {trips:0, trash:0, items:0, files:0, tombstones:0}
  for (const r of records) {
    check(valid(r.id) && valid(r.user_id) && !source.has(r.id) && typeof r.deleted==='boolean')
    source.set(r.id,r)
    check(['trip','item','attachment'].includes(r.kind))
    if (r.deleted) { counts.tombstones++; continue }
    check(confirmedOwners.has(r.user_id) && r.data?.id===r.id && valid(r.trip_id))
  }
  async function stage() {
    if (identity) {
      const {users, profiles} = identity
      check(users.length===confirmedOwners.size && profiles.length===users.length)
      check(new Set(profiles.map(p=>p.user_id)).size===users.length)
      check(users.every(u=>confirmedOwners.has(u.id)) && records.every(r=>confirmedOwners.has(r.user_id)))
      const result=await importAccounts(store,users)
      check(!result.deferred)
      for(const {user_id,name} of profiles){
        check(confirmedOwners.has(user_id) && (name===null || typeof name==='string'))
        await store(tx=>tx.put('profiles',user_id,{name}))
      }
    }
    for (const kind of ['trip','item','attachment']) for (const r of records) {
      if (r.kind!==kind) continue
      if (r.deleted) {
        await store(tx=>tx.put('migration-deletions/'+r.user_id,r.id,{kind,updated_at:r.updated_at}))
        continue
      }
      const t=source.get(r.trip_id)
      check(t?.kind==='trip' && !t.deleted && t.user_id===r.user_id)
      if (kind==='trip') check(t.id===r.id)
      if (kind==='item') check(r.data.tripId===t.id)
      if (kind!=='attachment') {
        const op={key:digest('import/'+r.id),id:r.id,kind,deleted:false,base:0,data:r.data}
        const order=kind==='trip'&&orders.find(o=>o.trip_id===r.id)
        if(order)check(order.id===r.data.planningOrderId&&order.planner_id===r.user_id&&r.data.planningDraft===!order.delivered_at)
        await store(tx=>sync(tx,r.user_id,{tripId:t.id,cursor:0,operations:[op]},
          order?{orderId:order.id,draft:!order.delivered_at}:null))
        continue
      }
      const item=source.get(r.data.ownerId)
      check(r.data.ownerType==='item' && item?.kind==='item' && !item.deleted &&
        item.trip_id===t.id && item.user_id===r.user_id && (r.item_id==null || r.item_id===item.id))
      const bytes=files.get(r.user_id+'/'+r.id)
      check(Buffer.isBuffer(bytes) && bytes.length>0 && bytes.length<=maxBytes && bytes.length===r.data.size)
      const hash=digest(bytes), objectKey=digest(JSON.stringify([t.id,item.id,r.id,hash]))
      objects.set(objectKey,Buffer.from(bytes))
      await store(tx=>tx.put('files/'+t.id+'/'+item.id,r.id,{key:objectKey,hash,size:bytes.length,metadata:r.data}))
    }
  }
  await stage()
  const first=JSON.stringify([...rows])
  await stage()
  check(first===JSON.stringify([...rows]) && files.size===objects.size)
  for(const r of records) {
    if(r.deleted) continue
    if(r.kind==='attachment') {
      const file=rows.get(key('files/'+r.trip_id+'/'+r.data.ownerId,r.id))
      check(objects.get(file.key).equals(files.get(r.user_id+'/'+r.id)))
      counts.files++
    } else {
      const row=rows.get(key('records/'+r.trip_id,r.id))
      check(JSON.stringify(row.data)===JSON.stringify(r.data))
      if(r.kind==='item') counts.items++
      else if(r.data.trashedAt!=null) counts.trash++
      else counts.trips++
    }
  }
  check(counts.files===objects.size)
  if (identity) return {counts,rows:[...rows],objects}
  return counts
}
