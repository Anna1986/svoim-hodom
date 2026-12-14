import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { CATEGORIES, db, eventTypeOf, type Attachment, type Trip } from '../db'
import { buildPlan, type PlanEvent } from '../trip'
import { formatDay, formatShort } from '../format'
import { Attachments, LocalAttachmentLink } from '../components/Attachments'
import { Empty, PageHeader } from '../components/ui'
import { CabinetIcon, type CabinetIconName } from '../components/CabinetIcon'
import { DayDuration, DayParticipants } from '../components/DayEventMeta'
import { DayDatePicker } from '../components/DayDatePicker'
import { DayProgramSheet } from '../components/DayProgramSheet'
import { dayProgramText } from '../dayProgram'
import { MembersSheet } from '../components/MembersSheet'
import { useMapProvider } from '../geo'
import { useTripAccess } from '../members'
import { calendarDate, countdown, dayPosition, directionsUrl, eventPlace, eventSpan, eventState, eventsForDay, highlightEvent, initialDay, overlappingEvents, tripDays, validTimeZone } from '../day'

const dayIcons:Record<string,CabinetIconName>={flight:'plane',transport:'train',hotel:'bed',car:'car',voucher:'ticket',visa:'file-text',insurance:'shield',route:'route',other:'file-text'}

function TicketAction({ files, onChoose }: { files: Attachment[]; onChoose: () => void }) {
  if (!files.length) return null
  return files.length === 1
    ? <LocalAttachmentLink a={files[0]} className="btn btn-soft">Открыть билет</LocalAttachmentLink>
    : <button className="btn btn-soft" onClick={onChoose}>Открыть билет · {files.length}</button>
}
function EventActions({ event, files, onChoose,detailLabel='Подробнее' }: { event: PlanEvent; files: Attachment[]; onChoose: () => void;detailLabel?:string }) {
  const provider = useMapProvider()
  const destination = eventPlace(event)
  const href = directionsUrl(provider, destination)
  return <div className="day-actions">
    <TicketAction files={files} onChoose={onChoose} />
    {href && <a className="btn btn-soft" href={href} target="_blank" rel="noopener noreferrer">Построить маршрут</a>}
    <Link className="btn" to={`/items/${event.item.id}`}>{detailLabel}</Link>
  </div>
}
function NextEvent({ event, kind, trip, selected, today, now, online, files, onChoose }: {
  event: PlanEvent; kind: 'current' | 'next' | 'schedule'; trip: Trip; selected: string; today: string;
  now: number; online: boolean; files: Attachment[]; onChoose: () => void;
}) {
  const span = eventSpan(event, trip)
  const place = eventPlace(event)
  const label = kind === 'current' ? 'Сейчас' : kind === 'next' && selected === today && span.start !== null ? countdown(span.start, now) : selected > today ? 'Первое событие дня' : 'По расписанию'
  return <section className="day-next" aria-label="Ближайшее событие">
    <span className="day-status" role="status">{label}</span>
    <div className="day-next-heading"><CabinetIcon name={dayIcons[event.item.category]} size={24}/><div>
      <p className="muted small">{eventTypeOf(event.item)?.label || CATEGORIES[event.item.category].one}{[CATEGORIES[event.item.category].start, CATEGORIES[event.item.category].end, 'Продолжается'].includes(event.label) && event.label ? ` · ${event.label}` : ''}</p>
      <h2>{event.item.title}</h2>
    </div></div>
    <p className="day-next-time">{['hotel', 'car'].includes(event.item.category) ? event.time || 'Время не указано' : <>
      {event.item.startDate !== selected && `${formatShort(event.item.startDate)} `}{event.item.startTime || 'Время не указано'}
      {event.item.endTime && ` — ${event.item.endDate && event.item.endDate !== event.item.startDate ? `${formatShort(event.item.endDate)} ` : ''}${event.item.endTime}`}
    </>}</p>
    {event.key.endsWith(':carry') && <p className="muted small">{formatShort(event.item.startDate)} {event.item.startTime} — {formatShort(event.item.endDate)} {event.item.endTime}</p>}
    {place.text && <p className="day-address"><CabinetIcon name="map-pin" size={16}/>{place.text}</p>}
    <p className="muted small">{files.length ? `Прикреплено файлов: ${files.length}` : 'Прикреплённых билетов нет'}</p>
    <div className="day-metadata"><DayDuration event={event} trip={trip}/><DayParticipants event={event} tripId={trip.id} online={online}/></div>
    {kind === 'schedule' && selected === today && <p className="muted small">Для точного отсчёта нужны время и известный часовой пояс.</p>}
    <EventActions event={event} files={files} onChoose={onChoose} />
  </section>
}
function FileSheet({ ownerId, title, onClose }: { ownerId: string; title: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    close.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') {
        const links = panel.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)')
        if (!links?.length) return
        const first = links[0], last = links[links.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); previous?.focus() }
  }, [onClose])
  return <div className="sheet-backdrop" onClick={onClose}><div ref={panel} className="sheet day-file-sheet" role="dialog" aria-modal="true" aria-label="Билеты и файлы события" onClick={(e) => e.stopPropagation()}>
    <div className="sheet-head"><h2>{title}</h2><button className="icon-btn" ref={close} onClick={onClose} aria-label="Закрыть список файлов">✕</button></div>
    <Attachments ownerType="item" ownerId={ownerId} readOnly />
  </div></div>
}

export default function MyDay() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const trip = useLiveQuery(async () => (await db.trips.get(id!)) ?? null, [id])
  const items = useLiveQuery(() => db.items.where('tripId').equals(id!).toArray(), [id])
  const files = useLiveQuery(async () => {
    if (!trip || trip.trashedAt || !items?.length) return []
    return db.attachments.where('ownerId').anyOf(items.map((item) => item.id)).filter((a) => a.ownerType === 'item').toArray()
  }, [id, trip?.id, trip?.trashedAt, items?.map((item) => item.id).join('|')])
  const access = useTripAccess(id)
  const [now, setNow] = useState(() => Date.now())
  const [online, setOnline] = useState(() => navigator.onLine)
  const [sharing,setSharing]=useState(false)
  const [programOpen,setProgramOpen]=useState(false)
  const closeProgram=useCallback(()=>setProgramOpen(false),[])
  const [fileOwner, setFileOwner] = useState<string | null>(null)
  const closeFiles = useCallback(() => setFileOwner(null), [])
  const selectedButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const network = () => { setOnline(navigator.onLine); tick() }
    const timer = setInterval(tick, 15000)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('online', network); window.addEventListener('offline', network)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); window.removeEventListener('online', network); window.removeEventListener('offline', network) }
  }, [])
  const today = calendarDate(now, trip?.timeZone)
  const plan = buildPlan(items ?? [])
  const days = trip ? tripDays(trip, plan.byDay.map(([date]) => date), today) : [today]
  const requested = params.get('date') || ''
  const selected = days.includes(requested) ? requested : initialDay(days, today)
  useEffect(() => { selectedButton.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' }); setFileOwner(null);setProgramOpen(false) }, [selected, id])
  if (trip === undefined || items === undefined) return <p className="muted">Загружаем день…</p>
  if (!trip) return <Empty icon="🧳"><p>Поездка не найдена.</p><Link className="btn" to="/trips">К поездкам</Link></Empty>
  if (trip.trashedAt) return <Empty icon="🗑️"><p>Поездка в корзине.</p><Link className="btn" to="/trips">К поездкам</Link>{!access.shared && <Link className="btn" to="/settings/trash">Открыть корзину</Link>}</Empty>
  const events = eventsForDay(plan.byDay, items, selected)
  const timed = events.filter((event) => !!event.time)
  const untimed = events.filter((event) => !event.time)
  const highlight = highlightEvent(events, trip, selected, today, now)
  const conflicts = overlappingEvents(events, trip)
  const fileList = (ownerId: string) => (files ?? []).filter((file) => file.ownerId === ownerId)
  const choose = (date: string) => setParams({ date }, { replace: true })
  const position = dayPosition(trip, selected)
  const selectedIndex = days.indexOf(selected)
  // Long trips retain access to every day via arrows/date picker without thousands of buttons.
  const ribbon = days.length > 90 ? days.slice(Math.max(0, selectedIndex - 15), selectedIndex + 16) : days
  const renderEvent = (event: PlanEvent) => {
    const state = eventState(event, trip, selected, today, now)
    const attachments = fileList(event.item.id)
    const place = eventPlace(event)
    return <li key={event.key} className={`day-entry day-entry-${state}${highlight?.event.key===event.key?' day-entry-nearest':''}`} data-state={state}>
      <div className="event">
        <span className="event-time">{event.time || '—'}{event.timeEnd && <span className="row-sub">{event.timeEnd}</span>}</span>
        <CabinetIcon name={dayIcons[event.item.category]} size={20}/>
        <div className="event-body"><span className="event-label">{eventTypeOf(event.item)?.label || event.label || CATEGORIES[event.item.category].one}</span>
          <Link className="event-title" to={`/items/${event.item.id}`}>{event.item.title}</Link>
          {place.text && <span className="row-sub">{place.text}</span>}
          {highlight?.event.key===event.key&&state!=='current'&&<span className="day-status">Ближайшее событие</span>}
          {state === 'current' && <span className="day-status">Сейчас</span>}
        </div>
      </div>
      <details className="day-entry-details">
        <summary aria-label={`Подробности события: ${event.item.title}`}>Подробнее</summary>
        <div className="day-entry-extra">
          {attachments.length>0&&<p className="row-sub">Файлов: {attachments.length}</p>}
          <div className="day-metadata"><DayDuration event={event} trip={trip}/><DayParticipants event={event} tripId={trip.id} online={online}/></div>
          {state==='past'&&<p className="row-sub">Время уже прошло — это не отметка о выполнении.</p>}
          <EventActions event={event} files={attachments} onChoose={()=>setFileOwner(event.item.id)} detailLabel="Открыть событие"/>
        </div>
      </details>
    </li>
  }
  return <div className="my-day">
    <PageHeader title="Мой день" back={`/trips/${trip.id}`} backLabel="← К поездке">
      <button className="btn btn-primary day-share" onClick={()=>setProgramOpen(true)}><CabinetIcon name="share" size={20}/>Поделиться программой дня</button>
    </PageHeader>
    <h2 className="day-trip-title">{trip.title}</h2>
    <p className="day-selected-date">{new Intl.DateTimeFormat('ru-RU',{weekday:'long'}).format(new Date(`${selected}T12:00:00`))}{position && <span className="pill">{position}</span>}</p>
    {!online && <p className="day-notice" role="status">Нет интернета. План и сохранённые файлы доступны на устройстве. Для внешних карт может понадобиться интернет.</p>}
    {!trip.startDate && !trip.endDate && <p className="muted small">Даты поездки не указаны. Показаны дни с событиями.</p>}
    <nav className="day-ribbon" aria-label="Дни путешествия">{ribbon.map((date) => <button key={date} ref={date === selected ? selectedButton : undefined} className={`day-date ${date === selected ? 'day-date-selected' : ''}`} aria-label={formatDay(date)} aria-pressed={date === selected} aria-current={date === today ? 'date' : undefined} onClick={() => choose(date)}>
      <span>{formatShort(date)}</span><small>{new Intl.DateTimeFormat('ru', { weekday: 'short' }).format(new Date(`${date}T12:00:00`))}{date===today?' · Сегодня':''}</small>
    </button>)}</nav>
    <div className="day-navigation-controls">
    <DayDatePicker days={days} selected={selected} today={today} onChoose={choose}/>
    <div className="day-toolbar">
      {days.includes(today) && selected !== today && <button className="btn btn-soft" onClick={() => choose(today)}>К сегодняшнему дню</button>}
      <Link className="btn btn-soft" to={`/trips/${trip.id}?tab=plan&view=map`}><CabinetIcon name="map" size={20}/>Карта поездки</Link>
    </div>
    </div>
    {!validTimeZone(trip.timeZone) && <p className="muted small">Часовой пояс поездки не указан. Даты выбираются по календарю устройства; время — как в билетах.{access.canEdit && <> <Link className="link" to={`/trips/${trip.id}/edit`}>Указать часовой пояс</Link></>}</p>}
    {trip.startDate && today < trip.startDate && <p className="day-notice">Поездка ещё не началась.</p>}
    {trip.endDate && today > trip.endDate && <p className="day-notice">Поездка завершена.</p>}
    {highlight ? <NextEvent key={highlight.event.key} {...highlight} trip={trip} selected={selected} today={today} now={now} online={online} files={fileList(highlight.event.item.id)} onChoose={() => setFileOwner(highlight.event.item.id)} />
      : events.length > 0 && <p className="day-notice">{selected < today ? 'Этот день уже прошёл. В плане сохранено расписание.' : 'Все события с известным временем на сегодня уже прошли.'} Это не отметка о выполнении.</p>}
    {!!conflicts.length && <aside className="day-conflicts" aria-label="Пересечения событий"><strong>События пересекаются по времени</strong><ul>{conflicts.map(([a, b]) => <li key={`${a.key}/${b.key}`}>{a.item.title} · {b.item.title}</li>)}</ul></aside>}
    <section aria-label="Хронологический план"><div className="day-plan-heading"><h2 className="day-section-title">План дня</h2>{access.canEdit&&<Link className="btn btn-soft" to={`/trips/${trip.id}/add?date=${selected}`}><CabinetIcon name="plus" size={20}/>Добавить событие</Link>}</div>
      {!events.length && <div className="day-empty"><CabinetIcon name="sun" size={32}/><h3>День без спешки</h3><p>На выбранный день ничего не запланировано.</p><Link className="btn" to={`/trips/${trip.id}?tab=plan`}>План поездки</Link></div>}
      {timed.length > 0 && <ul className="events day-events">{timed.map(renderEvent)}</ul>}
    </section>
    {untimed.length > 0 && <section aria-label="События без времени"><h2 className="day-section-title">Без времени</h2><ul className="events day-events">{untimed.map(renderEvent)}</ul></section>}
    {plan.undated.length > 0 && <details className="day-undated"><summary>Без даты · {plan.undated.length}</summary><p className="muted small">Эти записи пока не привязаны к дню.</p><ul>{plan.undated.map((item) => <li key={item.id}><Link className="link" to={`/items/${item.id}`}>{item.title}</Link></li>)}</ul></details>}
    {!access.shared&&!trip.planningDraft&&<details className="day-access-tools"><summary>Доступ к путешествию</summary><p className="muted small">Пригласите попутчика с авторизацией. Публичные ссылки временно недоступны.</p><button className="btn" onClick={()=>setSharing(true)}>Пригласить попутчика</button></details>}
    {programOpen&&<DayProgramSheet text={dayProgramText(selected,events)} onClose={closeProgram}/>}
    {sharing&&<MembersSheet tripId={trip.id} title={trip.title} access={access} onClose={()=>setSharing(false)}/>}
    {fileOwner && <FileSheet ownerId={fileOwner} title={items.find((item) => item.id === fileOwner)?.title || 'Билеты и файлы'} onClose={closeFiles} />}
  </div>
}
