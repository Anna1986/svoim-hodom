import { Welcome } from './Welcome'
import { AnalyticsNotice } from './AnalyticsNotice'
import { IconSuitcase, IconCompass, IconUser } from './navigationIcons'

/** Guest shell only; its geometry matches App. No sessions or personal data enter this build. */
export function PublicHome() {
  return <div className="app" data-prerender="home">
    <nav className="nav">
      <a href="#/trips" className="nav-brand" aria-label="На главную — мои поездки"><IconSuitcase size={26} /> Своим ходом</a>
      <a href="#/settings" className="nav-account"><span className="nav-login"><span className="avatar avatar-guest" style={{width:36,height:36,fontSize:16.2}} aria-hidden>👤</span> Войти в кабинет</span></a>
      <a href="#/trips" className="nav-item active" aria-current="page"><span className="nav-icon" aria-hidden><IconSuitcase size={26} /></span><span className="nav-label">Поездки</span></a>
      <a href="#/explore" className="nav-item"><span className="nav-icon" aria-hidden><IconCompass size={26} /></span><span className="nav-label">Куда поехать</span></a>
      <a href="#/settings" className="nav-item nav-profile"><span className="nav-icon" aria-hidden><IconUser size={26} /></span><span className="nav-label">Войти</span></a>
    </nav>
    <main className="main"><AnalyticsNotice /><Welcome /></main>
  </div>
}
