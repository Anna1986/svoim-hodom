import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { adminReply, adminUsersList, type AdminUserRow, adminStats, adminThread, adminThreads, isAdmin, supportList, userTrips, type Stats, type SupportRequest, type Thread } from '../admin'
import { Chat } from '../components/Chat'
import { CATEGORIES, eventTypeOf, type Item, type Trip } from '../db'
import { formatDateTime, formatRangeShort } from '../format'
import { PageHeader } from '../components/ui'
import { CatIcon } from '../components/icons'
import { useSyncState } from '../sync'

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function useAdmin() {
  const s = useSyncState()
  const [checked, setChecked] = useState<{ uid: string; ok: boolean } | null>(null)
  useEffect(() => {
    let live = true
    if (s.ready && s.user) {
      const uid = s.user.id
      void isAdmin().then(ok => { if (live) setChecked({ uid, ok }) })
    }
    return () => { live = false }
  }, [s.ready, s.user?.id])
  if (!s.ready) return null
  if (!s.user) return false
  return checked?.uid === s.user.id ? checked.ok : null
}

function Num({ n, label, sub }: { n: number | null; label: string; sub?: string }) {
  return (
    <div className="stat">
      <span className="stat-n">{n?.toLocaleString('ru-RU') ?? '—'}</span>
      <span className="stat-label">{label}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  )
}

export default function Admin() {
  const ok = useAdmin()
  const [stats, setStats] = useState<Stats | null>(null)
  const [users, setUsers] = useState<AdminUserRow[]>([])
  const [usersErr, setUsersErr] = useState('')
  const [reqs, setReqs] = useState<SupportRequest[]>([])
  const [threads, setThreads] = useState<Thread[]>([])
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!ok) return
    Promise.all([adminStats(), supportList(), adminThreads()])
      .then(([st, r, m]) => { setStats(st); setReqs(r); setThreads(m) })
      .catch((e) => { console.error(e); setErr('Не получилось загрузить статистику. Проверьте интернет.') })
  }, [ok])
  useEffect(() => {
    if (!ok) return
    adminUsersList().then(setUsers).catch(() => setUsersErr('Не удалось загрузить пользователей.'))
  }, [ok])

  if (ok === null) return null
  if (!ok) return <><PageHeader title="Администрирование" back="/settings" /><p className="muted">Этот раздел только для администратора.</p></>

  const max = Math.max(1, ...(stats?.visits_by_day ?? []).map((d) => d.n))

  return (
    <>
      <PageHeader title="Администрирование" back="/settings" />
      <Link to="/admin/orders" className="btn btn-primary">Заказы на составление путешествий</Link>
      {err && <p className="error">{err}</p>}
      {stats && (
        <>
          {typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__ ?
            <>
              <h2 className="admin-h">Посетители по {stats.closed_day} (Самара)</h2>
              {Object.entries(stats.by_source ?? {}).map(([source, row]) => <div key={source}>
                <p className="muted">{source === 'supabase' ? 'Supabase' : 'Яндекс'}{!row && ' · нет измерений'}</p>
                {row && <div className="stats">
                  <Num n={row.visitors_today} label="за день" />
                  <Num n={row.visitors_7d} label="за 7 дней" />
                  <Num n={row.visitors_30d} label="за 30 дней" />
                  <Num n={row.visitors_total} label="всего" />
                </div>}
              </div>)}
              <p className="muted small">Прочерк означает, что данных за период нет.</p>
            </> : <>
          <h2 className="admin-h">Посетители</h2>
          <div className="stats">
            <Num n={stats.visitors_today} label="сегодня" />
            <Num n={stats.visitors_7d} label="за 7 дней" />
            <Num n={stats.visitors_30d} label="за 30 дней" />
            <Num n={stats.visitors_total} label="всего" />
          </div>
          {stats.visits_by_day.length > 1 && (
            <div className="bars" aria-label="Посетители по дням за 30 дней">
              {stats.visits_by_day.map((d) => (
                <span key={d.day} className="bar" style={{ height: `${(d.n / max) * 100}%` }} title={`${d.day}: ${d.n}`} />
              ))}
            </div>
          )}
          <p className="muted small">Посетитель — один браузер за день; телефон и компьютер одного человека считаются отдельно.</p></>}

          <h2 className="admin-h">Пользователи</h2>
          <div className="stats">
            <Num n={stats.users_total} label="зарегистрировано" />
            <Num n={stats.users_7d} label="новых за 7 дней" />
            {!(typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__) && <Num n={stats.users_active_7d} label="активных за 7 дней" sub="что-то меняли" />}
          </div>

          <h2 className="admin-h">Зарегистрированные пользователи</h2>
          <p className="muted small">Доступно только администратору. Данные поездок пользователей не раскрываются.</p>
          {usersErr && <p className="error">{usersErr}</p>}
          {users.length === 0 && !usersErr && <p className="muted">Нет пользователей или список загружается.</p>}
          <div className="rows">
            {users.map(u => <div className="row" key={u.id}>
              <span className="row-body">
                <span className="row-title">{u.email || 'Без email'}</span>
                <span className="row-sub">Регистрация: {u.created_at ? fmt(u.created_at) : 'нет данных'}</span>
                <span className="row-sub">Последний вход: {u.last_sign_in_at ? fmt(u.last_sign_in_at) : 'ещё не входил'}</span>
                <span className="row-sub">Поездок: {u.trips_count}</span>
              </span>
            </div>)}
          </div>

          <h2 className="admin-h">Поездки</h2>
          <div className="stats">
            <Num n={stats.trips_total} label="поездок" sub={stats.trips_7d == null ? undefined : `+${stats.trips_7d} за неделю`} />
            <Num n={stats.items_total} label="броней и билетов" />
            <Num n={stats.files_total} label="файлов" />
            <Num n={stats.shares_active} label="ссылок «Поделиться»" />
            {stats.shares_at_snapshot != null && <Num n={stats.shares_at_snapshot} label="ссылок на момент снимка · отключены" />}
          </div>
        </>
      )}

      <h2 className="admin-h">Сообщения в поддержку{threads.some((t) => t.unread > 0) && ` · ждут ответа: ${threads.filter((t) => t.unread > 0).length}`}</h2>
      {threads.length === 0 ? <p className="muted">Сообщений пока нет.</p> : (
        <div className="rows">
          {threads.map((t) => (
            <Link key={t.user_id} to={`/admin/chat/${t.user_id}`} state={{ name: t.name || t.email, email: t.email }} className="row">
              <span className="row-body">
                <span className="row-title">{t.name || t.email}{t.unread > 0 && <span className="badge">{t.unread}</span>}</span>
                <span className="row-sub">{t.email} · {fmt(t.last_at)}</span>
                <span className="row-sub thread-last">{t.last_from_admin ? 'Вы: ' : ''}{t.last_text}</span>
              </span>
            </Link>
          ))}
        </div>
      )}

      <h2 className="admin-h">Открыли доступ к поездкам</h2>
      {reqs.length === 0 ? (
        <p className="muted">Сейчас никто не открыл доступ поддержке. Пользователь открывает его сам в профиле на 24 часа.</p>
      ) : (
        <div className="rows">
          {reqs.map((r) => (
            <Link key={r.user_id} to={`/admin/u/${r.user_id}`} className="row">
              <span className="row-body">
                <span className="row-title">{r.name || r.email}</span>
                <span className="row-sub">{r.email} · доступ до {fmt(r.expires_at)}</span>
                {r.note && <span className="row-sub">«{r.note}»</span>}
              </span>
            </Link>
          ))}
        </div>
      )}
      <p className="muted small">Пользователь видит в профиле каждый ваш просмотр его поездок.</p>
    </>
  )
}

export function AdminUser() {
  const ok = useAdmin()
  const { userId } = useParams()
  const [data, setData] = useState<{ trips: Trip[]; items: Item[] } | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!ok || !userId) return
    userTrips(userId).then(setData).catch((e) => {
      console.error(e)
      setErr(/no access/.test(String(e?.message)) ? 'Пользователь закрыл доступ или срок истёк.' : 'Не получилось загрузить данные.')
    })
  }, [ok, userId])

  if (!ok) return null
  return (
    <>
      <PageHeader title="Поездки пользователя" back="/admin" />
      <p className="muted small">Только просмотр. Документы и файлы пользователя не показываются.</p>
      {err && <p className="error">{err}</p>}
      {data && data.trips.length === 0 && <p className="muted">Поездок в облаке нет.</p>}
      {data?.trips.sort((a, b) => (a.startDate || '9').localeCompare(b.startDate || '9')).map((t) => {
        const list = data.items.filter((i) => i.tripId === t.id)
          .sort((a, b) => (a.startDate + a.startTime || '9').localeCompare(b.startDate + b.startTime || '9'))
        return (
          <section key={t.id} className="section">
            <h2>{t.title}</h2>
            <p className="muted small">{[t.destination, formatRangeShort(t.startDate, t.endDate)].filter(Boolean).join(' · ')}</p>
            {list.length === 0 ? <p className="muted small">Броней нет.</p> : (
              <div className="rows">
                {list.map((it) => (
                  <div key={it.id} className="row">
                    <CatIcon c={it.category} size={36} />
                    <span className="row-body">
                      <span className="row-sub">{eventTypeOf(it)?.label ?? CATEGORIES[it.category]?.one}</span>
                      <span className="row-title">{it.title}</span>
                      {(it.place || it.placeTo) && <span className="row-sub">{[it.place, it.placeTo].filter(Boolean).join(' → ')}</span>}
                      {it.startDate && <span className="row-sub">{formatDateTime(it.startDate, it.startTime)}{it.endDate ? ` — ${formatDateTime(it.endDate, it.endTime)}` : ''}</span>}
                      {it.bookingRef && <span className="row-sub">{CATEGORIES[it.category]?.ref}: {it.bookingRef}</span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      })}
    </>
  )
}

export function AdminChat() {
  const ok = useAdmin()
  const { userId } = useParams()
  const who = (useLocation().state ?? {}) as { name?: string; email?: string }
  if (!ok || !userId) return null
  return (
    <>
      <PageHeader title={who.name || 'Переписка'} back="/admin" />
      {who.email && <p className="muted small">{who.email}</p>}
      <Chat
        mine="admin"
        load={() => adminThread(userId)}
        send={(t) => adminReply(userId, t)}
        empty="Сообщений нет."
        placeholder="Ваш ответ — пользователь увидит его в профиле"
      />
    </>
  )
}
