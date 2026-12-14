import type { Item, Trip } from './db'
import type { PlanEvent } from './trip'

export const DAY_MS = 86400000
const dateNumber = (date: string) => Date.parse(`${date}T00:00:00Z`)
export function validDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(dateNumber(date)) && new Date(dateNumber(date)).toISOString().slice(0, 10) === date
}
const validZones = new Map<string, boolean>()
export function validTimeZone(zone?: string): boolean {
  if (!zone) return false
  if (validZones.has(zone)) return validZones.get(zone)!
  let valid = false
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); valid = true } catch { /* unknown */ }
  validZones.set(zone, valid)
  return valid
}
const instantCache = new Map<string, number | null>()
export function calendarDate(now: number, zone?: string): string {
  const parts = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', day: '2-digit', ...(validTimeZone(zone) ? { timeZone: zone } : {}) }).formatToParts(now)
  const p = (key: string) => parts.find((part) => part.type === key)!.value
  return `${p('year')}-${p('month')}-${p('day')}`
}
export function tripDays(trip: Pick<Trip, 'startDate' | 'endDate'>, planDates: string[], today: string): string[] {
  const dates = [...new Set(planDates.filter(validDate))].sort()
  const start = validDate(trip.startDate) ? trip.startDate : ''
  const end = validDate(trip.endDate) ? trip.endDate : ''
  if (!start && !end) return dates.length ? dates : [today]
  const first = start || dates[0] || end
  const last = end || dates.at(-1) || start
  if (last < first) return [first]
  const count = Math.floor((dateNumber(last) - dateNumber(first)) / DAY_MS) + 1
  return Array.from({ length: count }, (_, n) => new Date(dateNumber(first) + n * DAY_MS).toISOString().slice(0, 10))
}
export function initialDay(days: string[], today: string): string {
  return days.includes(today) ? today : days.find((date) => date >= today) || days.at(-1) || today
}
export function dayPosition(trip: Pick<Trip, 'startDate' | 'endDate'>, date: string): string | null {
  if (!validDate(trip.startDate) || !validDate(trip.endDate) || trip.endDate < trip.startDate || date < trip.startDate || date > trip.endDate) return null
  return `День ${Math.round((dateNumber(date) - dateNumber(trip.startDate)) / DAY_MS) + 1} из ${Math.round((dateNumber(trip.endDate) - dateNumber(trip.startDate)) / DAY_MS) + 1}`
}

/** Resolve wall time only if it maps to exactly one instant (DST gaps/folds are unknown). */
export function zonedInstant(date: string, time: string, zone?: string): number | null {
  if (!validDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !validTimeZone(zone)) return null
  const cacheKey = `${zone}/${date}/${time}`
  if (instantCache.has(cacheKey)) return instantCache.get(cacheKey)!
  const wall = Date.parse(`${date}T${time}:00Z`)
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const value = (instant: number) => {
    const parts = formatter.formatToParts(instant)
    const get = (key: string) => parts.find((p) => p.type === key)!.value
    return Date.parse(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:00Z`)
  }
  const offsets = new Set([-36, -12, 0, 12, 36].map((h) => { const instant = wall + h * 3600000; return value(instant) - instant }))
  const candidates = [...offsets].map((offset) => wall - offset).filter((instant) => value(instant) === wall)
  const result = candidates.length === 1 ? candidates[0] : null
  if (instantCache.size > 2048) instantCache.clear()
  instantCache.set(cacheKey, result)
  return result
}
export const isTransit = (item: Item) => item.category === 'flight' || item.category === 'transport'
export function eventZone(event: PlanEvent, trip: Trip, end = event.key.endsWith(':e')): string | undefined {
  const item = event.item
  if (end) return item.endTimeZone || (!isTransit(item) ? item.timeZone || trip.timeZone : undefined)
  return item.timeZone || (!isTransit(item) ? trip.timeZone : undefined)
}
export function eventSpan(event: PlanEvent, trip: Trip): { start: number | null; end: number | null } {
  const item = event.item
  if (item.category === 'hotel' || item.category === 'car') return { start: zonedInstant(event.date, event.time, eventZone(event, trip)), end: null }
  const start = zonedInstant(item.startDate, item.startTime, eventZone(event, trip, false))
  const end = zonedInstant(item.endDate || item.startDate, item.endTime, eventZone(event, trip, true))
  if (event.key.endsWith(':e') && (start === null || end === null)) return { start: zonedInstant(event.date, event.time, eventZone(event, trip)), end: null }
  return { start, end: start !== null && end !== null && end > start ? end : null }
}
export type DayState = 'past' | 'current' | 'upcoming' | 'unknown'
export function eventState(event: PlanEvent, trip: Trip, selected: string, today: string, now: number): DayState {
  if (selected < today) return 'past'
  if (selected > today) return 'upcoming'
  const span = eventSpan(event, trip)
  if (span.start === null) return 'unknown'
  if (now < span.start) return 'upcoming'
  if (span.end !== null && now < span.end) return 'current'
  return 'past'
}
export function countdown(start: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((start - now) / 60000))
  if (start <= now) return 'Сейчас'
  if (minutes < 60) return `Через ${minutes} мин`
  return `Через ${Math.floor(minutes / 60)} ч${minutes % 60 ? ` ${minutes % 60} мин` : ''}`
}
export function eventsForDay(byDay: [string, PlanEvent[]][], items: Item[], date: string): PlanEvent[] {
  const events = [...(byDay.find(([day]) => day === date)?.[1] ?? [])]
  // Continuous journeys/activities only; a stay/rental is represented by its milestones.
  for (const item of items) if (['flight', 'transport', 'voucher', 'other'].includes(item.category) && item.startDate < date && item.endDate > date) {
    events.push({ key: `${item.id}:carry`, date, time: '', timeEnd: '', label: 'Продолжается', item })
  }
  return events.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.key.localeCompare(b.key))
}
export function highlightEvent(events: PlanEvent[], trip: Trip, selected: string, today: string, now: number): { event: PlanEvent; kind: 'current' | 'next' | 'schedule' } | null {
  if (selected < today) return null
  if (selected > today) return events.length ? { event: events.find((e) => e.time) || events[0], kind: 'schedule' } : null
  const current = events.find((e) => eventState(e, trip, selected, today, now) === 'current')
  if (current) return { event: current, kind: 'current' }
  const next = events.filter((e) => eventState(e, trip, selected, today, now) === 'upcoming')
    .sort((a, b) => (eventSpan(a, trip).start ?? Infinity) - (eventSpan(b, trip).start ?? Infinity))[0]
  if (next) return { event: next, kind: 'next' }
  const unknown = events.find((e) => eventState(e, trip, selected, today, now) === 'unknown')
  return unknown ? { event: unknown, kind: 'schedule' } : null
}
export function overlappingEvents(events: PlanEvent[], trip: Trip): [PlanEvent, PlanEvent][] {
  const pairs: [PlanEvent, PlanEvent][] = []
  const interval = (e: PlanEvent) => {
    if (['hotel', 'car'].includes(e.item.category)) return null
    const span = eventSpan(e, trip)
    if (span.start !== null && span.end !== null) return { ...span, clock: 'instant' }
    // Compare wall times only for non-transit events with the same unknown clock.
    if (isTransit(e.item) || eventZone(e, trip, false) || eventZone(e, trip, true) || !e.item.startTime || !e.item.endTime) return null
    const start = zonedInstant(e.item.startDate, e.item.startTime, 'UTC')
    const end = zonedInstant(e.item.endDate || e.item.startDate, e.item.endTime, 'UTC')
    return start !== null && end !== null && end > start ? { start, end, clock: 'wall' } : null
  }
  for (let a = 0; a < events.length; a++) for (let b = a + 1; b < events.length; b++) {
    const x = interval(events[a]), y = interval(events[b])
    if (events[a].item.id !== events[b].item.id && x && y && x.clock === y.clock && x.start! < y.end! && y.start! < x.end!) pairs.push([events[a], events[b]])
  }
  return pairs
}
export function eventPlace(event: PlanEvent): { text: string; ll?: [number, number] } {
  const item = event.item
  return event.key.endsWith(':e') && (isTransit(item) || item.category === 'car')
    ? { text: item.placeTo, ll: item.placeToLL }
    : { text: item.place, ll: item.placeLL }
}
/** An origin-free directions URL lets the maps app choose origin; no geolocation request here. */
export function directionsUrl(provider: 'yandex' | 'google', place: { text: string; ll?: [number, number] }): string | null {
  const { ll, text } = place
  const target = ll ? `${ll[0]},${ll[1]}` : text.trim()
  if (!target) return null
  return provider === 'yandex'
    ? `https://yandex.ru/maps/?rtext=~${encodeURIComponent(target)}&rtt=mt`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}`
}

/** Reuse the day planner: current first, then upcoming, then a clearly labelled schedule. */
export function nextTripEvent(trip:Trip, byDay:[string,PlanEvent[]][], items:Item[], now:number) {
  const today=calendarDate(now,trip.timeZone)
  const current=highlightEvent(eventsForDay(byDay,items,today),trip,today,today,now)
  if(current)return current
  for(const [date,events] of byDay)if(date>today){
    const next=highlightEvent(events,trip,date,today,now)
    if(next)return next
  }
  return null
}
