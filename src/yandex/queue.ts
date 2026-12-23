import Dexie, { type Table, type Transaction } from 'dexie'
import type { Attachment, Trip, Item, db as database } from '../db'
import type { accountClient } from '../yandexAuth'
import type { tripSync, Operation } from '../yandexSync'
import type { readCabinet } from '../yandexCabinet'
import type { SharedMap } from '../access'

type Job = { seq: number; key: string; tripId: string; deleted: boolean } & (
  { kind: 'trip'; data: Trip } | { kind: 'item'; data: Item } | { kind: 'attachment'; data: Attachment }
)
type Version = { id: string; revision: number }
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
    if (auth.session()?.token !== identity?.token) throw Object.assign(Error('Session changed'), {status:401})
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
  async function refreshAccess() {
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
        const role=roles.get(grant.id)
        if (role) {
          await grants.put({...grant,role})
          if (role==='viewer') denied.add(grant.id)
          continue
        }
        denied.add(grant.id)
        const items=await db.items.where('tripId').equals(grant.id).primaryKeys()
        await db.attachments.where('ownerId').anyOf(items).delete()
        await db.items.bulkDelete(items)
        await db.trips.delete(grant.id)
        await grants.put({...grant,role:'viewer'})
      }
    })
    return denied
  }
  async function run() {
    const denied=await refreshAccess()
    const blocked = new Set<string>()
    let failure: unknown
    for(const job of await queue.toArray()) {
      if (blocked.has(job.tripId)) continue
      try {
        check()
        if (denied.has(job.tripId)) throw forbidden()
        await push(job)
      } catch(error) {
        const status=(error as {status?:number}).status
        if (!status || ![400,403,409,413].includes(status)) throw error
        blocked.add(job.tripId)
        failure ??= error
      }
    }
    const snapshot=await read(auth,flush)
    await remoteWrite(async()=>{
      snapshot.checkSession()
      // A local edit during a slow read wins. Never clear a dirty trip.
      const dirty=new Set(await queue.orderBy('tripId').uniqueKeys())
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
  return {
    count:()=>queue.count(),
    async shared() {
      return Object.fromEntries((await grants.toArray()).map(({id,...grant})=>[id,grant]))
    },
    sync:()=>navigator.locks.request(db.name,run),
  }
}
