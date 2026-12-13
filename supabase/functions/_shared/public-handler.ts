import { canonical, parsePublicDTO, type PublicTripDTO } from './public-program.ts'
import { configuration, digest, nonce, sign, verify, type Keys } from './public-crypto.ts'
type Row = Record<string, any>
export interface Backend {
  user(jwt: string): Promise<string | null>
  rpc(action: string, values: Row): Promise<any>
  rate(bucket: string, limit: number): Promise<boolean>
}
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Type': 'application/json' }
const fields = (r: Row) => [r.id,r.owner_id,r.trip_id,r.nonce,r.kid,r.dto_digest,r.source_hash,r.created_at,r.expires_at,r.revision,r.generation]
export function createPublicHandler(get: (name: string) => string | undefined, backend: () => Backend) {
  return async (req: Request): Promise<Response> => {
    const response = (body: unknown, status=200) => new Response(JSON.stringify(body),{status,headers})
    const denied = () => response({error:'not_found',message:'Срок действия ссылки завершён. Попросите владельца путешествия создать новую ссылку'},410)
    if(req.method==='OPTIONS') return new Response(null,{status:204,headers})
    try {
      // Kill switch / broken keyring before body, Auth, DB and all operations.
      const keys = await configuration(get); if(!keys) return denied()
      if(req.method!=='POST') return denied()
      const length = req.headers.get('content-length'); if(length && (!/^\d+$/.test(length) || Number(length)>4096)) return response({error:'unavailable'},413)
      const reader=req.body?.getReader(); if(!reader) return denied()
      let bytes=new Uint8Array(0)
      for(;;) { const {value,done}=await reader.read();if(done)break; if(bytes.length+value.length>4096){await reader.cancel();return response({error:'unavailable'},413)} const merged=new Uint8Array(bytes.length+value.length);merged.set(bytes);merged.set(value,bytes.length);bytes=merged }
      const body=JSON.parse(new TextDecoder().decode(bytes)); if(!body || typeof body!=='object' || Array.isArray(body))return denied()
      if(!['fetch','preview','confirm','list','revoke'].includes(body.action))return denied()
      const api=backend()
      // Global durable budget: no trust in spoofable forwarded headers; no token/IP logs.
      if(!await api.rate('public-v2-global',300)) return response({error:'unavailable'},429)
      if(body.action==='fetch') {
        const parts=typeof body.token==='string'?body.token.split('.'):[]
        if(parts.length!==4 || parts[0]!=='v2' || !/^[A-Za-z0-9_-]{1,16}$/.test(parts[1]) || !parts.slice(2).every((p: string)=>/^[A-Za-z0-9_-]{43}$/.test(p)))return denied()
        const result=await api.rpc('lookup',{p_nonce:parts[2],p_kid:parts[1]}); if(!result)return denied()
        const r=result.link
        if(!await verify(keys,parts[1],parts[3],'public-share-v2',fields(r)))return denied()
        const dto=parsePublicDTO(result.source)
        if(await digest(canonical(dto))!==r.dto_digest)return denied()
        return response(dto)
      }
      const auth=req.headers.get('authorization')??''; if(!/^Bearer [^\s]+$/.test(auth))return response({error:'unavailable'},401)
      const uid=await api.user(auth.slice(7));if(!uid)return response({error:'unavailable'},401)
      const rateKey=await sign(keys,keys.active,'public-rate-v2',[uid])
      if(!await api.rate(rateKey,20))return response({error:'unavailable'},429)
      if(typeof body.tripId!=='string' || body.tripId.length>200 || !body.tripId.length)return denied()
      const common={p_owner:uid,p_trip:body.tripId}
      if(body.action==='list') {
        const rows=await api.rpc('list',common);if(!Array.isArray(rows))return denied()
        const list=[]
        for(const r of rows) list.push({id:r.id,createdAt:r.created_at,expiresAt:r.expires_at,invalid:!!r.terminal_at,token:r.terminal_at?null:await linkToken(keys,r)})
        return response({links:list})
      }
      if(body.action==='revoke') {
        if(typeof body.id!=='string'|| !/^[0-9a-f-]{36}$/.test(body.id))return denied()
        if(!await api.rpc('revoke',{...common,p_id:body.id}))return denied();return response({ok:true})
      }
      if(body.action==='preview') {
        const snapshot=await api.rpc('source',common);if(!snapshot)return denied()
        const dto=parsePublicDTO(snapshot.dto)
        const r=await api.rpc('preview',{...common,p_nonce:nonce(),p_kid:keys.active,p_digest:await digest(canonical(dto)),p_source_hash:snapshot.source_hash,p_revision:snapshot.revision,p_generation:snapshot.generation});if(!r)return denied()
        const receipt=['v2p',r.kid,r.nonce,await sign(keys,r.kid,'public-preview-v2',fields(r))].join('.')
        return response({dto,receipt,expiresAt:r.expires_at})
      }
      if(body.action==='confirm') {
        const parts=typeof body.receipt==='string'?body.receipt.split('.'):[]
        if(parts.length!==4 || parts[0]!=='v2p' || !/^[A-Za-z0-9_-]{43}$/.test(parts[2]))return denied()
        const p=await api.rpc('preview_lookup',{...common,p_nonce:parts[2]});if(!p || !await verify(keys,parts[1],parts[3],'public-preview-v2',fields(p)))return denied()
        const r=await api.rpc('confirm',{...common,p_id:p.id});if(!r)return denied()
        return response({id:r.id,token:await linkToken(keys,r),expiresAt:r.expires_at,createdAt:r.created_at})
      }
      return denied()
    } catch { return denied() }
  }
}
async function linkToken(keys: Keys,r: Row): Promise<string> { return ['v2',r.kid,r.nonce,await sign(keys,r.kid,'public-share-v2',fields(r))].join('.') }
export type { PublicTripDTO }
