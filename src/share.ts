import { supabase } from './supabase'
import { syncForHandoff } from './sync'
import { parsePublicDTO, type PublicTripDTO } from '../supabase/functions/_shared/public-program'
export type { PublicTripDTO }
export interface ShareLink { id: string; createdAt: string; expiresAt: string; invalid: boolean; token: string | null }
export interface Preview { dto: PublicTripDTO; receipt: string; expiresAt: string }
const unavailable='Публичная ссылка недоступна. Попробуйте позже или создайте новый предпросмотр.'
export const expired='Срок действия ссылки завершён. Попросите владельца путешествия создать новую ссылку'
export function shareUrl(token: string): string { return `${location.origin}${location.pathname}#/s/${token}` }
async function invoke(body: Record<string, unknown>) {
  // POST only. SDK does not persist the response. Never report raw errors/tokens.
  const {data,error}=await supabase.functions.invoke('share',{body})
  if(error) throw new Error(navigator.onLine?unavailable:'Нет интернета. Публичная программа не сохраняется на устройстве.')
  return data
}
export async function previewShare(tripId: string): Promise<Preview> {
  await syncForHandoff()
  const p=await invoke({action:'preview',tripId})
  if(typeof p?.receipt!=='string'||p.receipt.length>200||!Number.isFinite(Date.parse(p.expiresAt)))throw new Error(unavailable)
  return {dto:parsePublicDTO(p.dto),receipt:p.receipt,expiresAt:p.expiresAt}
}
export async function confirmShare(tripId: string,receipt: string): Promise<ShareLink> {
  // Sync again so offline edits between preview and confirmation are checked.
  await syncForHandoff()
  const r=await invoke({action:'confirm',tripId,receipt});return parseLink({...r,invalid:false})
}
function parseLink(r: any): ShareLink {
  if(typeof r?.id!=='string'||!Number.isFinite(Date.parse(r.createdAt))||!Number.isFinite(Date.parse(r.expiresAt))||typeof r.invalid!=='boolean'||(!r.invalid && (typeof r.token!=='string'||!/^v2\.[\w-]{1,16}\.[\w-]{43}\.[\w-]{43}$/.test(r.token))))throw new Error(unavailable)
  return {id:r.id,createdAt:r.createdAt,expiresAt:r.expiresAt,invalid:r.invalid,token:r.invalid?null:r.token}
}
export async function listShares(tripId: string): Promise<ShareLink[]> {
  const r=await invoke({action:'list',tripId});if(!Array.isArray(r.links)||r.links.length>100)throw new Error(unavailable);return r.links.map(parseLink)
}
export async function legacyCount(tripId: string): Promise<number> {
  const {count,error}=await supabase.from('shares').select('created_at',{count:'exact',head:true}).eq('trip_id',tripId)
  if(error)throw new Error(unavailable);return count??0
}
export async function revokeShare(tripId: string,id: string) { await invoke({action:'revoke',tripId,id}) }
export async function fetchShared(token: string): Promise<PublicTripDTO | null> {
  if(!navigator.onLine) return null
  if(!/^v2\.[\w-]{1,16}\.[\w-]{43}\.[\w-]{43}$/.test(token))return null
  try { return parsePublicDTO(await invoke({action:'fetch',token})) } catch { return null }
}
export async function sendPublicProgram(token: string): Promise<'shared'|'copied'|'cancelled'> {
  const url=shareUrl(token)
  if(navigator.share){try{await navigator.share({title:'Программа путешествия',text:'Программа путешествия',url});return 'shared'}catch{return 'cancelled'}}
  try{await navigator.clipboard.writeText(url);return 'copied'}catch{return 'cancelled'}
}
