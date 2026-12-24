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
