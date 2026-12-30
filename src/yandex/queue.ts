import Dexie, { type Table, type Transaction } from 'dexie'
import type { Attachment, Trip, Item, db as database } from '../db'
import type { accountClient } from '../yandexAuth'
import type { tripSync, Operation } from '../yandexSync'
import type { readCabinet } from '../yandexCabinet'
import type { SharedMap } from '../access'

type Job = { seq: number; key: string; tripId: string; deleted: boolean } & (
  { kind: 'trip'; data: Trip } | { kind: 'item'; data: Item } | { kind: 'attachment'; data: Attachment }
)
type Version = { id: string; revision: number; conflict?: number; archive?: Job[] }
export type Review = {
  seq:number; keys:string[]; tripId:string; uid:string; owner:string
  revision:number; local:Record<string,unknown>|null; server:Record<string,unknown>|null
  canAccept:boolean
}
const stale = () => Object.assign(Error('Review again'),{status:409})
type Grant = SharedMap[string] & { id: string }
const versionKey = (trip: string, id: string) => JSON.stringify([trip, id])
const forbidden = () => Object.assign(Error('Access denied'), {status:403})

export function replica(db: typeof database, auth: ReturnType<typeof accountClient>,
  flush: ReturnType<typeof tripSync>, read: typeof readCabinet, changed: () => void) {
  const identity = auth.session()
  if (!identity) throw forbidden()
  const queue: Table<Job, number> = db.table('queue')
  const versions: Table<Version, string> = db.table('versions')
  const grants: Table<Grant, string> = db.table('grants')
  const remote = new WeakSet<IDBTransaction>()
  function check() {
    const current=auth.session()
    if (!current||current.uid!==identity?.uid||(identity.epoch?current.epoch!==identity.epoch:current.token!==identity.token)) throw Object.assign(Error('Session changed'), {status:401})
  }

  // WebKit private contexts can reject Blob structured clones in IndexedDB.
  // Convert before the hooks so both the journal and visible row store bytes.
  function materialize(file:Attachment) {
    if (!file) return file
    const mime=/^(application\/pdf|text\/plain|image\/(png|jpeg|webp|gif|avif))$/i.test(file.mime)
      ? file.mime : 'application/octet-stream'
    return {...file,mime,blob:new Blob([file.blob],{type:mime})}
  }
  db.attachments.hook('reading',materialize)
  // Include the journal even in implicit transactions from table.add/update.
  // Native requests participate in the same commit/rollback as the UI mutation.
  db.use({ stack:'dbcore', name:'yandex-journal', create(core) {
    return { ...core, table(name) {
      const table=core.table(name)
      if (name!=='attachments') return table
      return {...table, mutate(request) {
        if (request.type!=='add' && request.type!=='put') return table.mutate(request)
        return Dexie.waitFor(Promise.all(request.values.map(async file=>({
          ...file,blob:await file.blob.arrayBuffer(),
        })))).then(values=>table.mutate({...request,values}))
      }}
    }, transaction(stores, mode, options) {
      const names = mode === 'readwrite' ? [...new Set([...stores,'queue','items'])] : stores
      return core.transaction(names, mode, options)
    } }
  } })
  function enqueue(tx: Transaction, kind: Job['kind'], data: Item | Trip | Attachment, deleted: boolean) {
    const native = tx.idbtrans
    if (remote.has(native)) return
    const key = crypto.randomUUID()
    const add = (tripId: string) => native.objectStore('queue').add({ key, tripId, kind, data, deleted })
    if ('ownerId' in data) {
      const request = native.objectStore('items').get(data.ownerId)
      request.onsuccess = () => {
        if (!request.result || data.ownerType !== 'item') { native.abort(); return }
        add(request.result.tripId)
      }
    } else add('tripId' in data ? data.tripId : data.id)
    native.addEventListener('complete', changed, {once:true})
  }
  for (const kind of ['trip','item','attachment'] as const) {
    const table: Table<Trip|Item|Attachment,string> = db.table(kind+'s')
    table.hook('creating', (_, row, tx) => { enqueue(tx,kind,row,false) })
    table.hook('updating', (mods, _, row, tx) => {
      if (remote.has(tx.idbtrans)) return
      const next = structuredClone(row)
      for (const [path,value] of Object.entries(mods)) Dexie.setByKeyPath(next,path,value)
      enqueue(tx,kind,next,false)
    })
    table.hook('deleting', (_, row, tx) => { enqueue(tx,kind,row,true) })
  }

  // Freeze each payload until its receipt commits. Later edits retain their
  // own keys and pick up the acknowledged revision, including after reload.
  async function push(job: Job) {
    const {tripId, key, deleted, data, kind} = job
    const id = data.id
    const vk = versionKey(tripId,id)
    const base = (await versions.get(vk))?.revision ?? 0
    async function acknowledge(revision?: number) {
      await db.transaction('rw',queue,versions,async()=>{
        check()
        if ((await queue.get(job.seq))?.key !== key) throw Error('Stale receipt')
        if (revision) await versions.put({id:vk,revision})
        await versions.delete('conflict:'+key)
        await queue.delete(job.seq)
      })
    }
    if (kind === 'attachment') {
      if (deleted) await auth.detach(tripId,data.ownerId,id)
      else {
        const file=materialize(data)
        if (!file.blob.size || file.blob.size>1792*1024) throw Object.assign(Error('File size'),{status:413})
        const result=await auth.upload(tripId,data.ownerId,id,file.blob,file)
        if (result.fileId!==id || result.size!==file.blob.size) throw Error('Invalid upload receipt')
      }
      return acknowledge()
    }
    if (deleted && kind==='trip') throw forbidden()
    const op: Operation = deleted ? {key,base,id,kind:'item',deleted:true} :
      {key,base,id,kind,deleted:false,data:{...data}}
    await flush({tripId,cursor:base,operations:[op]},async(uid,page)=>{
      if (uid!==identity!.uid || page.role==='viewer') throw forbidden()
      await acknowledge(page.acknowledgements[0].revision)
    })
  }

  async function remoteWrite(run:()=>Promise<void>) {
    await db.transaction('rw',db.tables,async tx=>{
      remote.add(tx.idbtrans)
      check()
      await run()
      check()
    })
  }

  // Remove revoked trips before sending any queued data. Retain their journal
  // for recovery, never reclassify a former shared trip as our own.
  async function refreshAccess(forceDeny='') {
    const roles = new Map<string,Grant['role']>()
    let cursor=''
    do {
      const page=await auth.companions('shared',{cursor})
      for (const trip of page.trips) roles.set(trip.id,trip.role)
      if (page.next!==null && !(page.next>cursor)) throw Error('Invalid cursor')
      cursor=page.next
    } while(cursor)
    const denied = new Set<string>()
    await remoteWrite(async()=>{
      for(const grant of await grants.toArray()) {
        const role=grant.id===forceDeny?undefined:roles.get(grant.id)
        if (role) {
          await grants.put({...grant,role})
          if (role==='editor') continue
        }
        denied.add(grant.id)
        for(const job of await queue.where('tripId').equals(grant.id).toArray()){
          await versions.put({id:'held:'+job.key,revision:0})
        }
        const items=await db.items.where('tripId').equals(grant.id).primaryKeys()
        await db.attachments.where('ownerId').anyOf(items).delete()
        await db.items.bulkDelete(items)
        await db.trips.delete(grant.id)
        await grants.put({...grant,role:'viewer'})
      }
    })
    return denied
  }
  let accessChecked=false
  async function run() {
    const denied=await refreshAccess()
    accessChecked=true
    const blocked = new Set<string>()
    let failure: unknown
    for(const job of await queue.toArray()) {
      if (blocked.has(job.tripId)) continue
      try {
        check()
        if (denied.has(job.tripId)) throw forbidden()
        if(await versions.get('held:'+job.key)){failure??=forbidden();continue}
        await push(job)
      } catch(error) {
        const status=(error as {status?:number}).status
        if (!status || ![400,403,409,413].includes(status)) throw error
        if(status===403&&!denied.has(job.tripId)&&await grants.get(job.tripId)){
          denied.add(job.tripId)
          await refreshAccess(job.tripId)
        }
        if(status===409 && job.kind!=='attachment'){
          await remoteWrite(async()=>{
            if((await queue.get(job.seq))?.key===job.key)
              await versions.put({id:'conflict:'+job.key,revision:0,conflict:job.seq})
          })
        }
        blocked.add(job.tripId)
        if(status===409 || !failure)failure=error
      }
    }
    const snapshot=await read(auth,flush)
    await remoteWrite(async()=>{
      snapshot.checkSession()
      // A local edit during a slow read wins. Never clear a dirty trip.
      const dirty=new Set<string>()
      for(const job of await queue.toArray())if(!await versions.get('held:'+job.key))dirty.add(job.tripId)
      // A denied journal remains isolated. Never let its dirty flag retain
      // stale shared rows or shadow the viewer's read-only copy.
      for(const id of denied)dirty.delete(id)
      const localItems=await db.items.toArray()
      const keep=new Map(localItems.filter(i=>dirty.has(i.tripId)).map(i=>[i.id,i.tripId]))
      await db.attachments.filter(a=>!keep.has(a.ownerId)).delete()
      await db.items.filter(i=>!dirty.has(i.tripId)).delete()
      await db.trips.filter(t=>!dirty.has(t.id)).delete()
      for(const [id,{row,tripId}] of snapshot.records) {
        if (dirty.has(tripId)) continue
        if (keep.has(id) || dirty.has(id)) throw Error('Record collision')
        await versions.put({id:versionKey(tripId,id),revision:row.revision})
        if (row.kind==='trip') await db.trips.add(row.data as unknown as Trip)
        else await db.items.add(row.data as unknown as Item)
      }
      for(const file of snapshot.attachments.values()) {
        if (!dirty.has(snapshot.records.get(file.ownerId)!.tripId)) await db.attachments.add(file)
      }
      for(const [id,grant] of Object.entries(snapshot.shared)) await grants.put({id,...grant})
    })
    if (failure) throw failure
    return snapshot.profile
  }
  // Read via sync with no operations. This includes tombstones and does not
  // advance the committed local revision. Never expose drafts before ACL checks.
  async function inspect(seq:number):Promise<Review>{
    check()
    const first=await queue.get(seq)
    if(!first || first.kind==='attachment' || !(await versions.get('conflict:'+first.key)))throw stale()
    const {tripId,data:{id}}=first
    if(await versions.get('held:'+first.key))throw forbidden()
    const grant=await grants.get(tripId)
    let cursor=0,more=true,revision=0,owner=''
    let server:Review['server']=null
    while(more){
      more=await flush({tripId,cursor,operations:[]},async(uid,page)=>{
        check()
        if(uid!==identity!.uid||page.owner!==(grant?.owner??uid)||
           page.role!==(grant?'editor':'owner'))throw forbidden()
        owner=page.owner
        for(const row of page.changes)if(row.id===id){
          if(revision||row.kind!==first.kind)throw stale()
          revision=row.revision
          server=row.deleted?null:row.data
        }
        cursor=page.cursor
      })
    }
    if(!revision)throw stale()
    const jobs=await queue.where('tripId').equals(tripId).toArray()
    const matching=jobs.filter(j=>j.kind===first.kind&&j.data.id===id)
    const last=matching.at(-1)
    if(!last || jobs[0]?.key!==first.key)throw stale()
    check()
    return {seq,keys:jobs.map(j=>j.key),uid:identity!.uid,tripId,owner,revision,server,
      local:last.deleted?null:{...last.data},
      canAccept:server!==null && !matching.some(j=>j.deleted)}
  }
  async function resolve(review:Review,choice:'local'|'server'){
    const current=await inspect(review.seq)
    if(JSON.stringify(current)!==JSON.stringify(review)||choice==='server'&&!current.canAccept)throw stale()
    await remoteWrite(async()=>{
      const jobs=await queue.where('tripId').equals(current.tripId).toArray()
      if(JSON.stringify(jobs.map(j=>j.key))!==JSON.stringify(current.keys))throw stale()
      const first=jobs[0]
      if(first.kind==='attachment'||first.seq!==review.seq)throw stale()
      const id=first.data.id
      const matching=jobs.filter(j=>j.kind===first.kind&&j.data.id===id)
      const revision=current.revision
      await versions.put({id:versionKey(current.tripId,id),revision})
      await versions.delete('conflict:'+first.key)
      if(choice==='local'){
        // Changed base means a different request. Never reuse the old key.
        await queue.update(first.seq,{key:crypto.randomUUID()})
      }else{
        // Keep a durable private copy even after explicit server selection.
        await versions.add({id:'archive:'+first.key,revision,archive:matching})
        await queue.bulkDelete(matching.map(j=>j.seq))
        if(first.kind==='trip')await db.trips.put(current.server as unknown as Trip)
        else await db.items.put(current.server as unknown as Item)
      }
    })
  }
  return {
    invalidateAccess:()=>{accessChecked=false},
    verified:()=>accessChecked,
    async review(){
      return navigator.locks.request(db.name,async()=>{
        for(const job of await queue.toArray()){
          if(!await versions.get('conflict:'+job.key))continue
          try{return await inspect(job.seq)}
          catch(error){if((error as {status?:number}).status!==403)throw error}
        }
        return null
      })
    },
    resolve:(review:Review,choice:'local'|'server')=>navigator.locks.request(db.name,()=>resolve(review,choice)),
    count:()=>queue.count(),
    async shared() {
      return Object.fromEntries((await grants.toArray()).map(({id,...grant})=>[id,grant]))
    },
    sync:()=>navigator.locks.request(db.name,run),
  }
}
