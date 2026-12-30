import { useState, type ReactNode } from 'react'
import { Welcome } from './Welcome'
import { AnalyticsNotice } from './AnalyticsNotice'
import { IconSuitcase } from './navigationIcons'

// One seasonal switch for the public page, including its static HTML.
const newYear = true

function PublicNavigation() {
  const [expanded, setExpanded] = useState(false)
  function jump(id: string) {
    setExpanded(false)
    const target = document.getElementById(id)
    target?.focus({ preventScroll: true })
    requestAnimationFrame(() => target?.scrollIntoView({ block: 'start' }))
  }
  return <header className="home-header">
    <button className="route-skip" onClick={() => jump('main-content')}>К содержимому</button>
    <nav className="home-navigation" aria-label="Основная навигация" onKeyDown={event => {
      if (expanded && event.key === 'Escape') {
        setExpanded(false)
        document.getElementById('home-menu-button')?.focus()
      }
    }}>
      <a className="home-brand" href="#/trips" onClick={event => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault()
          setExpanded(false)
          window.scrollTo(0, 0)
        }
      }}>
        <span className="home-mark"><IconSuitcase size={44}/></span>Своим ходом
      </a>
      <button className="home-menu-button" id="home-menu-button" aria-label="Меню" aria-controls="home-links"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span/></button>
      <div id="home-links" className="home-links" hidden={!expanded}>
        <button onClick={() => jump('benefits')}>Возможности</button>
        <button onClick={() => jump('examples')}>Примеры маршрутов</button>
        <a href="#/explore">Куда поехать</a>
      </div>
      <a href="#/settings" className="btn home-login">Войти</a>
    </nav>
  </header>
}

/** Vite renders the same guest shell as the client, without account or trip data. */
export function PublicHome({analytics = true, prerender = false, children}: {
  analytics?: boolean; prerender?: boolean; children?: ReactNode
}) {
  return <div className="public-home" data-prerender={prerender ? 'home' : undefined} data-winter={newYear || undefined}>
    <PublicNavigation />
    <main id="main-content" tabIndex={-1}>
      {analytics && <div className="home-consent">{prerender ? <AnalyticsNotice /> : children}</div>}
      <Welcome />
    </main>
    <footer className="home-footer">
      <strong>Своим ходом<span>Бесплатно · без рекламы</span></strong>
      <a href="#/settings">Войти в кабинет</a>
      <a href="./images/ATTRIBUTION.txt" target="_blank" rel="noopener noreferrer">Источники и лицензии</a>
    </footer>
  </div>
}
