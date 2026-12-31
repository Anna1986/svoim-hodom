import type { Identity } from './yandexSync'

export type SavedSession = Identity & { until:number; email:string; refresh?:string; deadline?:number }
function credentials(data:SavedSession){
  const {uid,token,until,refresh,deadline}=data
  if(typeof uid!=='string'||!uid||typeof token!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(token)||
    !Number.isSafeInteger(until)||until<=Date.now())throw Error('Invalid session')
  if(refresh===undefined&&deadline===undefined)return {uid,token,until}
  if(typeof refresh!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(refresh)||refresh===token||
    typeof deadline!=='number'||!Number.isSafeInteger(deadline)||deadline<until)throw Error('Invalid refresh')
  return {uid,token,until,refresh,deadline}
}
// Only a server-validated live session can be mounted after restoring encrypted storage.
export function accountClient(origin: string, send: typeof fetch = fetch) {
  const url = new URL(origin)
  if (url.protocol !== 'https:' || origin !== url.origin) throw new Error('Invalid API origin')
  let active: ReturnType<typeof credentials> | null = null
  let epoch=Symbol()
  let generation = 0
  function session() {
    if(!active||active.until<=Date.now())return null
    return {uid:active.uid,token:active.token,...(active.refresh?{epoch}:{})}
  }
  async function post(path: string, data: object, bearer?: string) {
    const response = await send(origin + '/v1/' + path, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw Object.assign(new Error('Account request failed'), { status: response.status })
    return response.json()
  }
  async function login(email:string,password:string,remember=false){
    const version=++generation
    active=null
    const next=credentials(await post('login',{email,password,...(remember?{remember}:{})}))
    if(version!==generation)throw Error('Session changed')
    epoch=Symbol()
    active=next
    return next.uid
  }
  async function rotate(saved:SavedSession):Promise<SavedSession>{
    if(!saved.refresh||!saved.deadline||saved.deadline<=Date.now())throw Error('Expired')
    const next=credentials(await post('login',{refresh:saved.refresh}))
    if(next.uid!==saved.uid||next.deadline!==saved.deadline||!next.refresh||next.refresh===saved.refresh)
      throw Error('Invalid rotation')
    return {...next,email:saved.email}
  }
  async function resume(saved:SavedSession,continuing=false){
    const version=continuing?generation:++generation
    const next=credentials(saved)
    if(continuing){
      if(!active?.refresh||active.uid!==next.uid||active.deadline!==next.deadline)throw Error('Session changed')
    }else active=null
    const profile=await post('profile',{},next.token)
    if(version!==generation||next.until<=Date.now()||(profile?.name!==null&&typeof profile?.name!=='string'))
      throw Error('Invalid session')
    if(!continuing)epoch=Symbol()
    active=next
  }
  function snapshot(email:string):SavedSession|null {
    return session()&&active?{...active,email}:null
  }
  async function listTrips() {
    const identity = session()
    if (!identity) throw Object.assign(new Error('Login required'), {status:401})
    const trips: {id:string, title:string, trash:boolean}[] = []
    let cursor = ''
    for (;;) {
      const page = await post('trips', {cursor}, identity.token)
      if (session()?.token !== identity.token) throw new Error('Session changed')
      if (!Array.isArray(page?.trips) || page.trips.length > 20) throw new Error('Invalid list')
      for (const row of page.trips) {
        if (typeof row?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(row.id) ||
            row.id <= cursor || typeof row.title !== 'string' || typeof row.trash !== 'boolean')
          throw new Error('Invalid trip')
        trips.push({id:row.id,title:row.title,trash:row.trash})
        cursor = row.id
      }
      if (page.next === null) return trips
      if (page.trips.length !== 20 || page.next !== cursor) throw new Error('Invalid cursor')
    }
  }
  async function authorized(path: string, data: object) {
    const identity = session()
    if (!identity) throw Object.assign(new Error('Login required'), {status:401})
    const result = await post(path, data, identity.token)
    if (session()?.token !== identity.token) throw new Error('Session changed')
    return result
  }
  async function download(tripId:string, itemId:string, fileId:string) {
    const file = await authorized('download', {tripId,itemId,fileId})
    if (file.fileId !== fileId || typeof file.content !== 'string' || !file.content.length ||
        file.content.length > 4*Math.ceil(1792*1024/3)) throw new Error('Invalid attachment')
    const bytes = Uint8Array.from(atob(file.content), c => c.charCodeAt(0))
    return new Blob([bytes], {type:'application/octet-stream'})
  }
  async function upload(tripId:string,itemId:string,fileId:string,file:Blob,metadata?:{name:string,mime:string,createdAt:number}) {
    const identity = session()
    if (!identity || !file.size || file.size > 1792*1024) throw new Error('Invalid upload')
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for(let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192))
    if(session()?.token !== identity.token) throw new Error('Session changed')
    return authorized('upload',{tripId,itemId,fileId,content:btoa(binary),name:metadata?.name,mime:metadata?.mime,createdAt:metadata?.createdAt})
  }
  async function logout() {
    generation++
    const previous = active
    active = null
    if (previous) await post('logout', {}, previous.token)
  }
  async function confirm(email: string | undefined, token: string, password: string, savedUid?: string) {
    const result = await post('confirm', { email, token, password })
    if (!result.confirmed) throw new Error('Confirmation failed')
    generation++
    active = null
    if (!email && savedUid) {
      const bytes = new TextEncoder().encode(token + ':' + savedUid)
      const tag = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      return Array.from(tag, b => b.toString(16).padStart(2, '0')).join('') === result.sessionTag
    }
    return false
  }
  return {
    remaining:()=>Math.max(0,(active?.until??0)-Date.now()),
    workspace:(action:string,fields:object={})=>authorized('workspace',{...fields,action}),
    session, login, rotate, resume, snapshot, logout, confirm, listTrips, download, upload,
    rename: (name:string) => authorized('profile',{name}),
    profile: async ():Promise<{name:string|null}> => {
      const result=await authorized('profile',{})
      if(result?.name!==null && typeof result?.name!=='string') throw new Error('Invalid profile')
      return {name:result.name}
    },
    files: (tripId:string,itemId:string,cursor='')=>authorized('files',{tripId,itemId,cursor}),
    detach: (tripId:string,itemId:string,fileId:string)=>authorized('detach',{tripId,itemId,fileId}),
    companions: (action: 'invite'|'join'|'revoke'|'shared'|'people'|'remove'|'role'|'info'|'active', fields:object={}) =>
      authorized('companions',{...fields,action}),
    signup: (email: string) => post('signup', { email }),
    recover: (email: string) => post('recover', { email }),
  }
}
