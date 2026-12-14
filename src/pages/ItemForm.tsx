import { reachGoalOnce } from '../analytics'
import { itemGoal } from '../analyticsPolicy'
import { TimeZoneField } from '../components/TimeZoneField'
import { validDate, validTimeZone } from '../day'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTripAccess } from '../members'
import { PlaceInput } from '../components/PlaceInput'
import { useLiveQuery } from 'dexie-react-hooks'
import { addAttachments, CATEGORIES, CATEGORY_ORDER, db, EVENT_TYPE_ORDER, EVENT_TYPES, newId, type Category, type EventType, type Item } from '../db'
import { PageHeader } from '../components/ui'
import { PendingFiles } from '../components/Attachments'
import { CatIcon } from '../components/icons'
import { fitTripToTickets } from '../trip'
import { TicketImport, type ImportResult } from '../components/TicketImport'
import { takePendingImport } from '../ticketImport'
import { FIELD_NAMES, type ParsedFields } from '../ticketParse'
import { CURRENCIES, isCurrency, parseTicketPrice, priceInput, type Currency, type TicketPrice } from '../money'

type Draft = Omit<Item, 'id' | 'tripId' | 'createdAt' | 'updatedAt'>

function emptyDraft(category: Category): Draft {
  return {
    category, title: '', place: '', placeTo: '',
    startDate: '', startTime: '', endDate: '', endTime: '',
    bookingRef: '', link: '', notes: '',
  }
}

export default function ItemForm() {
  const { id: tripIdParam, itemId } = useParams()
  const [params] = useSearchParams()
  const fromBudget = params.get('from') === 'budget'
  const navigate = useNavigate()
  const initialCat = (params.get('category') as Category) in CATEGORIES ? (params.get('category') as Category) : 'other'

  const [draft, setDraft] = useState<Draft>(() => ({...emptyDraft(initialCat),startDate:validDate(params.get('date') || '') ? params.get('date')! : ''}))
  const [multiDay, setMultiDay] = useState(false)
  const [tripId, setTripId] = useState(tripIdParam ?? '')
  const access = useTripAccess(tripId || undefined)
  const tripOfItem = useLiveQuery(async () => (tripId ? (await db.trips.get(tripId)) ?? null : null), [tripId])
  const near = tripOfItem?.destination || ''
  const [price, setPrice] = useState('')
  const [currency, setCurrency] = useState<Currency>('RUB')
  const [files, setFiles] = useState<File[]>([])
  const [loaded, setLoaded] = useState(!itemId)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [importNote, setImportNote] = useState<{ text: string; warn: boolean } | null>(null)

  function applyImport(r: ImportResult, onlyEmpty: boolean) {
    if (!itemId) setFiles((fs) => (fs.some((f) => f.name === r.file.name && f.size === r.file.size) ? fs : [...fs, r.file]))
    if (!r.parsed) return setImportNote({ text: r.error, warn: true })
    const filled: string[] = []
    const next = { ...draft }
    const c = CATEGORIES[draft.category]
    const label: Partial<Record<keyof ParsedFields, string>> = {
      place: c.place, placeTo: c.placeTo, startDate: c.start, startTime: 'время', endDate: c.end, endTime: 'время', bookingRef: c.ref,
    }
    const order: (keyof ParsedFields)[] = ['title', 'eventType', 'place', 'placeTo', 'startDate', 'startTime', 'endDate', 'endTime', 'bookingRef', 'notes']
    for (const k of order) {
      const v = r.parsed.fields[k]
      if (!v || (onlyEmpty && next[k])) continue
      if (k === 'notes' && next.notes) next.notes = `${next.notes}\n${v}`
      else (next as Record<string, unknown>)[k] = v
      if (k === 'place') next.placeLL = undefined
      if (k === 'placeTo') next.placeToLL = undefined
      filled.push((label[k] || FIELD_NAMES[k]).toLowerCase())
    }
    if(next.startDate && next.endDate && next.endDate !== next.startDate)setMultiDay(true)
    setDraft(next)
    setImportNote(
      filled.length
        ? { text: `Из файла заполнено: ${[...new Set(filled)].join(', ')}. Проверьте перед сохранением.`, warn: false }
        : { text: 'В файле не нашлось реквизитов — заполните поля вручную.' + (itemId ? '' : ' Файл прикреплён к записи.'), warn: true },
    )
  }

  // Файл, выбранный на странице «Что добавить?»
  useEffect(() => {
    if (itemId) return
    const p = takePendingImport()
    if (p) applyImport(p, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!itemId) return
    db.items.get(itemId).then((it) => {
      if (!it) return navigate('/trips', { replace: true })
      const { id: _i, tripId: t, createdAt: _c, updatedAt: _u, ...rest } = it
      setDraft(rest)
      setMultiDay(!!rest.startDate && !!rest.endDate && rest.startDate !== rest.endDate)
      setPrice(priceInput(it.ticketPrice))
      setCurrency(it.ticketPrice && isCurrency(it.ticketPrice.currency) ? it.ticketPrice.currency : 'RUB')
      setTripId(t)
      setLoaded(true)
    })
  }, [itemId, navigate])

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setDraft((d) => ({ ...d, [k]: v })); setError('') }
  const cfg = CATEGORIES[draft.category]
  const singleEvent = draft.category === 'voucher'
  const effectiveEndDate = singleEvent && !multiDay ? draft.startDate : draft.endDate
  // у билетов — вокзалы и аэропорты, их ищем по своей таблице; у остального — поиск места по карте
  const mapSearch = draft.category !== 'flight' && draft.category !== 'transport'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const title = draft.title.trim()
    if (!title) return setError('Введите название')
    if (draft.startDate && effectiveEndDate && effectiveEndDate < draft.startDate)
      return setError(`«${cfg.end}» не может быть раньше, чем «${cfg.start}»`)
    let ticketPrice: TicketPrice | undefined
    try { ticketPrice = parseTicketPrice(price, currency) }
    catch (e) { return setError((e as Error).message) }
    if ([draft.timeZone, draft.endTimeZone].some((zone) => zone && !validTimeZone(zone))) return setError('Выберите корректный часовой пояс')
    setSaving(true)
    const clean: Draft = {
      ...draft,
      title,
      ticketPrice,
      place: cfg.place ? draft.place.trim() : '',
      placeTo: cfg.placeTo ? draft.placeTo.trim() : '',
      placeLL: cfg.place && draft.place.trim() ? draft.placeLL : undefined,
      placeToLL: cfg.placeTo && draft.placeTo.trim() ? draft.placeToLL : undefined,
      startTime: cfg.withTime ? draft.startTime : '',
      endDate: cfg.end ? effectiveEndDate : '',
      endTime: cfg.end && cfg.withTime ? draft.endTime : '',
      bookingRef: cfg.ref ? draft.bookingRef.trim() : '',
      eventType: draft.category === 'voucher' ? draft.eventType : undefined,
      link: draft.link.trim(),
      notes: draft.notes.trim(),
    }
    const now = Date.now()
    try {
      if (itemId) {
        await db.items.update(itemId, { ...clean, updatedAt: now })
        await fitTripToTickets(tripId)
        navigate(`/items/${itemId}`, { replace: true })
      } else {
        const newItemId = newId()
        await db.items.add({ id: newItemId, tripId, ...clean, createdAt: now, updatedAt: now })
        if (files.length) await addAttachments('item', newItemId, files)
        await fitTripToTickets(tripId)
        const goal = itemGoal(clean.category)
        if (goal) reachGoalOnce(goal, newItemId)
        navigate(fromBudget ? `/trips/${tripId}/budget` : `/items/${newItemId}`, { replace: true })
      }
    } catch (err) {
      setSaving(false)
      setError('Не получилось сохранить. Возможно, на устройстве закончилось место.')
      console.error(err)
    }
  }

  if (!access.canEdit) return <Navigate to={itemId ? `/items/${itemId}` : `/trips/${tripId}`} replace />
  if (!loaded) return null
  const back = itemId ? `/items/${itemId}` : fromBudget ? `/trips/${tripId}/budget` : `/trips/${tripId}`

  return (
    <>
      <PageHeader title={itemId ? 'Редактировать' : fromBudget ? 'Новый расход' : <span className="title-with-icon"><CatIcon c={draft.category} size={44} /> {cfg.one}</span>} back={back} />
      <form className="form item-form" onSubmit={onSubmit} noValidate>
        {!['visa', 'insurance', 'route'].includes(draft.category) && (
          <TicketImport onResult={(r) => applyImport(r, !!itemId)} />
        )}
        {draft.category === 'route' && !itemId && (
          <div className="import-note">Маршрут всей поездки по дням собирается сам из билетов, жилья и событий — он в разделе «Маршруты». Здесь можно добавить свой: прогулку, трек, поездку на машине.</div>
        )}
        {importNote && <div className={`import-note ${importNote.warn ? 'import-note-warn' : ''}`}>{importNote.text}</div>}
        {(itemId || fromBudget) && (
          <label className="field">
            <span>{fromBudget ? 'Статья расходов' : 'Папка'}</span>
            <select value={draft.category} onChange={(e) => set('category', e.target.value as Category)}>
              {CATEGORY_ORDER.map((c) => <option key={c} value={c}>{CATEGORIES[c].label}</option>)}
            </select>
          </label>
        )}

        {draft.category === 'voucher' && (
          <div className="field">
            <span>Что это</span>
            <div className="type-chips">
              {EVENT_TYPE_ORDER.map((t) => (
                <button type="button" key={t} className={`type-chip ${draft.eventType === t ? 'type-chip-active' : ''}`} onClick={() => set('eventType', t as EventType)}>
                  <span className="type-chip-icon">{EVENT_TYPES[t].icon}</span>{EVENT_TYPES[t].label}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="field">
          <span>Название *</span>
          <input value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder={draft.category === 'voucher' && draft.eventType ? EVENT_TYPES[draft.eventType].placeholder : cfg.titlePlaceholder} autoFocus={!itemId && !importNote} />
        </label>

        {(cfg.place || cfg.placeTo) && (
          <div className="field-row">
            {cfg.place && (
              <label className="field">
                <span>{cfg.place}</span>
                {mapSearch
                  ? <PlaceInput value={draft.place} ll={draft.placeLL} near={near} onChange={(t, ll) => { setDraft((d) => ({ ...d, place: t, placeLL: ll })); setError('') }} />
                  : <input value={draft.place} onChange={(e) => set('place', e.target.value)} />}
              </label>
            )}
            {cfg.placeTo && (
              <label className="field">
                <span>{cfg.placeTo}</span>
                {mapSearch
                  ? <PlaceInput value={draft.placeTo} ll={draft.placeToLL} near={near} onChange={(t, ll) => { setDraft((d) => ({ ...d, placeTo: t, placeToLL: ll })); setError('') }} />
                  : <input value={draft.placeTo} onChange={(e) => set('placeTo', e.target.value)} />}
              </label>
            )}
          </div>
        )}

        <div className="field-row">
          <label className="field">
            <span>{singleEvent ? 'Дата' : cfg.start}</span>
            <input type="date" value={draft.startDate} onChange={(e) => set('startDate', e.target.value)} />
          </label>
          {cfg.withTime && (
            <label className="field field-time">
              <span>Время</span>
              <input type="time" value={draft.startTime} onChange={(e) => set('startTime', e.target.value)} />
            </label>
          )}
        </div>

        {singleEvent && <label className="event-multiday"><input type="checkbox" checked={multiDay} onChange={e=>setMultiDay(e.target.checked)}/>Многодневное событие</label>}
        {cfg.end && (
          <div className="field-row">
            {(!singleEvent || multiDay) && <label className="field">
              <span>{singleEvent ? 'Дата окончания' : cfg.end}</span>
              <input type="date" value={draft.endDate} min={draft.startDate || undefined} onChange={(e) => set('endDate', e.target.value)} />
            </label>}
            {cfg.withTime && (
              <label className="field field-time">
                <span>{singleEvent ? 'Время окончания (необязательно)' : 'Время'}</span>
                <input type="time" value={draft.endTime} onChange={(e) => set('endTime', e.target.value)} />
              </label>
            )}
          </div>
        )}
        {cfg.withTime && <>
          <p className="hint-text">Время указывайте местное — как в билете или брони.</p>
          <details className="day-zone-settings">
            <summary>Часовые пояса для «Моего дня»</summary>
            <TimeZoneField label="Часовой пояс начала" value={draft.timeZone || ''} onChange={(zone) => set('timeZone', zone)} emptyLabel={['flight', 'transport'].includes(draft.category) ? 'Не указан' : 'Как в поездке'} />
            {cfg.end && <TimeZoneField label="Часовой пояс окончания" value={draft.endTimeZone || ''} onChange={(zone) => set('endTimeZone', zone)} emptyLabel={['flight', 'transport'].includes(draft.category) ? 'Не указан' : 'Как у начала / поездки'} />}
            <p className="hint-text">Без известного часового пояса обратный отсчёт не отображается. Для транспорта оба пояса задаются отдельно.</p>
          </details>
        </>}

        {cfg.ref && (
          <label className="field">
            <span>{cfg.ref}</span>
            <input value={draft.bookingRef} onChange={(e) => set('bookingRef', e.target.value)} autoCapitalize="characters" />
          </label>
        )}

        <div className="field">
          <div className="field-row">
            <label className="field">
              <span>{draft.category === 'hotel' ? 'Стоимость за весь период' : ['flight', 'transport', 'voucher'].includes(draft.category) ? 'Стоимость билета' : 'Стоимость'}</span>
              <input type="text" inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setError('') }} placeholder="Например, 12500,50" aria-describedby="ticket-price-hint" />
            </label>
            <label className="field">
              <span>Валюта</span>
              <select aria-label="Валюта" value={currency} onChange={(e) => { setCurrency(e.target.value as Currency); setError('') }}>
                {Object.entries(CURRENCIES).map(([code, label]) => <option key={code} value={code} title={label}>{code}</option>)}
              </select>
            </label>
          </div>
          <p id="ticket-price-hint" className="hint-text">{draft.category === 'hotel' ? 'Необязательно. Укажите общую стоимость проживания за весь период, за всех гостей.' : ['flight', 'transport', 'voucher'].includes(draft.category) ? 'Необязательно. Если в записи несколько билетов, укажите общую стоимость за все.' : 'Необязательно. Укажите общую стоимость этой записи — она войдёт в бюджет поездки.'}</p>
        </div>

        <label className="field">
          <span>Ссылка</span>
          <input type="url" inputMode="url" value={draft.link} onChange={(e) => set('link', e.target.value)} placeholder="Ссылка на бронь, карту или сайт" />
        </label>

        <label className="field">
          <span>Заметки</span>
          <textarea rows={4} value={draft.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Багаж, место, телефон отеля, как добраться…" />
        </label>

        {!itemId && <PendingFiles files={files} onChange={setFiles} />}

        {error && <div className="error">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Сохраняю…' : 'Сохранить'}</button>
          <Link to={back} className="btn">Отмена</Link>
        </div>
      </form>
    </>
  )
}
