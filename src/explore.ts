/**
 * «Куда поехать» без внешних API: собственная подборка направлений
 * и прямые ссылки на поиск Авиасейлс (без партнёрского кода).
 */
import { supabase } from './supabase'

export interface Place { code: string; name: string; country: string }

/** Города вылета (IATA-код города). */
export const HOME_CITIES: Place[] = [
  ['MOW', 'Москва'], ['LED', 'Санкт-Петербург'], ['KUF', 'Самара'], ['KZN', 'Казань'], ['SVX', 'Екатеринбург'],
  ['OVB', 'Новосибирск'], ['GOJ', 'Нижний Новгород'], ['UFA', 'Уфа'], ['PEE', 'Пермь'], ['KRR', 'Краснодар'],
  ['AER', 'Сочи'], ['ROV', 'Ростов-на-Дону'], ['VOG', 'Волгоград'], ['RTW', 'Саратов'], ['REN', 'Оренбург'],
  ['ULV', 'Ульяновск'], ['CEK', 'Челябинск'], ['TJM', 'Тюмень'], ['OMS', 'Омск'], ['KJA', 'Красноярск'],
  ['IKT', 'Иркутск'], ['VVO', 'Владивосток'], ['KHV', 'Хабаровск'], ['KGD', 'Калининград'], ['MRV', 'Минеральные Воды'],
  ['MCX', 'Махачкала'], ['MMK', 'Мурманск'], ['ARH', 'Архангельск'],
  ['MSQ', 'Минск'], ['ALA', 'Алматы'], ['NQZ', 'Астана'], ['TAS', 'Ташкент'], ['EVN', 'Ереван'], ['TBS', 'Тбилиси'], ['GYD', 'Баку'],
].map(([code, name]) => ({ code, name, country: '' }))

export { DESTINATIONS, MOODS, REGIONS, matchesDestination, customDestination } from './destinations'
export type { Destination, Mood, Region } from './destinations'

/* ---------- Ссылки на Авиасейлс ---------- */

const ddmm = (iso: string) => iso.slice(8, 10) + iso.slice(5, 7)

/** Поиск на Авиасейлс: /search/KUF1512IST22121 — откуда, дата туда, куда, дата обратно, пассажиры. */
export function aviasalesSearch(origin: string, dest: string, depart: string, ret: string, passengers = 1): string {
  return `https://www.aviasales.ru/search/${origin}${ddmm(depart)}${dest}${ret ? ddmm(ret) : ''}${passengers}`
}

export function aviasalesHot(origin: string): string {
  return `https://www.aviasales.ru/hottickets/${origin.toLowerCase()}`
}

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
