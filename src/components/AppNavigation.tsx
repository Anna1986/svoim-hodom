import { IconCalendar, IconCompass, IconSuitcase, IconUser } from './navigationIcons'
import { activeNavigation, calendarTarget, NAV_LABELS } from '../navigation'

/** Shared by the actual application and the public prerender; no auth or DB imports. */
export function AppNavigation({pathname='/trips', search='', account, unread=0}: {
  pathname?:string; search?:string; account?:React.ReactNode; unread?:number
}) {
  const active = activeNavigation(pathname,search)
  const items = [
    {key:'trips',to:'/trips',Icon:IconSuitcase},
    {key:'explore',to:'/explore',Icon:IconCompass},
    {key:'calendar',to:calendarTarget(pathname),Icon:IconCalendar},
    {key:'profile',to:'/settings',Icon:IconUser},
  ] as const
  return <>
    <button className="route-skip" onClick={()=>document.getElementById('main-content')?.focus()}>К содержимому</button>
    <nav className="route-nav" aria-label="Основная навигация">
      <a href="#/trips" className="route-brand" aria-label="Своим ходом — на главную"><IconSuitcase size={24}/><span>Своим ходом</span></a>
      <div className="route-nav-links">
        {items.map(({key,to,Icon},i)=><a key={key} href={'#'+to} data-nav={key} className={'route-nav-item'+(active===key?' is-active':'')} aria-current={active===key?'page':undefined}>
          <span className="route-nav-icon"><Icon size={24}/>{key==='profile'&&unread>0&&<span className="route-unread"><span className="route-sr-only">Новых сообщений: {unread}</span></span>}</span>
          <span className="route-nav-label">{NAV_LABELS[i]}</span>
        </a>)}
      </div>
      <a href="#/settings" className="route-account">{account||<><IconUser size={24}/><span>Войти в кабинет</span></>}</a>
    </nav>
  </>
}
