import type { PublicTripDTO, PublicEvent } from '../../supabase/functions/_shared/public-program'
function day(value: string) { return value.split('-').reverse().join('.') }
function Events({events}:{events:PublicEvent[]}) {
  return <ol className="public-program-events">{events.map(e=><li key={e.ordinal}><span className="muted">{e.ordinal}.</span><time>{e.startTime??'Без времени'}{e.endTime?` — ${e.endTime}`:''}</time><span>{e.label}</span></li>)}</ol>
}
export function PublicProgram({dto,heading=true}:{dto:PublicTripDTO;heading?:boolean}) {
  const DayHeading = heading ? 'h3' : 'h2'
  return <section className="public-program" aria-label="Предпросмотр программы">
    {heading&&<h2>{dto.title}</h2>}
    {(dto.startDate||dto.endDate)&&<p>{dto.startDate?day(dto.startDate):'Дата начала не указана'}{dto.endDate?` — ${day(dto.endDate)}`:''}</p>}
    {dto.days.map(d=><section key={d.date}><DayHeading className="public-program-day-heading">{day(d.date)}</DayHeading><Events events={d.events}/></section>)}
    {!!dto.undated.length&&<section><DayHeading className="public-program-day-heading">Без даты</DayHeading><Events events={dto.undated}/></section>}
    {!dto.days.length&&!dto.undated.length&&<p className="muted">В программе пока нет событий.</p>}
  </section>
}
