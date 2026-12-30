import type { accountClient } from './yandexAuth'
import type { tripSync, ResponsePage } from './yandexSync'

type Account = ReturnType<typeof accountClient>
type Row = ResponsePage['changes'][number]
type FileRow = {id:string; ownerId:string; ownerType:'item'; name:string; mime:string; size:number; createdAt:number; blob:Blob}
type Shared = Record<string,{owner:string;role:'viewer'|'editor'}>
function valid(id:unknown):id is string {
  return typeof id==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
}

// Collect one account in memory. An incomplete read must never be treated as
// the user's local edits, in particular as removal of a missing attachment.
export async function readCabinet(auth:Account, flush:ReturnType<typeof tripSync>) {
  const identity=auth.session()
  if(!identity)throw Error('Sign in first')
  function checkSession(){
    const current=auth.session()
    if(!current || current.token!==identity?.token || current.uid!==identity.uid)throw Error('Session changed')
  }
  // Both reads are authenticated and independent. Keep the session and ACL
  // checks around all subsequent reads and the atomic snapshot commit.
  const [profile,owned]=await Promise.all([auth.profile(),auth.listTrips()])
  checkSession()
  const trips=new Map<string,{trash:boolean; shared:boolean}>()
  for(const trip of owned)trips.set(trip.id,{trash:trip.trash,shared:false})
  let after=''
  do {
    const page=await auth.companions('shared',{cursor:after})
    if(!Array.isArray(page?.trips)||page.trips.length>20)throw Error('Invalid shared trips')
    for(const trip of page.trips){
      if(!valid(trip.id)||trip.id<=after||trips.has(trip.id))throw Error('Duplicate or invalid trip')
      trips.set(trip.id,{trash:false,shared:true})
    }
    if(page.next!==null && (!valid(page.next)||page.next<=after))throw Error('Invalid shared cursor')
    after=page.next
  }while(after)
  const shared:Shared=Object.create(null)
  const records=new Map<string,{row:Row;tripId:string}>()
  const attachments=new Map<string,FileRow>()
  for(const [tripId,entry] of trips){
    let cursor=0,more=true,owner='',role=''
    while(more){
      checkSession()
      more=await flush({tripId,cursor,operations:[]},async(uid,page)=>{
        checkSession()
        if(uid!==identity.uid || entry.shared!==(page.role!=='owner') ||
          entry.shared===(page.owner===uid) || (owner && (owner!==page.owner||role!==page.role)))
          throw Error('Trip access changed')
        owner=page.owner
        role=page.role
        if(page.role!=='owner')shared[tripId]={owner,role:page.role}
        for(const row of page.changes){
          if(row.deleted)continue
          if(!valid(row.id)||records.has(row.id)||attachments.has(row.id))throw Error('Invalid or duplicate record')
          records.set(row.id,{row,tripId})
        }
        cursor=page.cursor
      })
    }
    const root=records.get(tripId)
    if(root?.row.kind!=='trip'||root.tripId!==tripId||(root.row.data.trashedAt!=null)!==entry.trash)
      throw Error('Trip changed during load')
  }
  for(const [itemId,{row,tripId}] of records){
    if(row.kind!=='item'||trips.get(tripId)?.trash)continue
    let cursor=''
    do {
      checkSession()
      const page=await auth.files(tripId,itemId,cursor)
      if(!Array.isArray(page?.files)||page.files.length>20)throw Error('Invalid file list')
      for(const meta of page.files){
        if(!valid(meta.id)||meta.id<=cursor||attachments.has(meta.id)||records.has(meta.id))throw Error('Invalid file ID')
        const blob=await auth.download(tripId,itemId,meta.id)
        if(blob.size!==meta.size)throw Error('Size mismatch')
        const mime=meta.mime||'application/octet-stream'
        attachments.set(meta.id,{id:meta.id,ownerId:itemId,ownerType:'item',name:meta.name,mime,
          size:meta.size,createdAt:meta.createdAt,blob:blob.slice(0,blob.size,mime)})
        cursor=meta.id
      }
      if(page.next!==null && (page.files.length!==20||page.next!==cursor))throw Error('Invalid file cursor')
      cursor=page.next
    }while(cursor)
  }
  checkSession()
  return {uid:identity.uid,profile,records,attachments,shared,checkSession}
}
