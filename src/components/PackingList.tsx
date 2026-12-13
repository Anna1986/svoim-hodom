import { useEffect, useRef, useState, type FormEvent } from 'react'
import { db, newId, type PackingItem, type Trip } from '../db'
import {PageHeader} from './ui'
import {CabinetIcon} from './CabinetIcon'

const BASICS = ['Документы', 'Телефон', 'Зарядное устройство', 'Банковская карта', 'Лекарства', 'Средства гигиены']

export function PackingList({ trip, canEdit }: { trip: Trip; canEdit: boolean }) {
  const items = trip.packingList ?? []
  const packed = items.filter((item) => item.packed).length
  const [hidePacked,setHidePacked]=useState(false)
  const hideControl=useRef<HTMLInputElement>(null)
  const focusRequest=useRef<{id:string;packed:boolean}|null>(null)
  const percent=items.length?Math.round(packed/items.length*100):0
  const [name, setName] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(()=>{
    const request=focusRequest.current
    if(busy||!request||items.find(item=>item.id===request.id)?.packed!==request.packed)return
    focusRequest.current=null
    const box=document.querySelector<HTMLInputElement>(`[data-packing-id="${CSS.escape(request.id)}"] input`)
    ;(box??hideControl.current)?.focus({preventScroll:true})
  },[items,busy])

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

  function renderItems(entries:PackingItem[]){return <ul className="packing-items">{entries.map(item=><li key={item.id} data-packing-id={item.id} className={item.packed?'packing-item packing-item-done':'packing-item'}>
    <label><input type="checkbox" checked={item.packed} disabled={busy||!canEdit} onChange={event=>{
      const packed=event.target.checked
      focusRequest.current={id:item.id,packed}
      void save(list=>list.map(entry=>entry.id===item.id?{...entry,packed}:entry)).then(saved=>{if(!saved)focusRequest.current=null})
    }}/><span>{item.name}</span></label>
    {canEdit&&<div className="packing-actions"><button type="button" className="link-btn" disabled={busy} aria-label={`Изменить «${item.name}»`} onClick={()=>{setEditingId(item.id);setName(item.name);document.getElementById('packing-name')?.focus()}}>Изменить</button><button type="button" className="icon-btn packing-remove" disabled={busy} aria-label={`Убрать «${item.name}»`} onClick={()=>{void save(list=>list.filter(entry=>entry.id!==item.id)).then(saved=>{if(saved&&editingId===item.id){setEditingId(undefined);setName('')}})}}><CabinetIcon name="trash" size={18}/></button></div>}
   </li>)}</ul>}
  return <>
   <PageHeader title="Взять с собой" back={`/trips/${trip.id}`} backLabel={`← ${trip.title}`}/>
   <section className="packing-list" aria-label="Взять с собой">
    <div className="packing-readiness"><div className="packing-head"><div><h2>{items.length&&packed===items.length?'Всё готово к поездке':'Собираемся в путешествие'}</h2><span className="packing-count" role="status">Собрано {packed} из {items.length}</span></div><strong className="packing-percent">{percent}<small>%</small></strong></div><progress className="packing-progress" value={packed} max={items.length||1} aria-label="Вещи собраны" /></div>
    {canEdit && <form className="packing-form" onSubmit={(event) => void submit(event)}>
      <input id="packing-name" aria-label={editingId ? 'Изменить название вещи' : 'Название вещи'} placeholder="Например, зарядка" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{editingId ? 'Сохранить' : 'Добавить'}</button>
      {editingId && <button type="button" className="btn btn-soft" onClick={() => { setEditingId(undefined); setName('') }}>Отмена</button>}
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    {items.length ? <div className="packing-groups"><label className="packing-hide"><input ref={hideControl} type="checkbox" checked={hidePacked} onChange={e=>setHidePacked(e.target.checked)}/>Скрыть собранные</label>
      {items.some(i=>!i.packed)?<section aria-label="Осталось собрать"><h3>Осталось собрать <span>{items.length-packed}</span></h3>{renderItems(items.filter(i=>!i.packed))}</section>:<p className="packing-complete">Все вещи собраны. Хорошего путешествия!</p>}
      {!hidePacked&&packed>0&&<section aria-label="Собрано"><h3>Собрано <span>{packed}</span></h3>{renderItems(items.filter(i=>i.packed))}</section>}
    </div> : <div className="packing-empty">
      <p className="muted">{canEdit ? 'Добавь свои вещи или начни с базового списка.' : 'Список пока пуст.'}</p>
      {canEdit && <button type="button" className="btn btn-soft" disabled={busy} onClick={() => {
        void save((list) => list.length ? list : BASICS.map((name) => ({ id: newId(), name, packed: false })))
      }}>Добавить базовый список</button>}
    </div>}
  </section></>
}
