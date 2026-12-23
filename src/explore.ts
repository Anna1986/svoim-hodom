/**
 * «Куда поехать» без внешних API: собственная подборка направлений
 * и прямые ссылки на поиск Авиасейлс (без партнёрского кода).
 */
import { supabase } from './supabase'

import type { Place } from './exploreCatalog'
export * from './exploreCatalog'

/* ---------- Город вылета: на устройстве и в аккаунте ---------- */

const HOME_KEY = 'explore:home'

export function getHome(): Place | null {
  try { return JSON.parse(localStorage.getItem(HOME_KEY) || 'null') } catch { return null }
}

export async function loadHome(): Promise<Place | null> {
  const local = getHome()
  if (local) return local
  const { data } = await supabase.auth.getSession()
  const remote = data.session?.user.user_metadata?.home_city as Place | undefined
  if (remote?.code) { localStorage.setItem(HOME_KEY, JSON.stringify(remote)); return remote }
  return null
}

export async function setHome(p: Place) {
  localStorage.setItem(HOME_KEY, JSON.stringify(p))
  const { data } = await supabase.auth.getSession()
  if (data.session) await supabase.auth.updateUser({ data: { home_city: p } }).catch(() => {})
}
