import type { Item } from './db'
const validDate=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date

/** Calendar nights, without converting saved local check-in/out times. */
export function bookingNights(item:Item):number|null {
  if(item.category!=='hotel'||!validDate(item.startDate)||!validDate(item.endDate))return null
  const nights=(Date.parse(item.endDate+'T00:00:00Z')-Date.parse(item.startDate+'T00:00:00Z'))/86400000
  return nights>0?nights:null
}
export function bookingDuration(start:number|null,end:number|null):string {
  if(start===null||end===null||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return ''
  const minutes=Math.round((end-start)/60000)
  return [Math.floor(minutes/60)?`${Math.floor(minutes/60)} ч`:'',minutes%60?`${minutes%60} мин`:''].filter(Boolean).join(' ')
}
