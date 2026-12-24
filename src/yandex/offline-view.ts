// A deliberately small offline view, distinct from the account DB. No
// authentication secret, arbitrary fields, attachments or shared data.
import type {db as Database} from '../db'
const encoder=new TextEncoder()
const slot='sh-offline-view-v1'
const pack=(bytes:Uint8Array)=>Array.from(bytes)
type Route={title:string;dates:string;events:string[]}
export type View={expires:number;routes:Route[]}

async function keyFor(phrase:string,salt:Uint8Array<ArrayBuffer>){
  if(phrase.length<16||phrase.length>256)throw Error('Invalid passphrase')
  const base=await crypto.subtle.importKey('raw',encoder.encode(phrase),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},base,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
const context=(email:string)=>encoder.encode(JSON.stringify([slot,location.origin,email.trim().toLowerCase()]))
export function forgetView(){
  try{localStorage.removeItem(slot)}catch{/* storage unavailable */}
}
export async function saveView(db:typeof Database,email:string,phrase:string,remaining:number,valid:()=>boolean){
  const expires=Date.now()+Math.min(remaining,3600000)
  const routes=await db.transaction('r',db.tables,async()=>{
    const shared=new Set(await db.table('grants').toCollection().primaryKeys())
    const trips=await db.trips.filter(t=>t.trashedAt==null&&!t.planningOrderId&&!t.planningDraft&&!shared.has(t.id)).toArray()
    const items=await db.items.where('tripId').anyOf(trips.map(t=>t.id)).toArray()
    const field=(v:unknown)=>typeof v==='string'?v:''
    return trips.map(t=>({title:field(t.title),dates:[t.startDate,t.endDate].map(field).filter(Boolean).join(' — '),
      events:items.filter(i=>i.tripId===t.id&&!['visa','insurance'].includes(i.category))
        .map(i=>[i.startDate,i.startTime,i.title].map(field).filter(Boolean).join(' ')).sort()}))
  })
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await keyFor(phrase,salt)
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(email)},key,
    encoder.encode(JSON.stringify({routes,expires})))
  if(!valid()||expires<=Date.now())throw Error('Session changed')
  localStorage.setItem(slot,JSON.stringify({salt:pack(salt),iv:pack(iv),data:pack(new Uint8Array(bytes))}))
}
export async function openView(email:string,phrase:string):Promise<View>{
  const raw=localStorage.getItem(slot)
  if(!raw)throw Error('No snapshot')
  const {salt,iv,data}=JSON.parse(raw)
  const key=await keyFor(phrase,new Uint8Array(salt))
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(iv),additionalData:context(email)},key,new Uint8Array(data))
  const view:View=JSON.parse(new TextDecoder().decode(bytes))
  if(view.expires<=Date.now()||localStorage.getItem(slot)!==raw)throw Error('Expired')
  return view
}
