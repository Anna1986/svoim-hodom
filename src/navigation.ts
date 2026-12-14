/** UI destinations use existing HashRouter paths and the existing trip calendar query. */
export const NAV_LABELS = ['Мои поездки', 'Куда поехать', 'Календарь', 'Профиль'] as const
export type NavigationKey = 'trips' | 'explore' | 'calendar' | 'profile'
export function calendarTarget(pathname: string) {
  const match = pathname.match(/^\/trips\/([^/]+)(?:\/|$)/)
  return match && match[1] !== 'new' ? `/trips/${match[1]}?tab=plan&view=calendar` : '/trips?view=calendar'
}
export function activeNavigation(pathname: string, search: string): NavigationKey {
  if (new URLSearchParams(search).get('view') === 'calendar' && pathname.startsWith('/trips')) return 'calendar'
  if (pathname.startsWith('/explore')) return 'explore'
  if (/^\/(settings|admin|planning|reset-password)(\/|$)/.test(pathname)) return 'profile'
  return 'trips'
}
