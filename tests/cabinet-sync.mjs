import {readCabinet} from '../src/yandexCabinet.ts'
// Isolated, multi-user sandbox. Local state is rebuilt on every page load.
export function cabinetSync(db, auth, flush) {
  const versions = new Map(), attachments = new Map(), retries = new Map()
  async function save(data,kind='trip',deleted=false) {
    const {id}=data, tripId=kind==='trip'?id:data.tripId
    const prior=versions.get(id)
    const serialized=JSON.stringify(data)
    if(!deleted && prior?.serialized===serialized)return
    const op={base:prior?.revision??0,id,kind,deleted,...(deleted?{}:{data})}
    const fingerprint=JSON.stringify(op)
    const key=retries.get(fingerprint)??crypto.randomUUID()
    retries.set(fingerprint,key)
    await flush({tripId,cursor:op.base,operations:[{...op,key}]},async(_,page)=>{
      if(deleted)versions.delete(id)
      else versions.set(id,{revision:page.acknowledgements[0].revision,serialized,kind,tripId})
      retries.delete(fingerprint)
    })
  }
  async function loadFiles(tripId,itemId) {
    let cursor=''
    do {
      const page=await auth.files(tripId,itemId,cursor)
      for(const meta of page.files){
        if(attachments.has(meta.id)&&attachments.get(meta.id)!==itemId)throw Error("Duplicate file ID")
        const blob=await auth.download(tripId,itemId,meta.id)
        if(blob.size!==meta.size)throw Error('Size mismatch')
        await db.attachments.put({...meta,ownerId:itemId,ownerType:'item',blob:blob.slice(0,blob.size,meta.mime)})
        attachments.set(meta.id,itemId)
      }
      if(page.next!==null && !(page.next>cursor))throw Error('Invalid file cursor')
      cursor=page.next
    }while(cursor)
  }
  async function load(){
    const snapshot=await readCabinet(auth,flush)
    await db.transaction('rw',db.trips,db.items,db.attachments,async()=>{
      snapshot.checkSession()
      if(await db.trips.count()||await db.items.count()||await db.attachments.count())throw Error('Expected fresh sandbox')
      for(const {row} of snapshot.records.values()){
        await (row.kind==='trip'?db.trips:db.items).add(row.data)
      }
      await db.attachments.bulkAdd([...snapshot.attachments.values()])
      snapshot.checkSession()
    })
    for(const {row,tripId} of snapshot.records.values()){
      versions.set(row.id,{revision:row.revision,serialized:JSON.stringify(row.data),kind:row.kind,tripId})
    }
    for(const file of snapshot.attachments.values())attachments.set(file.id,file.ownerId)
    return snapshot.shared
  }
  async function push(){
    for(const trip of await db.trips.toArray()){
      const restoring=JSON.parse(versions.get(trip.id)?.serialized??'{}').trashedAt && !trip.trashedAt
      await save(trip)
      if(trip.trashedAt)continue
      const items=await db.items.where('tripId').equals(trip.id).toArray()
      for(const item of items){
        await save(item,'item')
        if(restoring)await loadFiles(trip.id,item.id)
        const files=await db.attachments.where('ownerId').equals(item.id).toArray()
        for(const f of files){
          if(attachments.has(f.id))continue
          await auth.upload(trip.id,item.id,f.id,f.blob,f)
          attachments.set(f.id,item.id)
        }
        for(const [id,owner] of attachments)if(owner===item.id&&!files.some(f=>f.id===id)){
          await auth.detach(trip.id,item.id,id)
          attachments.delete(id)
        }
      }
      for(const [id,v] of versions)if(v.kind==='item'&&v.tripId===trip.id&&!items.some(i=>i.id===id)){
        await save({id,tripId:trip.id},'item',true)
      }
    }
  }
  return {save,load,push}
}
