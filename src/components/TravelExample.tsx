import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { days } from '../format'
import { type ExampleTrip, shanghai } from '../homeExamples'
import { formatMoneyTotal, formatTicketPrice, tripBudget, type TicketPrice } from '../money'

const ExampleMap = lazy(() => import('./ExampleMap').then(
  m => ({default: m.ExampleMap}),
  () => ({default: () => <p role="status">Не удалось загрузить карту. Проверьте соединение и обновите страницу. Маршрут по дням доступен.</p>}),
))

const sections = [
  { id: 'flights', icon: 'plane', label: 'Билеты' },
  { id: 'stay', icon: 'bed', label: 'Проживание' },
  { id: 'plan', icon: 'calendar', label: 'Маршрут по дням' },
  { id: 'map', icon: 'map', label: 'Карта' },
  { id: 'budget', icon: 'wallet', label: 'Бюджет' },
  { id: 'packing', icon: 'backpack', label: 'Список вещей' },
] as const
export type ExampleView = { trip: ExampleTrip; section: typeof sections[number]['id'] }

export function TravelExample({open}: {open: (view: ExampleView) => void}) {
  return <div className="home-scene">
    <img className="home-panorama" src="./images/shanghai-pencil.webp"
      srcSet="./images/shanghai-780.webp 780w, ./images/shanghai-1290.webp 1290w, ./images/shanghai-pencil.webp 1680w"
      sizes="(min-width: 1440px) 1008px, (min-width: 1000px) 70vw, (min-width: 768px) 62vw, 100vw"
      width="1680" height="934"
      alt="Вид с набережной Вайтань на башню «Восточная жемчужина» и небоскрёбы Пудуна" fetchPriority="high"/>
    <article className="home-pass" aria-label="Пример путешествия в Шанхай">
      <header>
        <span className="home-art" data-city={shanghai.artwork}/>
        <div><h2>{shanghai.city}</h2><p>{days(shanghai.days.length)}</p></div>
      </header>
      <div className="home-pass-links">
        {sections.filter(s => s.id !== 'map').map(s =>
          <button key={s.id} aria-haspopup="dialog" onClick={() => open({trip: shanghai, section: s.id})}>
            <span className="home-icon" data-symbol={s.icon} aria-hidden="true"/>{s.label}
          </button>)}
      </div>
    </article>
  </div>
}

const rub = (amount: number): TicketPrice => ({currency: 'RUB', amountMinor: amount * 100})
const tickets = [
  { from: 'Москва', to: 'Шанхай', departure: '22:40, 11 мая', arrival: '12:10, 12 мая', cost: rub(28500) },
  { from: 'Шанхай', to: 'Москва', departure: '16:00, 16 мая', arrival: '20:30, 16 мая', cost: rub(26700) },
]
const stay = rub(24000)
const costs = tripBudget('demo', [
  ...tickets.map(ticket => ({category: 'Авиабилеты', ticketPrice: ticket.cost})),
  {category: 'Проживание', ticketPrice: stay},
  {category: 'Еда', ticketPrice: rub(12500)},
  {category: 'Билеты в музеи и на смотровые', ticketPrice: rub(6500)},
  {category: 'Городской транспорт', ticketPrice: rub(2800)},
].map(item => ({...item, tripId: 'demo'})))

function Reservations({flights}: {flights: boolean}) {
  return <div className="example-bookings">
    {flights ? tickets.map(ticket => <article key={ticket.from}>
      <h3>{ticket.from} → {ticket.to}</h3>
      <p>{ticket.from === 'Москва' ? 'Шереметьево → Пудун' : 'Пудун → Шереметьево'}</p>
      <div><strong>{ticket.departure}</strong><strong>{ticket.arrival}</strong></div>
      <p>Прямой рейс · {formatTicketPrice(ticket.cost)}</p>
    </article>) : <article>
      <h3>Отель у набережной Вайтань</h3>
      <p>Район Хуанпу, рядом с метро East Nanjing Road</p>
      <div><span>Заезд<br/><strong>12 мая, 15:00</strong></span><span>Выезд<br/><strong>16 мая, 11:00</strong></span></div>
      <p>4 ночи · {formatTicketPrice(stay)} за весь период</p>
    </article>}
    <p>Время местное. Расписание и цены приведены для примера.</p>
  </div>
}

function Budget() {
  const total = costs.totals[0]
  return <section className="example-budget">
    <h3>Расходы на одного</h3>
    <dl>{costs.groups.map(({category, totals: [sum]}) =>
      <div key={category}><dt>{category}</dt><dd>{formatMoneyTotal(sum)}</dd>
        <progress value={Number(sum.amountMinor)} max={Number(total.amountMinor)} aria-label={category}/></div>)}</dl>
    <strong>Всего <span>{formatMoneyTotal(total)}</span></strong>
    <p>Все суммы условные. Билеты и отель уже входят в итог.</p>
  </section>
}

const packing = ['Загранпаспорт', 'Страховка', 'Удобная обувь', 'Лёгкая куртка', 'Переходник для розетки', 'Зарядное устройство']

export function ExampleDialog({initial, dismiss}: {initial: ExampleView; dismiss: () => void}) {
  const ref = useRef<HTMLDialogElement>(null)
  const {trip} = initial
  const [section, setSection] = useState(initial.section)
  const [day, select] = useState(0)
  const [packed, setPacked] = useState(packing.slice(0, 2))
  const current = trip.days[day]
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog className="example-dialog" ref={ref} aria-labelledby="example-city" onClose={dismiss}
    onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
    <div className="example-inner">
      <header>
        <span className="home-art" data-city={trip.artwork}/>
        <div>
          <p>Пример путешествия</p>
          <h2 id="example-city">{trip.city}</h2>
          <p>{days(trip.days.length)}{trip === shanghai && ' · ' + trip.description}</p>
        </div>
        <button className="example-close" aria-label="Закрыть пример" onClick={() => ref.current?.close()}>×</button>
      </header>
      <div className="example-sections" data-compact={trip!==shanghai||undefined} role="group" aria-label="Разделы путешествия">
        {sections.filter(s=>trip===shanghai||s.id==="plan"||s.id==="map").map(s => <button key={s.id} aria-pressed={section===s.id} onClick={() => setSection(s.id)}>
          <span className="home-icon" data-symbol={s.icon} aria-hidden="true"/>{s.label}
        </button>)}
      </div>
      <div className="example-body">
        {(section === 'plan' || section === 'map') && <>
            <div className="example-days" role="group" aria-label="Дни путешествия">
              {trip.days.map((d,i) => <button key={d.title} aria-pressed={day===i} onClick={() => select(i)}>День {i+1}</button>)}
            </div>
          <div aria-live="polite">
            <h3>{section === 'map' ? 'День '+(day+1)+'. ' : ''}{current.title}</h3>
            {section==='map'?<Suspense fallback={<p role="status">Загружаем карту…</p>}><ExampleMap key={day} trip={trip} day={day}/></Suspense>:<ol className="example-timeline">{current.visits.map(([time, title, detail]) =>
              <li key={time}><time>{time}</time><div><strong>{title}</strong><p>{detail}</p></div></li>)}</ol>}
          </div>
        </>}
        {(section === 'flights' || section === 'stay') && <Reservations flights={section === 'flights'}/>}
        {section === 'budget' && <Budget />}
        {section === 'packing' && <section className="example-packing">
          <h3 aria-live="polite">Собрано {packed.length} из {packing.length}</h3>
          <progress value={packed.length} max={packing.length} aria-label="Готовность"/>
          {packing.map(item => <label key={item}><input type="checkbox" checked={packed.includes(item)}
            onChange={e => setPacked(e.target.checked ? [...packed, item] : packed.filter(v => v !== item))}/><span>{item}</span></label>)}
          <p>Отметки сохраняются, пока открыт пример.</p>
        </section>}
      </div>
    </div>
  </dialog>
}
