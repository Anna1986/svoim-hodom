import { db, type Attachment, type Trip, type Item } from '../db'

type Backup = {version:1; source:string; trips:Trip[]; items:Item[]; files:(Omit<Attachment,'blob'> & {content:string})[]}
async function sum(value:string) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('')
}
export async function exportBackup(){
  const data=await db.transaction('r',db.tables,async()=>{
    const shared=new Set(await db.table('grants').toCollection().primaryKeys())
    const trips=await db.trips.filter(t=>!t.planningOrderId&&!t.planningDraft&&!shared.has(t.id)).toArray()
    const items=await db.items.where('tripId').anyOf(trips.map(t=>t.id)).toArray()
    const files=await db.attachments.where('ownerId').anyOf(items.map(i=>i.id)).toArray()
    return {trips,items,files}
  })
  const files=await Promise.all(data.files.map(async({blob,...meta})=>{
    const bytes=new Uint8Array(await blob.arrayBuffer())
    let body=''
    for(let i=0;i<bytes.length;i+=8192) body+=String.fromCharCode(...bytes.subarray(i,i+8192))
    return {...meta,content:btoa(body)}
  }))
  const payload=JSON.stringify({version:1,source:db.name,...data,files})
  return new File([JSON.stringify({payload,sha256:await sum(payload)})],'yandex-test.json',{type:'application/json'})
}
export async function importBackup(file:File){
  const {payload,sha256}=JSON.parse(await file.text())
  if(typeof payload!=='string'||await sum(payload)!==sha256)throw Error('Контрольная сумма не совпадает')
  const data:Backup=JSON.parse(payload)
  if(data.source!==db.name||data.version!==1)throw Error(typeof __YANDEX_LIVE__ !== 'undefined' && __YANDEX_LIVE__ ? 'Нужна копия этого аккаунта' : 'Нужна копия этого тестового аккаунта')
  const trips=new Set(data.trips.map(t=>t.id)),items=new Set(data.items.map(i=>i.id))
  const files=data.files.map(({content,...meta})=>{
    const blob=new Blob([Uint8Array.from(atob(content),c=>c.charCodeAt(0))],{type:meta.mime})
    if(!items.has(meta.ownerId)||meta.ownerType!=='item'||!blob.size||blob.size>1792*1024||meta.size!==blob.size)throw Error('Проверьте вложения')
    return {...meta,blob}
  })
  const ids=[...data.trips,...data.items,...files].map(r=>r.id)
  if(ids.some(id=>typeof id!=='string'||!/^[-\w]{1,80}$/.test(id))||new Set(ids).size!==ids.length||data.items.some(i=>!trips.has(i.tripId)))throw Error('Проверьте связи записей')
  await db.transaction('rw',db.tables,async()=>{
    for(const t of data.trips) {
      if(await db.table('grants').get(t.id))throw Error('Нельзя импортировать общую поездку')
      const current=await db.trips.get(t.id)
      if(t.planningOrderId||t.planningDraft||current?.planningOrderId||current?.planningDraft)throw Error('Нельзя импортировать поездку по заявке')
      if(!current)await db.trips.add(t)
    }
    for(const i of data.items){
      const old=await db.items.get(i.id)
      if(old && old.tripId!==i.tripId)throw Error('Конфликт записей')
      if(!old)await db.items.add(i)
    }
    for(const f of files){
      const old=await db.attachments.get(f.id)
      if(old && old.ownerId!==f.ownerId)throw Error('Конфликт вложений')
      if(!old)await db.attachments.add(f)
    }
  })
  return {trips:trips.size,items:items.size,files:files.length,docs:0}
}
