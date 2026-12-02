import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, restoreTrip } from '../db'
import { useSharedTrips } from '../members'
import { PageHeader } from '../components/ui'

export default function Trash() {
  const trips = useLiveQuery(() => db.trips.filter(t => !!t.trashedAt).toArray(), [])
  const shared = useSharedTrips()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const own = trips?.filter(t => !shared[t.id])
  async function restore(id: string) {
    setBusy(true); setError('')
    try { await restoreTrip(id) } catch { setError('Не удалось восстановить поездку.') }
    finally { setBusy(false) }
  }
  return <>
    <PageHeader title="Корзина" back="/settings" />
    <p className="muted">Поездки сохраняются вместе с бронями и файлами. Автоматическая очистка пока отключена.</p>
    {!own ? <p>Загрузка…</p> : own.length === 0 ? <p className="muted">Корзина пуста.</p> : own.map(t => <section className="section" key={t.id}>
      <h2>{t.title}</h2><p className="muted">{t.destination}</p>
      <p className="muted small">Удалена: {new Date(t.trashedAt!).toLocaleDateString('ru-RU')}</p>
      <button className="btn btn-primary" disabled={busy} onClick={() => void restore(t.id)}>Восстановить</button>
    </section>)}
    {error && <p className="error">{error}</p>}
  </>
}
