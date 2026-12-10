export const ORDER_STATUSES = { new: 'Новая', working: 'В работе', clarify: 'Требуется уточнение', ready: 'Готова', cancelled: 'Отменена' } as const
export type OrderStatus = keyof typeof ORDER_STATUSES
export const HOLIDAYS = { beach: 'Пляж', culture: 'Культура и музеи', nature: 'Природа', active: 'Активный отдых', family: 'С детьми', food: 'Гастрономия', relax: 'Спокойный отдых' } as const
export const ORDER_CURRENCIES = ['RUB','USD','EUR','KZT','BYN','GEL','AED','CNY'] as const
export interface PlanningDetails {
  destination: string; origin: string; startDate: string; endDate: string; duration: number;
  adults: number; children: number[]; budget: string; currency: string;
  preferences: string[]; wishes: string;
}
export function emptyPlanningDetails(): PlanningDetails {
  return { destination:'',origin:'',startDate:'',endDate:'',duration:7,adults:1,children:[],budget:'',currency:'RUB',preferences:[],wishes:'' }
}
export function inclusiveDuration(start: string,end: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null
  const a=Date.parse(start+'T00:00:00Z'),b=Date.parse(end+'T00:00:00Z')
  if (!Number.isFinite(a+b) || new Date(a).toISOString().slice(0,10)!==start || new Date(b).toISOString().slice(0,10)!==end || b<a) return null
  return Math.round((b-a)/86400000)+1
}
export function planningProblem(d: PlanningDetails): string {
  if (!d.destination.trim() || d.destination.trim().length>200) return 'Укажите направление, до 200 символов'
  if (!d.origin.trim() || d.origin.trim().length>120) return 'Укажите город отправления, до 120 символов'
  if (!Number.isInteger(d.duration) || d.duration<1 || d.duration>365) return 'Продолжительность — от 1 до 365 дней'
  if (d.startDate && inclusiveDuration(d.startDate,d.startDate)===null) return 'Проверьте дату начала'
  if (d.endDate && inclusiveDuration(d.startDate,d.endDate)!==d.duration) return 'Проверьте даты и продолжительность'
  if (!Number.isInteger(d.adults) || d.adults<1 || d.adults>20) return 'Укажите от 1 до 20 взрослых'
  if (d.children.length>20 || d.children.some(a=>!Number.isInteger(a)||a<0||a>17)) return 'Возраст каждого ребёнка — от 0 до 17 лет'
  if (d.budget && !/^\d{1,12}(\.\d{1,2})?$/.test(d.budget)) return 'Проверьте бюджет: сумма без разделителей тысяч, до двух знаков после точки'
  if (!(ORDER_CURRENCIES as readonly string[]).includes(d.currency)) return 'Выберите валюту'
  if (d.preferences.length>7 || d.preferences.some(p=>!(p in HOLIDAYS))) return 'Проверьте предпочтения отдыха'
  if (d.wishes.length>4000) return 'Пожелания — до 4000 символов'
  return ''
}
