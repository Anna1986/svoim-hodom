import { AnalyticsConsent, useAnalyticsRoute } from './components/Analytics'
import PlanningForm from './pages/PlanningForm'
import { PlanningOrders, PlanningOrderView } from './pages/PlanningOrders'
import Trash from './pages/Trash'
import { useEffect, useLayoutEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import TripsList from './pages/TripsList'
import MyDay from './pages/MyDay'
import TripBudget from './pages/TripBudget'
import TripForm from './pages/TripForm'
import TripView from './pages/TripView'
import AddItem from './pages/AddItem'
import ItemForm from './pages/ItemForm'
import ItemView from './pages/ItemView'
import Settings from './pages/Settings'
import { AccountBadge, Avatar, MissingNamePrompt } from './components/Account'
import { useSyncState } from './sync'
import { IconCompass, IconSuitcase, IconUser } from './components/icons'
import Explore from './pages/Explore'
import SharedTrip from './pages/SharedTrip'
import ResetPassword from './pages/ResetPassword'
import Admin, { AdminChat, AdminUser } from './pages/Admin'
import { useSupportUnread } from './admin'
import Join from './pages/Join'
import { pendingInvite } from './members'
import { pendingEventInvite } from './eventMembers'
import EventJoin from './pages/EventJoin'
import GuestEvent from './pages/GuestEvent'

const NAV = [
  { to: '/trips', match: ['/trips', '/items'], label: 'Поездки', Icon: IconSuitcase },
  { to: '/explore', match: ['/explore'], label: 'Куда поехать', Icon: IconCompass },
]

export default function App() {
  useAnalyticsRoute()
  const { pathname } = useLocation()
  const sync = useSyncState()
  const localTripCount = useLiveQuery(() => db.trips.filter(t => !t.trashedAt).count(), [])
  useLayoutEffect(() => {
    const publicHome = (pathname === '/' || pathname === '/trips') && !sync.user && localTripCount === 0
    const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]')
    if (robots) robots.content = publicHome ? 'index, follow' : 'noindex, nofollow'
  }, [pathname, sync.user?.id, localTripCount])
  const supportUnread = useSupportUnread()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])

  // Приглашение в поездку открыли до входа — после входа возвращаемся к нему
  const navigate = useNavigate()
  useEffect(() => {
    const eventToken = pendingEventInvite()
    if (sync.user && eventToken) {
      if (!pathname.startsWith('/event-join/')) navigate(`/event-join/${eventToken}`, { replace: true })
      return
    }
    const token = pendingInvite()
    if (sync.user && token && !pathname.startsWith('/join/')) navigate(`/join/${token}`, { replace: true })
  }, [sync.user?.id])

  // Поездка по ссылке «поделиться» — отдельная страница без меню приложения
  if (pathname.startsWith('/s/')) {
    return (
      <><AnalyticsConsent /><Routes>
        <Route path="/s/:token" element={<SharedTrip />} />
      </Routes></>
    )
  }

  return (
    <div className="app">
      <nav className="nav">
        <Link to="/trips" className="nav-brand" aria-label="На главную — мои поездки"><IconSuitcase size={26} /> Своим ходом</Link>
        <NavLink to="/settings" className="nav-account">
          {sync.user ? <AccountBadge /> : <span className="nav-login"><Avatar size={36} /> Войти в кабинет</span>}
        </NavLink>
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            className={() => `nav-item ${n.match.some((m) => pathname.startsWith(m)) ? 'active' : ''}`}
          >
            <span className="nav-icon" aria-hidden><n.Icon size={26} /></span>
            <span className="nav-label">{n.label}</span>
          </NavLink>
        ))}
        <NavLink
          to="/settings"
          className={() => `nav-item nav-profile ${pathname.startsWith('/settings') ? 'active' : ''}`}
        >
          <span className="nav-icon" aria-hidden>{sync.user ? <Avatar size={26} /> : <IconUser size={26} />}{supportUnread > 0 && <span className="nav-dot" />}</span>
          <span className="nav-label">{sync.user ? 'Профиль' : 'Войти'}</span>
        </NavLink>
      </nav>
      <main className="main">
        <AnalyticsConsent />
        <MissingNamePrompt key={sync.user?.id} />
        <Routes>
          <Route path="/" element={<Navigate to="/trips" replace />} />
          <Route path="/trips" element={<TripsList />} />
          <Route path="/trips/new" element={<TripForm />} />
          <Route path="/trips/:id" element={<TripView />} />
          <Route path="/trips/:id/today" element={<MyDay />} />
          <Route path="/trips/:id/budget" element={<TripBudget />} />
          <Route path="/trips/:id/edit" element={<TripForm />} />
          <Route path="/trips/:id/add" element={<AddItem />} />
          <Route path="/trips/:id/items/new" element={<ItemForm />} />
          <Route path="/items/:itemId" element={<ItemView />} />
          <Route path="/items/:itemId/edit" element={<ItemForm />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/trash" element={<Trash />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/planning/new" element={sync.ready ? <PlanningForm key={sync.user?.id || 'guest'} /> : null} />
          <Route path="/planning" element={<PlanningOrders key={sync.user?.id} />} />
          <Route path="/planning/:id" element={<PlanningOrderView key={`${sync.user?.id}:${pathname}`} />} />
          <Route path="/admin/orders" element={<PlanningOrders admin key={sync.user?.id} />} />
          <Route path="/admin/orders/:id" element={<PlanningOrderView admin key={`${sync.user?.id}:${pathname}`} />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/join/:token" element={<Join />} />
          <Route path="/event-join/:token" element={<EventJoin />} />
          <Route path="/events/:ownerId/:itemId" element={<GuestEvent />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/admin/chat/:userId" element={<AdminChat />} />
          <Route path="/admin/u/:userId" element={<AdminUser />} />
          <Route path="*" element={<Navigate to="/trips" replace />} />
        </Routes>
      </main>
    </div>
  )
}
