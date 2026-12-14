import { supabase } from './supabase'
import type { Item, Trip } from './db'

export interface ShareLink {
  token: string
  trip_id: string
  include_details: boolean
  created_at: string
}

export interface SharedFile { id: string; ownerId: string; name: string; mime: string; size: number; url: string }

export interface SharedTrip {
  trip: Trip
  items: Item[]
  files: SharedFile[]
  details: boolean
  ownerName: string
}

export function shareUrl(token: string): string {
  return `${location.origin}${location.pathname}#/s/${token}`
}

/** Public links are disabled server-side (P0). Never issue legacy links. */
export async function createShare(_tripId: string, _includeDetails: boolean): Promise<string> {
  throw new Error('Публичные ссылки временно недоступны. Пригласите попутчика через раздел участников.')
}

export async function listShares(tripId: string): Promise<ShareLink[]> {
  const { data, error } = await supabase
    .from('shares')
    .select('token, trip_id, include_details, created_at')
    .eq('trip_id', tripId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return data ?? []
}

export async function revokeShare(token: string) {
  // Обновляем сессию, если телефон долго был в фоне и токен входа истёк
  await supabase.auth.getSession()
  const { data, error } = await supabase
    .from('shares')
    .update({ revoked_at: new Date().toISOString() })
    .eq('token', token)
    .select('token')
  if (error) throw new Error(navigator.onLine ? error.message : 'Нужен интернет, чтобы отозвать ссылку')
  if (!data?.length) throw new Error('Не получилось отозвать ссылку. Попробуйте ещё раз.')
}

export async function fetchShared(token: string): Promise<SharedTrip | null> {
  const { data, error } = await supabase.functions.invoke('share', { body: { token } })
  if (error) {
    const status = (error as { context?: Response }).context?.status
    if (status === 404) return null
    throw new Error(navigator.onLine ? 'Не удалось открыть поездку' : 'Нет интернета')
  }
  return data as SharedTrip
}
