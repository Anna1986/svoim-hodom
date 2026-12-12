import { Welcome } from './Welcome'
import { AnalyticsNotice } from './AnalyticsNotice'
import { AppNavigation } from './AppNavigation'

/** Deterministic public shell; shared navigation and content, never user data. */
export function PublicHome() {
  return <div className="app route-shell" data-prerender="home">
    <AppNavigation />
    <main className="main route-main" id="main-content" tabIndex={-1}><AnalyticsNotice /><Welcome /></main>
  </div>
}
