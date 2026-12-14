import type { Category, EventType } from './db'
import type { PlanEvent } from './trip'

/** Locale-independent display. Never interprets arbitrary text as a date. */
export function russianDayDate(date: string): string {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return 'Дата не указана'
  const parsed=new Date(date+'T12:00:00Z')
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)return 'Дата не указана'
  const [year,month,day]=date.split('-')
  return `${day}.${month}.${year}`
}
// Deliberate export allowlist, independent of free-form labels or future UI configuration.
const categories:Record<Category,{one:string;start:string;end:string}>={
 flight:{one:'Авиабилет',start:'Вылет',end:'Прилёт'},transport:{one:'Билет',start:'Отправление',end:'Прибытие'},
 hotel:{one:'Бронь жилья',start:'Заселение',end:'Выезд'},car:{one:'Аренда авто',start:'Получение',end:'Возврат'},
 voucher:{one:'Событие',start:'Начало',end:'Окончание'},visa:{one:'Виза',start:'Действует с',end:'Действует до'},
 insurance:{one:'Страховка',start:'Действует с',end:'Действует до'},route:{one:'Маршрут',start:'Дата',end:''},other:{one:'Запись',start:'Дата',end:'Дата окончания'},
}
const eventTypes:Record<EventType,string>={tour:'Экскурсия',museum:'Музей',theatre:'Театр',concert:'Концерт',show:'Шоу',restaurant:'Ресторан',cafe:'Кафе',bar:'Бар',party:'Вечеринка',sport:'Спорт',spa:'СПА',other:'Другое'}
const safeTime=(time:string)=>typeof time==='string'&&time.length===5&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)?time:''
/** Export only allowlisted static labels and validated date/time. Never free-form item data. */
export function dayProgramText(date:string,events:PlanEvent[]):string {
  const lines=events.map(event=>{
    const category=Object.hasOwn(categories,event.item.category)?categories[event.item.category]:categories.other
    const type=event.item.category==='voucher'&&event.item.eventType&&Object.hasOwn(eventTypes,event.item.eventType)?eventTypes[event.item.eventType as EventType]:''
    const milestone=[category.start,category.end,'Продолжается'].filter(Boolean).includes(event.label)?event.label:''
    const label=type||milestone||category.one
    const start=safeTime(event.time),end=safeTime(event.timeEnd)
    return `${start?start+(end?'–'+end:''):'Без времени'} — ${label}`
  })
  return [`Программа дня · ${russianDayDate(date)}`,...(lines.length?lines:['События не запланированы.'])].join('\n')
}
