import { planningRequestsOpen } from '../planningAvailability'
import { reachGoalOnce } from '../analytics'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { db, newId } from '../db'
import {DestinationPhoto} from '../components/DestinationPhoto'
import {CabinetIcon} from '../components/CabinetIcon'
import { aviasalesHot, aviasalesSearch, customDestination, matchesDestination, REGIONS, DESTINATIONS, HOME_CITIES, loadHome, MOODS, setHome, type Destination, type Mood, type Place } from '../explore'
import { formatRangeShort } from '../format'
import { useSyncState } from '../sync'
import { PageHeader } from '../components/ui'

function isoIn(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function DestCard({ d, depart, ret, origin, onPlan }: { d: Destination; depart: string; ret: string; origin: Place | null; onPlan: (d: Destination) => void }) {
  return (
    <li className="deal">
      <div className="deal-cover">
        <DestinationPhoto destination={d}/>
        <div className="deal-info">
          <h3 className="deal-city">{d.city}</h3>
          {d.country !== d.city && <div className="destination-country"><CabinetIcon name="map-pin" size={15}/> {d.country}</div>}
          <div className="deal-blurb">{d.blurb}</div>
        </div>
      </div>
      <div className="deal-actions">
        {origin && !d.custom ? <a className="btn btn-soft" href={aviasalesSearch(origin.code, d.code, depart, ret)} target="_blank" rel="noopener">Билеты ↗</a> : <span className="muted small">{d.custom ? 'Билеты ищутся отдельно' : 'Выберите город вылета для билетов'}</span>}
        <button className="btn" onClick={() => onPlan(d)}>Запланировать</button>
      </div>
    </li>
  )
}

export default function Explore() {
  const sync = useSyncState()
  const navigate = useNavigate()
  const [home, setHomeState] = useState<Place | null | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [region, setRegion] = useState('')
  const [custom, setCustom] = useState<Destination[]>([])
  const [city, setCity] = useState('')
  const [country, setCountry] = useState('')
  const [error, setError] = useState('')
  const customKey = `explore:custom:${sync.user?.id || 'guest'}`
  useEffect(() => {
    try {
      const valid=(rows: Destination[])=>rows.filter(d=>d.custom && d.code?.startsWith('custom:') && typeof d.city==='string')
      const own=valid(JSON.parse(localStorage.getItem(customKey)||'[]'))
      const guest=sync.user?valid(JSON.parse(localStorage.getItem('explore:custom:guest')||'[]')):[]
      const merged=[...new Map([...own,...guest].map(d=>[d.code,d])).values()]
      if(sync.user&&guest.length){localStorage.setItem(customKey,JSON.stringify(merged));localStorage.removeItem('explore:custom:guest')}
      setCustom(merged)
    } catch { setCustom([]) }
  }, [customKey])
  function saveCustom(e: React.FormEvent) {
    e.preventDefault(); setError('')
    try {
      const d = customDestination(city, country, newId())
      const next = [...custom.filter(v => `${v.city}|${v.country}`.toLowerCase() !== `${d.city}|${d.country}`.toLowerCase()), d]
      localStorage.setItem(customKey, JSON.stringify(next)); setCustom(next); setRegion('Свои направления'); setQuery(''); setMood(''); setCity(''); setCountry('')
    } catch (e) { setError((e as Error).message) }
  }
  const [mood, setMood] = useState<Mood | ''>('')
  const [depart, setDepart] = useState(() => isoIn(30))
  const [ret, setRet] = useState(() => isoIn(37))

  useEffect(() => { loadHome().then(setHomeState) }, [sync.user?.id])

  async function pickHome(code: string) {
    const p = HOME_CITIES.find((c) => c.code === code)
    if (!p) return
    setHomeState(p)
    await setHome(p)
  }

  async function plan(d: Destination) {
    const id = newId()
    const now = Date.now()
    await db.trips.add({
      id,
      title: d.city,
      destination: d.country && d.country !== d.city ? `${d.city}, ${d.country}` : d.city,
      startDate: depart,
      endDate: ret,
      notes: home && !d.custom ? `Билеты из города ${home.name}: ${aviasalesSearch(home.code, d.code, depart, ret)}` : '',
      cover: d.cover,
      createdAt: now,
      updatedAt: now,
    })
    reachGoalOnce('trip_created', id)
    navigate(`/trips/${id}`)
  }

  if (home === undefined) return null

  const list = [...DESTINATIONS, ...custom].filter((d) => d.code !== home?.code && (!mood || d.moods.includes(mood)) && (!region || d.region === region) && matchesDestination(d, query))

  return (
    <div className="planner-page explore-page">
      <PageHeader title="Куда поехать">{planningRequestsOpen&&<Link to="/planning/new" className="btn btn-primary">Заказать план путешествия</Link>}</PageHeader>
      <p className="planner-intro">Найдите направление для следующей поездки.{planningRequestsOpen&&' Запланируйте её самостоятельно или закажите индивидуальный план.'}</p>

      <div className="section explore-params">
        <label className="field">
          <span>Откуда</span>
          <select aria-label="Откуда" value={home?.code ?? ''} onChange={(e) => pickHome(e.target.value)}>
            {!home && <option value="">Выберите город</option>}
            {HOME_CITIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
        <div className="field-row">
          <label className="field">
            <span>Туда</span>
            <input type="date" value={depart} min={isoIn(0)} onChange={(e) => { setDepart(e.target.value); if (ret && e.target.value > ret) setRet('') }} />
          </label>
          <label className="field">
            <span>Обратно</span>
            <input type="date" value={ret} min={depart} onChange={(e) => setRet(e.target.value)} />
          </label>
        </div>
        <div className="explore-dates">
          <CabinetIcon name="calendar" size={16}/> {formatRangeShort(depart, ret)}{!ret && ' · в одну сторону'}
          {ret && <button className="link-btn" onClick={() => setRet('')}>Без обратного билета</button>}
        </div>
        {home && (
          <a className="hot-link" href={aviasalesHot(home.code)} target="_blank" rel="noopener">
            <CabinetIcon name="plane" size={18}/> Горячие билеты · {home.name} ↗
          </a>
        )}
      </div>

      <div className="section explore-search">
        <label className="field"><span>Поиск направления</span><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Страна или город" /></label>
        <label className="field"><span>Регион</span><select aria-label="Регион" value={region} onChange={e => setRegion(e.target.value)}><option value="">Все регионы</option>{REGIONS.map(r => <option key={r}>{r}</option>)}</select></label>
      </div>
      <div className="chips">
        <button aria-pressed={mood === ''} className={`chip ${mood === '' ? 'chip-active' : ''}`} onClick={() => setMood('')}>Все</button>
        {MOODS.map(m => <button key={m.key} aria-pressed={mood === m.key} className={`chip ${mood === m.key ? 'chip-active' : ''}`} onClick={() => setMood(m.key)}>{m.label}</button>)}
      </div>
      {REGIONS.map(r => {
        const group = list.filter(d => d.region === r)
        return group.length ? <section key={r} className="group"><h2>{r}</h2><ul className="deals">{group.map(d => <DestCard key={d.code} d={d} depart={depart} ret={ret} origin={home} onPlan={plan} />)}</ul></section> : null
      })}
      {!list.length && <p className="muted">Направления не найдены. Добавьте свой вариант ниже.</p>}
      <section className="section explore-custom"><h2><CabinetIcon name="map-pin" size={22}/>Свой вариант</h2><p className="muted small">Сохраните произвольную страну или город. Направление останется в этом браузере, а созданное путешествие будет синхронизироваться с аккаунтом.</p>
        <form className="form" onSubmit={saveCustom}>
          <label className="field"><span>Страна</span><input maxLength={100} value={country} onChange={e => setCountry(e.target.value)} /></label>
          <label className="field"><span>Город</span><input maxLength={100} value={city} onChange={e => setCity(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-primary">Сохранить направление</button>
        </form>
      </section>
      <a className="photo-credits" href={import.meta.env.BASE_URL+'images/destinations/ATTRIBUTION.txt'} target="_blank" rel="noopener">Авторы и лицензии фотографий</a>
    </div>
  )
}
