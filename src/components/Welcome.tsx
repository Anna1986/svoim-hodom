import { planningRequestsOpen } from '../planningAvailability'
import { useState, useEffect, useRef } from 'react'
import { TravelExample, ExampleDialog, type ExampleView } from './TravelExample'
import { routes, shanghai } from '../homeExamples'
import { days } from '../format'
/** Public, deterministic content. Imported by Vite at build time: no DB, auth or browser imports. */
export const HOME_TITLE = 'Своим ходом — приложение для планирования путешествий и поездок'
export const HOME_DESCRIPTION = 'Планируйте путешествия онлайн. Создавайте маршруты по дням, храните билеты и бронирования, приглашайте попутчиков и контролируйте расходы. Всё путешествие в одном месте.'
export const HOME_HEADING = ['Билеты, отели и маршрут.', 'Всё путешествие в одном месте.'] as const
export const HOME_SUBTITLE = 'Планируй легко, путешествуй свободно.'
export function PlanningHelpContent({children,footer}: {children?: React.ReactNode;footer?: React.ReactNode}) {
  if(!planningRequestsOpen)return children||footer ? <section className="section">
    <div className="form-actions">{children}</div>
    {footer}
  </section> : null
  return <section className="section planning-help">
    <h2>Помощь в планировании</h2>
    <p className="muted">Подготовим путешествие под ваши даты, бюджет и интересы: маршрут, проживание, места и план по дням.</p>
    <div className="form-actions">
      <a href="#/planning/new" className="btn btn-primary">Заказать план путешествия</a>
      {children}
    </div>
    {footer}
  </section>
}

const benefits = [
  ['calendar', 'План по дням', 'Маршрут, карта и календарь событий'],
  ['ticket', 'Всё в одной поездке', 'Билеты, бронирования и контроль расходов'],
  ['download', 'Доступ офлайн', 'Сохранённый маршрут до конца сеанса'],
  ['users', 'Путешествия вместе', 'Приглашай попутчиков и планируй с ними'],
]

function CreateTrip({primary = false}: {primary?: boolean}) {
  return <a className={'btn btn-primary' + (primary ? ' welcome-cta' : '')} href="#/trips/new">Создать путешествие</a>
}

export function Welcome() {
  const [example, setExample] = useState<ExampleView | null>(null)
  const cards = useRef<HTMLDivElement>(null)
  const [showCovers, setShowCovers] = useState(false)
  useEffect(() => {
    if (!cards.current || !('IntersectionObserver' in window)) {
      setShowCovers(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setShowCovers(true)
        observer.disconnect()
      }
    })
    observer.observe(cards.current)
    return () => observer.disconnect()
  }, [])
  return <div className="welcome">
    <section className="home-hero" aria-labelledby="home-heading">
      <div className="home-copy">
        <h1 id="home-heading">{HOME_HEADING[0]} <span>{HOME_HEADING[1]}</span></h1>
        <p className="welcome-sub">{HOME_SUBTITLE}</p>
        <div className="home-actions">
          <CreateTrip primary />
          <button className="btn btn-soft" aria-haspopup="dialog"
            onClick={() => setExample({trip: shanghai, section: 'plan'})}>Заглянуть в Шанхай</button>
        </div>
      </div>
      <TravelExample open={setExample} />
    </section>
    <ul className="home-benefits" id="benefits" aria-label="Возможности" tabIndex={-1}>
      {benefits.map(([icon, title, text]) => <li key={icon}>
        <span className="home-icon" data-symbol={icon} aria-hidden="true"/>
        <div><h2>{title}</h2><p>{text}</p></div>
      </li>)}
    </ul>
    <section className="home-examples" id="examples" aria-labelledby="examples-title" tabIndex={-1}>
      <h2 id="examples-title">Вдохновись новыми маршрутами</h2>
      <div className="home-cards" ref={cards} data-deferred={!showCovers || undefined}>
        {routes.map(trip => <article key={trip.artwork}>
          <div className="home-art" data-city={trip.artwork} role="img" aria-label={trip.alt}/>
          <div className="home-card-body">
            <div className="home-card-title"><h3>{trip.city}</h3><span>{days(trip.days.length)}</span></div>
            <p>{trip.description}</p>
            <button className="btn btn-soft" aria-haspopup="dialog" aria-label={'Посмотреть маршрут — ' + trip.city}
              onClick={() => setExample({trip, section: 'plan'})}>Посмотреть маршрут</button>
          </div>
        </article>)}
      </div>
    </section>
    <section className="home-finale">
      <h2>Путешествуй своим ходом.</h2>
      <CreateTrip />
    </section>
    {example && <ExampleDialog initial={example} dismiss={() => setExample(null)} />}
  </div>
}
