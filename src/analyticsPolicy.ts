import policy from './analyticsPolicy.json' with { type: 'json' }
export { policy }
export type Screen = keyof typeof policy.screens
export type Goal = 'registration_success' | 'trip_created' | 'ticket_added' | 'booking_added' | 'companion_invited' | 'planning_order'
export function screenFor(path: string): Screen | null {
  if(path==='/')return null // HashRouter redirects to /trips; count only the resulting screen.
  if(path==='/trips')return 'home'
  if(path==='/explore')return 'directions'
  if(path==='/trips/new')return 'trip_new'
  if(/^\/admin(?:\/|$)/.test(path))return 'admin'
  if(path==='/settings/trash')return 'trash'
  if(path==='/settings')return 'profile'
  if(path==='/reset-password')return 'password'
  if(path==='/planning/new')return 'planning_new'
  if(path==='/planning')return 'planning'
  if(/^\/planning\/[^/]+$/.test(path))return 'planning_order'
  if(/^\/trips\/[^/]+\/items\/new$/.test(path)||/^\/trips\/[^/]+\/add$/.test(path))return 'item_new'
  if(/^\/trips\/[^/]+\/today$/.test(path))return 'day'
  if(/^\/trips\/[^/]+\/budget$/.test(path))return 'budget'
  if(/^\/trips\/[^/]+\/edit$/.test(path))return 'trip_edit'
  if(/^\/trips\/[^/]+$/.test(path))return 'trip'
  if(/^\/items\/[^/]+\/edit$/.test(path))return 'item_edit'
  if(/^\/items\/[^/]+$/.test(path))return 'item'
  if(/^\/join\/[^/]+$/.test(path))return 'invitation'
  if(/^\/event-join\/[^/]+$/.test(path))return 'event_invitation'
  if(/^\/s\/[^/]+$/.test(path))return 'shared'
  if(/^\/events\/[^/]+\/[^/]+$/.test(path))return 'guest_event'
  return null
}
export function safeAttribution(search: string): Record<string,string> {
  const params=new URLSearchParams(search),out:Record<string,string>={}
  for(const [key,allowed] of Object.entries(policy.utm)) {
    const value=params.get(key)
    if(value && (allowed as string[]).includes(value))out[key]=value
  }
  return out
}
export function safeReferrer(raw: string): string {
  try {const host=new URL(raw).hostname.toLowerCase();return Object.entries(policy.referrers).find(([domain])=>host===domain||host.endsWith('.'+domain))?.[1]||''}catch{return ''}
}
export function safePageUrl(screen: Screen, attribution: Record<string,string>={}): string {
  const url=new URL(policy.origin+'/');url.searchParams.set('screen',screen)
  for(const [key,value]of Object.entries(safeAttribution(new URLSearchParams(attribution).toString())))url.searchParams.set(key,value)
  return url.href
}
export function itemGoal(category: string): Goal | null {
  return ['flight','transport'].includes(category)?'ticket_added':['hotel','car'].includes(category)?'booking_added':null
}
