// Pure public schema: no application Trip/Item imports, no persistence.
export const LABELS = {
  flight: 'Перелёт', transport: 'Поезд или автобус', hotel: 'Проживание',
  checkin: 'Заселение', checkout: 'Выезд', car: 'Аренда автомобиля',
  excursion: 'Экскурсия', event: 'Мероприятие', walk: 'Прогулка', other: 'Другое',
} as const
export type PublicCategory = keyof typeof LABELS
export interface PublicEvent { ordinal: number; category: PublicCategory; label: string; startTime: string | null; endTime: string | null }
export interface PublicTripDTO { version: 2; title: 'Программа путешествия'; startDate: string | null; endDate: string | null; days: { date: string; events: PublicEvent[] }[]; undated: PublicEvent[] }
type Obj = Record<string, unknown>
function object(v: unknown): Obj { return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {} }
export function date(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < '1900-01-01' || v > '2199-12-31') return null
  const d = new Date(v + 'T00:00:00Z'); return Number.isFinite(+d) && d.toISOString().slice(0, 10) === v ? v : null
}
export function time(v: unknown): string | null { return typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null }
export function project(trip: unknown, items: unknown[]): PublicTripDTO {
  if (items.length > 2000) throw new Error('unavailable')
  const t = object(trip)
  const events: { date: string | null; category: PublicCategory; startTime: string | null; endTime: string | null }[] = []
  for (const raw of items) {
    const i = object(raw)
    let c: PublicCategory = i.category === 'voucher' ? i.eventType === 'tour' ? 'excursion' : 'event' : i.category === 'route' ? 'walk' : ['flight','transport','hotel','car'].includes(String(i.category)) ? i.category as PublicCategory : 'other'
    const start = date(i.startDate), end = date(i.endDate)
    if (c === 'hotel') {
      events.push({ date: start, category: 'checkin', startTime: time(i.startTime), endTime: null })
      if (end) events.push({ date: end, category: 'checkout', startTime: time(i.endTime), endTime: null })
    } else {
      events.push({ date: start, category: c, startTime: time(i.startTime), endTime: end && end !== start ? null : time(i.endTime) })
      // A separate end-day milestone without guessing time zones/durations.
      if (end && end !== start) events.push({ date: end, category: c, startTime: time(i.endTime), endTime: null })
    }
  }
  events.sort((a,b) => {
    const left = [a.date ?? 'z', a.startTime ?? 'z', a.category, a.endTime ?? 'z'].join('|')
    const right = [b.date ?? 'z', b.startTime ?? 'z', b.category, b.endTime ?? 'z'].join('|')
    return left < right ? -1 : left > right ? 1 : 0
  })
  const days: PublicTripDTO['days'] = [], undated: PublicEvent[] = []
  events.forEach((e,n) => {
    const event: PublicEvent = { ordinal: n + 1, category: e.category, label: LABELS[e.category], startTime: e.startTime, endTime: e.endTime }
    if (!e.date) undated.push(event)
    else { let day = days.find(d => d.date === e.date); if (!day) { day = { date: e.date, events: [] }; days.push(day) }; day.events.push(event) }
  })
  return { version: 2, title: 'Программа путешествия', startDate: date(t.startDate), endDate: date(t.endDate), days, undated }
}
export function parsePublicDTO(raw: unknown): PublicTripDTO {
  const p = object(raw)
  if (p.version !== 2 || p.title !== 'Программа путешествия' || !Array.isArray(p.days) || !Array.isArray(p.undated) || p.days.length > 4000) throw new Error('unavailable')
  const allowed = (v: Obj, keys: string[]) => { if (Object.keys(v).some(k => !keys.includes(k))) throw new Error('unavailable') }
  allowed(p, ['version','title','startDate','endDate','days','undated'])
  const optionalDate = (v: unknown) => { if (v !== null && date(v) !== v) throw new Error('unavailable'); return v as string | null }
  let ordinal = 0
  const event = (raw: unknown): PublicEvent => {
    const e = object(raw); allowed(e,['ordinal','category','label','startTime','endTime'])
    if (++ordinal > 4000 || e.ordinal !== ordinal || typeof e.category !== 'string' || !Object.hasOwn(LABELS,e.category) || e.label !== LABELS[e.category as PublicCategory]) throw new Error('unavailable')
    for (const value of [e.startTime,e.endTime]) if (value !== null && time(value) !== value) throw new Error('unavailable')
    return { ordinal, category: e.category as PublicCategory, label: LABELS[e.category as PublicCategory], startTime: e.startTime as string | null, endTime: e.endTime as string | null }
  }
  let last = ''
  const days = p.days.map(raw => {
    const d = object(raw); allowed(d,['date','events'])
    if (date(d.date) !== d.date || typeof d.date !== 'string' || d.date <= last || !Array.isArray(d.events) || !d.events.length) throw new Error('unavailable')
    last = d.date; return { date: d.date, events: d.events.map(event) }
  })
  return { version: 2, title: 'Программа путешествия', startDate: optionalDate(p.startDate), endDate: optionalDate(p.endDate), days, undated: p.undated.map(event) }
}
export function canonical(dto: unknown): string { return JSON.stringify(parsePublicDTO(dto)) }
