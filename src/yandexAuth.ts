import type { Identity } from './yandexSync'

// Tokens never enter localStorage, IndexedDB, URLs or the analytics frame.
export function accountClient(origin: string, send: typeof fetch = fetch) {
  const url = new URL(origin)
  if (url.protocol !== 'https:' || origin !== url.origin) throw new Error('Invalid API origin')
  let active: (Identity & { until: number }) | null = null
  let generation = 0
  function session() {
    if (active && active.until <= Date.now()) active = null
    return active && { uid: active.uid, token: active.token }
  }
  async function post(path: string, data: object, bearer?: string) {
    const response = await send(origin + '/v1/' + path, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw Object.assign(new Error('Account request failed'), { status: response.status })
    return response.json()
  }
  async function login(email: string, password: string) {
    const version = ++generation
    active = null
    const { uid, token, until } = await post('login', { email, password })
    if (version !== generation || typeof uid !== 'string' || !uid || typeof token !== 'string' ||
      !/^[\w-]{43}$/.test(token) || !Number.isSafeInteger(until) || until <= Date.now()) throw new Error('Invalid session')
    active = { uid, token, until }
    return uid as string
  }
  async function listTrips() {
    const identity = session()
    if (!identity) throw Object.assign(new Error('Login required'), {status:401})
    const trips: {id:string, title:string, trash:boolean}[] = []
    let cursor = ''
    for (;;) {
      const page = await post('trips', {cursor}, identity.token)
      if (session()?.token !== identity.token) throw new Error('Session changed')
      if (!Array.isArray(page?.trips) || page.trips.length > 20) throw new Error('Invalid list')
      for (const row of page.trips) {
        if (typeof row?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(row.id) ||
            row.id <= cursor || typeof row.title !== 'string' || typeof row.trash !== 'boolean')
          throw new Error('Invalid trip')
        trips.push({id:row.id,title:row.title,trash:row.trash})
        cursor = row.id
      }
      if (page.next === null) return trips
      if (page.trips.length !== 20 || page.next !== cursor) throw new Error('Invalid cursor')
    }
  }
  async function logout() {
    generation++
    const previous = active
    active = null
    if (previous) await post('logout', {}, previous.token)
  }
  async function confirm(email: string, token: string, password: string) {
    const result = await post('confirm', { email, token, password })
    if (!result.confirmed) throw new Error('Confirmation failed')
    generation++
    active = null
  }
  return {
    session, login, logout, confirm, listTrips,
    signup: (email: string) => post('signup', { email }),
    recover: (email: string) => post('recover', { email }),
  }
}
