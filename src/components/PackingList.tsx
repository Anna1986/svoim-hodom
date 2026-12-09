import { useState, type FormEvent } from 'react'
import { db, newId, type PackingItem, type Trip } from '../db'

const BASICS = ['Документы', 'Телефон', 'Зарядное устройство', 'Банковская карта', 'Лекарства', 'Средства гигиены']

export function PackingList({ trip, canEdit }: { trip: Trip; canEdit: boolean }) {
  const items = trip.packingList ?? []
  const packed = items.filter((item) => item.packed).length
  const [name, setName] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(change: (list: PackingItem[]) => PackingItem[]) {
    if (!canEdit || busy) return false
    setBusy(true)
    setError('')
    try {
      await db.transaction('rw', db.trips, async () => {
        const current = await db.trips.get(trip.id)
        if (!current || current.trashedAt) throw new Error('Trip unavailable')
        const packingList = change(current.packingList ?? [])
        await db.trips.update(trip.id, { packingList, updatedAt: Date.now() })
      })
      return true
    } catch {
      setError('Не получилось сохранить список. Попробуй ещё раз.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = name.trim()
    if (!value) return
    const saved = await save((list) => editingId
      ? list.map((item) => item.id === editingId ? { ...item, name: value } : item)
      : [...list, { id: newId(), name: value, packed: false }])
    if (saved) {
      setName('')
      setEditingId(undefined)
    }
  }

  return <section className="section packing-list" aria-label="Взять с собой">
    <div className="packing-head">
      <h2>Взять с собой</h2>
      {items.length > 0 && <span className="packing-count" role="status">Собрано {packed} из {items.length}</span>}
    </div>
    {items.length > 0 && <progress className="packing-progress" value={packed} max={items.length} aria-label="Вещи собраны" />}
    {canEdit && <form className="packing-form" onSubmit={(event) => void submit(event)}>
      <input id="packing-name" aria-label={editingId ? 'Изменить название вещи' : 'Название вещи'} placeholder="Например, зарядка" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{editingId ? 'Сохранить' : 'Добавить'}</button>
      {editingId && <button type="button" className="btn btn-soft" onClick={() => { setEditingId(undefined); setName('') }}>Отмена</button>}
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    {items.length ? <ul className="packing-items">
      {items.map((item) => <li key={item.id} className={item.packed ? 'packing-item packing-item-done' : 'packing-item'}>
        <label>
          <input type="checkbox" checked={item.packed} disabled={busy || !canEdit} onChange={(event) => {
            const packed = event.target.checked
            void save((list) => list.map((entry) => entry.id === item.id ? { ...entry, packed } : entry))
          }} />
          <span>{item.name}</span>
        </label>
        {canEdit && <div className="packing-actions">
          <button type="button" className="link-btn" disabled={busy} aria-label={`Изменить «${item.name}»`} onClick={() => {
            setEditingId(item.id)
            setName(item.name)
            document.getElementById('packing-name')?.focus()
          }}>Изменить</button>
          <button type="button" className="link-btn packing-remove" disabled={busy} aria-label={`Убрать «${item.name}»`} onClick={() => {
            void save((list) => list.filter((entry) => entry.id !== item.id)).then((saved) => {
              if (saved && editingId === item.id) { setEditingId(undefined); setName('') }
            })
          }}>Убрать</button>
        </div>}
      </li>)}
    </ul> : <div className="packing-empty">
      <p className="muted">{canEdit ? 'Добавь свои вещи или начни с базового списка.' : 'Список пока пуст.'}</p>
      {canEdit && <button type="button" className="btn btn-soft" disabled={busy} onClick={() => {
        void save((list) => list.length ? list : BASICS.map((name) => ({ id: newId(), name, packed: false })))
      }}>Добавить базовый список</button>}
    </div>}
  </section>
}
