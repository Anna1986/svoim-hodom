import { BookingCard,bookingIcons } from '../components/BookingCard'
import { PageHeader } from '../components/ui'
import { TripActions } from '../components/TripActions'
import { CabinetIcon, type CabinetIconName } from '../components/CabinetIcon'
import { TripOverview } from '../components/TripOverview'
import { IconSuitcase } from '../components/navigationIcons'
import { formatTicketPrice } from '../money'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { CATEGORIES, CATEGORY_ORDER, db, trashTrip, eventTypeOf, type Category, type Item } from '../db'
import { formatDay, formatRangeShort, formatShort, plural, todayISO } from '../format'
import { buildPlan, fittedDates, fitTripToTickets, tripCountdown, tripPhase } from '../trip'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ShareSheet } from '../components/ShareSheet'
import { MembersSheet } from '../components/MembersSheet'
import { leaveTrip, useTripAccess } from '../members'
import { useSyncState } from '../sync'
import { Empty, Linkify } from '../components/ui'
import { coverFor } from '../covers'
import { CatIcon, IconBack, IconCalendar, IconChevron, IconClock, IconList, IconPin, IconTicket } from '../components/icons'
import { PackingList } from '../components/PackingList'
import { PlanCalendar } from '../components/PlanCalendar'
import { prettyStation } from '../stations'
import type { PlanEvent } from '../trip'

const categoryIcons:Record<Category,CabinetIconName>={flight:'plane',transport:'train',hotel:'bed',car:'car',voucher:'ticket',visa:'file-text',insurance:'shield',route:'route',other:'file-text'}

const bookingEmptyCopy:Record<Exclude<Category,'route'>,{title:string;body:string}>={
 flight:{title:'Авиабилетов пока нет',body:'Загрузите авиабилет в PDF или фото либо добавьте рейс вручную.'},
 transport:{title:'Билетов на поезд или автобус пока нет',body:'Добавьте билет с датами и пунктами отправления и прибытия.'},
 hotel:{title:'Бронирований проживания пока нет',body:'Загрузите подтверждение бронирования или заполните данные жилья вручную.'},
 car:{title:'Бронирований авто пока нет',body:'Добавьте подтверждение аренды и время получения и возврата автомобиля.'},
 voucher:{title:'Билетов на мероприятия пока нет',body:'Добавьте экскурсию, посещение музея или другое событие.'},
 visa:{title:'Виз пока нет',body:'Добавьте визовые данные и файл, если они понадобятся в поездке.'},
 insurance:{title:'Страховок пока нет',body:'Добавьте страховой полис и сроки его действия.'},
 other:{title:'Других бронирований пока нет',body:'Добавьте нужную запись вручную или прикрепите подтверждение.'},
}

const TripMap = lazy(() => import('../components/TripMap'))

function placeLine(item: Item): string {
  const pretty = (p: string) => (item.category === 'transport' && p ? prettyStation(p) : p)
  const from = pretty(item.place), to = pretty(item.placeTo)
  if (from && to) return `${from} → ${to}`
  return from || to
}

/** Номер дня поездки и сколько дней всего. */
function dayNo(trip: { startDate: string }, date: string): number {
  if (!trip.startDate) return 0
  return Math.round((new Date(date + 'T12:00:00').getTime() - new Date(trip.startDate + 'T12:00:00').getTime()) / 864e5) + 1
}

function ItemRow({ item, fileCount }: { item: Item; fileCount: number }) {
  const when = item.startDate
    ? `${formatShort(item.startDate)}${item.startTime ? ' ' + item.startTime : ''}` +
      (item.endDate && item.endDate !== item.startDate ? ` — ${formatShort(item.endDate)}` : '')
    : ''
  return (
    <Link to={`/items/${item.id}`} className="row">
      <CatIcon c={item.category} size={44} className="row-img" />
      <span className="row-body">
        {eventTypeOf(item) && <span className="event-label">{eventTypeOf(item)!.icon} {eventTypeOf(item)!.label}</span>}
        <span className="row-title">{item.title}</span>
        {formatTicketPrice(item.ticketPrice) && <span className="row-sub">{formatTicketPrice(item.ticketPrice)}{item.category === 'hotel' && ' · за весь период'}</span>}
        {placeLine(item) && <span className="row-sub">{placeLine(item)}</span>}
        {when && <span className="row-sub">{when}</span>}
      </span>
      {fileCount > 0 && <span className="row-files">📎{fileCount}</span>}
    </Link>
  )
}

export default function TripView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  // Слева — «Брони и билеты» (по умолчанию), справа — план
  const requestedTab = params.get('tab')
  const tab = requestedTab === 'plan' || requestedTab === 'packing' ? requestedTab : 'folders'
  const view = params.get('view') === 'calendar' ? 'calendar' : params.get('view') === 'map' ? 'map' : 'list'
  const folder = params.get('folder') as Category | null
  const overview = !requestedTab && !folder
  const selectedCategory=useRef<HTMLAnchorElement>(null)
  const bookingFolder=tab==='folders'&&!!folder&&folder!=='route'&&!!CATEGORIES[folder]

  const trip = useLiveQuery(async () => (await db.trips.get(id!)) ?? null, [id])
  const items = useLiveQuery(() => db.items.where('tripId').equals(id!).toArray(), [id])
  const fileCounts = useLiveQuery(async () => {
    const ids = (await db.items.where('tripId').equals(id!).primaryKeys()) as string[]
    const counts: Record<string, number> = {}
    if (ids.length) {
      await db.attachments.where('ownerId').anyOf(ids).each((a) => { counts[a.ownerId] = (counts[a.ownerId] ?? 0) + 1 })
    }
    return counts
  }, [id])
  const [sharing, setSharing] = useState(false)
  const [membersOpen, setMembersOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [leaveErr, setLeaveErr] = useState('')
  const access = useTripAccess(id)
  const sync = useSyncState()

  // Билеты могли прийти с другого устройства или появиться раньше этой функции — подгоняем даты.
  useEffect(() => {
    if (!trip || trip.trashedAt || !items || !access.canEdit) return
    const next = fittedDates(trip, items)
    if (next.startDate !== trip.startDate || next.endDate !== trip.endDate) void fitTripToTickets(trip.id)
  }, [trip, items, access.canEdit])

  useEffect(()=>{if(bookingFolder)selectedCategory.current?.scrollIntoView?.({block:'nearest',inline:'center'})},[folder,bookingFolder,trip?.id])

  if (trip === undefined || !items || !fileCounts) return <div className="route-loading" role="status">Загружаем путешествие…</div>
  if (trip === null) {
    return <section className="cabinet-empty"><IconSuitcase size={36}/><h1>Поездка не найдена.</h1><Link to="/trips" className="btn">К поездкам</Link></section>
  }

  if (trip.trashedAt) return <section className="cabinet-empty"><IconSuitcase size={36}/><h1>Поездка в корзине.</h1><Link to="/settings/trash" className="btn">Открыть корзину</Link></section>
  const countdown = tripCountdown(trip)
  const { byDay, undated } = buildPlan(items)
  const today = todayISO()
  const nextKey = byDay.flatMap(([, ev]) => ev).find((e) => e.date >= today)?.key

  async function remove() {
    if (!window.confirm(`Переместить поездку «${trip!.title}» в корзину? Брони и файлы сохранятся.`)) return
    await trashTrip(trip!.id)
    navigate('/trips', { replace: true })
  }

  // Участник выходит из чужой поездки (второе нажатие — подтверждение)
  async function leave() {
    setLeaveErr('')
    if (!leaving) { setLeaving(true); return }
    try {
      await leaveTrip(trip!.id)
      navigate('/trips', { replace: true })
    } catch (e) { setLeaveErr((e as Error).message); setLeaving(false) }
  }

  function renderEvents(events: PlanEvent[]) {
    return (
      <ul className="events">
        {events.map((e) => (
          <li key={e.key}>
            <Link to={`/items/${e.item.id}`} className={`event ${e.key === nextKey ? 'event-next' : ''}`}>
              <span className="event-time">
                {e.time || '—'}
                {e.timeEnd && <small>{e.timeEnd}</small>}
              </span>
              <CatIcon c={e.item.category} size={40} className="event-img" />
              <span className="event-body">
                {e.label && <span className="event-label">{e.label}</span>}
                <span className="event-title">{e.item.title}</span>
                {placeLine(e.item) && <span className="row-sub">{placeLine(e.item)}</span>}
              </span>
              {fileCounts![e.item.id] > 0 && <span className="row-files">📎</span>}
            </Link>
          </li>
        ))}
      </ul>
    )
  }

  const addLink = folder ? `/trips/${trip.id}/items/new?category=${folder}` : `/trips/${trip.id}/add`

  return (
    <div className={overview?'route-cabinet cabinet-trip':bookingFolder?'booking-page':undefined}>
      {!overview&&!bookingFolder&&<div className="hero-top" style={{ flexWrap: 'wrap', rowGap: 10 }}>
        <Link to="/trips" className="hero-back"><IconBack size={18} /> Поездки</Link>
        <span className="hero-actions" style={{ flexWrap: 'wrap', justifyContent: 'flex-end', rowGap: 8 }}>
          {!trip.planningDraft && <button className="hero-back share-btn" onClick={() => setMembersOpen(true)}>👥 Участники</button>}
          {!access.shared && !trip.planningDraft && <button className="hero-back share-btn" onClick={() => setSharing(true)}>⤴︎ Поделиться</button>}
        </span>
      </div>}
      {trip.planningOrderId && <Link className="banner" to={`${access.shared?'/planning':'/admin/orders'}/${trip.planningOrderId}`}>{trip.planningDraft?'Черновик заказа · вернуться к заявке и передаче':'Путешествие по заявке · открыть заявку'}</Link>}
      {membersOpen && <MembersSheet tripId={trip.id} title={trip.title} access={access} onClose={() => setMembersOpen(false)} />}
      {sharing && <ShareSheet tripId={trip.id} title={trip.title} onClose={() => setSharing(false)} />}
      {overview?<TripOverview trip={trip} items={items} access={access} onMembers={()=>setMembersOpen(true)} onShare={()=>setSharing(true)} actions={<TripActions tripId={trip.id} access={access} leaving={leaving} onRemove={()=>void remove()} onLeave={()=>void leave()}/>}/>:bookingFolder?<>
        <PageHeader title={CATEGORIES[folder!].label} back={`/trips/${trip.id}`} backLabel={`← ${trip.title}`}>{access.canEdit&&<Link className="btn btn-primary booking-add-top" to={addLink}>Добавить {CATEGORIES[folder!].add}</Link>}</PageHeader>
        <p className="booking-trip-dates">{formatRangeShort(trip.startDate,trip.endDate)}</p>
        <nav className="booking-category-nav" aria-label="Категории билетов и бронирований">{CATEGORY_ORDER.filter(c=>c!=='route').map(c=><Link key={c} ref={folder===c?selectedCategory:undefined} to={`/trips/${trip.id}?folder=${c}`} aria-current={folder===c?'page':undefined}><CabinetIcon name={bookingIcons[c]} size={18}/>{CATEGORIES[c].label}<span>{items.filter(i=>i.category===c).length}</span></Link>)}</nav>
        <details className="booking-trip-tools"><summary>Действия с путешествием</summary><div className="booking-trip-actions">{!trip.planningDraft&&<button className="btn" onClick={()=>setMembersOpen(true)}>Попутчики</button>}{!access.shared&&!trip.planningDraft&&<button className="btn" onClick={()=>setSharing(true)}>Предоставить доступ к путешествию</button>}{access.canEdit&&<Link className="btn" to={`/trips/${trip.id}/edit`}>Изменить путешествие</Link>}{access.shared?<button className="btn" onClick={leave}>{leaving?'Точно выйти из поездки?':'Выйти из поездки'}</button>:<button className="btn btn-danger" onClick={remove}>В корзину — путешествие</button>}</div></details>
      </>:<>
      <header className="hero">
        <img className="cover-img" src={coverFor(trip).src} alt="" style={{ objectPosition: coverFor(trip).position }} />
        <div className="cover-fade" />
        <div className="hero-content">
          <h1 className="hero-title">{trip.title}</h1>
          {trip.destination && <div className="hero-row"><IconPin /> {trip.destination}</div>}
          {(trip.startDate || trip.endDate) && <div className="hero-row"><IconCalendar className="ic-blue" /> {formatRangeShort(trip.startDate, trip.endDate)}</div>}
          {countdown && <span className={`hero-pill hero-pill-${tripPhase(trip)}`}><IconClock /> {countdown}</span>}
        </div>
      </header>
      <div className="trip-shortcuts">
        <Link to={`/trips/${trip.id}/today`} className="btn btn-soft">☀️ Мой день — план на сегодня</Link>
        <Link to={`/trips/${trip.id}/budget`} className="btn btn-soft">💰 Бюджет</Link>
      </div>

      </>}

      {!overview&&access.shared && (
        <div className="shared-note">👥 Общая поездка · {access.canEdit ? 'вы можете добавлять и менять брони' : 'только просмотр'}</div>
      )}
      {sync.ready && !sync.user && items.length > 0 && (
        <Link to="/settings" className="banner">☁️ Сохраните поездку в аккаунте — чтобы не потерять её и открыть на другом устройстве →</Link>
      )}

      {!overview&&!bookingFolder&&<div className="tabs trip-tabs" role="tablist" aria-label="Разделы поездки">
        <button role="tab" aria-selected={tab === 'folders'} className={`tab ${tab === 'folders' ? 'tab-active' : ''}`} onClick={() => setParams({}, { replace: true })}>
          {overview?<IconSuitcase size={20}/>:<IconTicket size={20}/>} Брони и билеты
        </button>
        <button role="tab" aria-selected={tab === 'plan'} className={`tab ${tab === 'plan' ? 'tab-active' : ''}`} onClick={() => setParams({ tab: 'plan', ...(view !== 'list' ? { view } : {}) }, { replace: true })}>
          <IconCalendar size={20} /> План
        </button>
        <button role="tab" aria-selected={tab === 'packing'} className={`tab ${tab === 'packing' ? 'tab-active' : ''}`} onClick={() => setParams({ tab: 'packing' }, { replace: true })}>
          <IconList size={20} /> Взять с собой
        </button>
      </div>}

      {tab === 'packing' && <PackingList key={trip.id} trip={trip} canEdit={access.canEdit} />}

      {tab === 'plan' && (
        items.length === 0 ? (
          <Empty icon="🗺️">
            <p>Добавьте билеты, жильё и экскурсии — план по дням соберётся сам.</p>
            {access.canEdit && <Link to={`/trips/${trip.id}/add`} className="btn btn-primary">Добавить бронь</Link>}
          </Empty>
        ) : (
          <div className="plan">
            <div className="view-toggle">
              <button className={view === 'list' ? 'active' : ''} onClick={() => setParams({ tab: 'plan' }, { replace: true })}><IconList /> По дням</button>
              <button className={view === 'calendar' ? 'active' : ''} onClick={() => setParams({ tab: 'plan', view: 'calendar' }, { replace: true })}><IconCalendar size={18} /> Календарь</button>
              <button className={view === 'map' ? 'active' : ''} onClick={() => setParams({ tab: 'plan', view: 'map' }, { replace: true })}><IconPin /> Карта</button>
            </div>
            {view === 'map' ? (
              <Suspense fallback={<p className="muted">Загружаем карту…</p>}>
                <TripMap trip={trip} items={items} />
              </Suspense>
            ) : view === 'calendar' ? (
              <PlanCalendar byDay={byDay} start={trip.startDate} end={trip.endDate} items={items} renderDay={(_, events) => renderEvents(events)} />
            ) : (
              byDay.map(([date, events]) => (
                <section key={date} className={`day ${date < today ? 'day-past' : ''} ${date === today ? 'day-today' : ''}`}>
                  <h3 className="day-title">
                    {formatDay(date)}
                    {date === today && <span className="pill pill-current">сегодня</span>}
                  </h3>
                  {renderEvents(events)}
                </section>
              ))
            )}
            {view !== 'map' && undated.length > 0 && (
              <section className="day">
                <h3 className="day-title">Без даты</h3>
                <div className="rows">{undated.map((it) => <ItemRow key={it.id} item={it} fileCount={fileCounts[it.id] ?? 0} />)}</div>
              </section>
            )}
            {view !== 'map' && items.some((i) => !CATEGORIES[i.category].inPlan) && (
              <p className="muted small">Визы и страховки — во вкладке «Брони и билеты».</p>
            )}
          </div>
        )
      )}

      {overview&&<h2 className="cabinet-categories-heading">Билеты и бронирования</h2>}
      {tab === 'folders' && !folder && (
        <div className="folders">
          {CATEGORY_ORDER.map((c) => {
            const n = c === 'route' ? (trip.startDate && trip.endDate ? dayNo(trip, trip.endDate) : byDay.length) : items.filter((i) => i.category === c).length
            return (
              <button key={c} className="folder" onClick={() => setParams({ folder: c })}>
                {overview ? <CabinetIcon name={categoryIcons[c]}/> : <CatIcon c={c} size={76} className="folder-img" />}
                <span className="folder-count">{n}</span>
                <span className="folder-foot">
                  <span className="folder-label">{CATEGORIES[c].label}</span>
                  <IconChevron size={18} className="folder-chevron" />
                </span>
              </button>
            )
          })}
        </div>
      )}

      {tab === 'folders' && folder === 'route' && (
        <section>
          <button className="back back-btn" onClick={() => setParams({}, { replace: true })}>← Все брони и билеты</button>
          <h2 className="folder-heading"><CatIcon c="route" size={48} /> Маршрут</h2>
          {byDay.length === 0 ? (
            <p className="muted">Маршрут соберётся сам из билетов, жилья и событий с датами.</p>
          ) : (
            <>
              <div className="view-toggle">
                <button className={params.get('rview') !== 'map' ? 'active' : ''} onClick={() => setParams({ folder: 'route' }, { replace: true })}><IconList /> По дням</button>
                <button className={params.get('rview') === 'map' ? 'active' : ''} onClick={() => setParams({ folder: 'route', rview: 'map' }, { replace: true })}><IconPin /> На карте</button>
              </div>
              {params.get('rview') === 'map' ? (
                <Suspense fallback={<p className="muted">Загружаем карту…</p>}>
                  <TripMap trip={trip} items={items} />
                </Suspense>
              ) : (
                <>
                  <p className="muted small route-summary">
                    {(() => {
                      const total = trip.startDate && trip.endDate ? dayNo(trip, trip.endDate) : byDay.length
                      return `${total} ${plural(total, 'день', 'дня', 'дней')} · ${formatRangeShort(trip.startDate || byDay[0][0], trip.endDate || byDay[byDay.length - 1][0])}`
                    })()}
                  </p>
                  {byDay.map(([date, events], i) => (
                    <section key={date} className={`day ${date < today ? 'day-past' : ''} ${date === today ? 'day-today' : ''}`}>
                      <h3 className="day-title">
                        {dayNo(trip, date) > 0 ? `День ${dayNo(trip, date)}` : `День ${i + 1}`} · {formatDay(date)}
                        {date === today && <span className="pill pill-current">сегодня</span>}
                      </h3>
                      {renderEvents(events)}
                    </section>
                  ))}
                </>
              )}
            </>
          )}
          {(() => {
            const own = items.filter((i) => i.category === 'route')
            return (
              <section className="section">
                <h2>Свои маршруты</h2>
                {own.length > 0
                  ? <div className="rows">{own.map((it) => <ItemRow key={it.id} item={it} fileCount={fileCounts[it.id] ?? 0} />)}</div>
                  : <p className="muted small">Прогулки, треки, маршруты на машине — со ссылкой на карту или файлом.</p>}
                {access.canEdit && <Link to={addLink} className="btn btn-soft add-inline">+ Добавить маршрут</Link>}
              </section>
            )
          })()}
        </section>
      )}

      {tab === 'folders' && folder && folder !== 'route' && CATEGORIES[folder] && (
        <section>
          <h2 className="route-sr-only">Список билетов и бронирований</h2>
          {(() => {
            const list = items
              .filter((i) => i.category === folder)
              .sort((a, b) => (a.startDate + a.startTime || '9').localeCompare(b.startDate + b.startTime || '9'))
            return list.length ? (
              <div className="booking-list">{list.map((it) => <BookingCard key={it.id} item={it}/>)}</div>
            ) : (
              <div className="booking-empty"><CabinetIcon name={bookingIcons[folder]} size={32}/><h3>{bookingEmptyCopy[folder].title}</h3><p className="muted small">{access.canEdit?bookingEmptyCopy[folder].body:'Записи появятся здесь после добавления организатором.'}</p></div>
            )
          })()}
          {access.canEdit && <Link to={addLink} className="btn btn-soft add-inline">+ Добавить {CATEGORIES[folder].add}</Link>}
        </section>
      )}

      {trip.notes && (
        <section className="section notes-section">
          <h2>Заметки</h2>
          <p className="description"><Linkify text={trip.notes} /></p>
        </section>
      )}

      {!overview&&!bookingFolder&&<div className="form-actions page-actions">
        {access.canEdit && <Link to={`/trips/${trip.id}/edit`} className="btn">Изменить</Link>}
        {access.shared
          ? <button className="btn btn-danger" onClick={leave}>{leaving ? 'Точно выйти из поездки?' : 'Выйти из поездки'}</button>
          : <button className="btn btn-danger" onClick={remove}>В корзину</button>}
      </div>}
      {leaveErr && <div className="error">{leaveErr}</div>}

    </div>
  )
}
