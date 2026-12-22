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
    const shared=Object.create(null), trips=await auth.listTrips()
    let after=''
    do {
      const page=await auth.companions('shared',{cursor:after})
      trips.push(...page.trips)
      if(page.next!==null && !(page.next>after))throw Error('Invalid shared cursor')
      after=page.next
    }while(after)
    for(const {id,trash} of trips){
      let cursor=0,more=true
      while(more)more=await flush({tripId:id,cursor,operations:[]},async(_,page)=>{
        if(page.role!=='owner')shared[id]={owner:page.owner,role:page.role}
        for(const row of page.changes){
          if(row.deleted)continue
          const prior=versions.get(row.id)
          if(prior && (prior.tripId!==id || prior.kind!==row.kind))throw Error('Duplicate record ID')
          const table=row.kind==='trip'?db.trips:db.items
          await table.put(row.data)
          versions.set(row.id,{revision:row.revision,serialized:JSON.stringify(row.data),kind:row.kind,tripId:id})
          if(row.kind==='item'&&!trash)await loadFiles(id,row.id)
        }
        cursor=page.cursor
      })
    }
    return shared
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
