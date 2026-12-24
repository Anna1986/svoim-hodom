import { companions } from './companions.mjs'
import { fileRequest, maxBytes } from './files.mjs'
import { auth, session } from './auth.mjs'
import { ApiError, requireInput, sync } from './sync.mjs'

const reply = (statusCode, data) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(data),
})

export function createHandler(store, { clock = Date.now, deliver, limit, objects, workspace } = {}) {
  return async event => {
    try {
      if (event.httpMethod !== 'POST') return reply(405, { error: 'method' })
      const route = /^\/v1\/(workspace|profile|companions|trips|sync|signup|recover|confirm|login|logout|files|detach|upload|download)$/.exec(event.path)?.[1]
      if (!route) return reply(404, { error: 'not_found' })
      const files = ['files','detach','upload','download'].includes(route)
      const max = route === 'upload' ? 4 * Math.ceil(maxBytes / 3) + 4096 : 131072
      if (typeof event.body !== 'string' || Buffer.byteLength(event.body) > Math.ceil(max / 3) * 4) {
        return reply(413, { error: 'too_large' })
      }
      const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body
      if (Buffer.byteLength(text) > max) return reply(413, { error: 'too_large' })
      let body
      try { body = JSON.parse(text) } catch { return reply(400, { error: 'invalid_json' }) }
      requireInput(body && typeof body === 'object' && !Array.isArray(body))
      const now = clock()
      if (limit && !await limit(event, route)) return reply(429, { error: 'rate_limit' })
      const bearer = event.headers?.authorization ?? event.headers?.Authorization
      if(route==='workspace'){
        if(!limit||!workspace)return reply(404,{error:'not_found'})
        return reply(200,await workspace(store,objects,bearer,body,clock))
      }
      if (files) {
        if (!objects || !limit) return reply(503, { error: 'files_disabled' })
        return reply(200, await fileRequest(store, objects, bearer, now, body, route === 'upload' || route === 'detach', route))
      }
      if (route === 'profile') {
        if (!limit) return reply(503, {error:'profile_disabled'})
        return reply(200, await store(async tx => {
          const {uid}=await session(tx,bearer,now)
          requireInput(Object.keys(body).every(key=>key==='name'))
          const profile=await tx.get('profiles',uid)
          if ('name' in body) {
            requireInput(typeof body.name==='string' && body.name.trim() && Array.from(body.name.trim()).length<=50)
            const name=body.name.trim()
            await tx.put('profiles',uid,{...profile,name})
            return {name}
          }
          return {name:profile?.name??null}
        }))
      }
      if (route === 'companions') {
        if (!limit) return reply(503, {error:'companions_disabled'})
        return reply(200, await store(async tx => {
          const actor = await session(tx,bearer,now)
          return companions(tx,actor.uid,body,now)
        }))
      }
      if (!['sync','logout','trips'].includes(route)) {
        if (!limit || !deliver) return reply(503, { error: 'auth_disabled' })
        return reply(200, await auth(store, route, body, { deliver, now, directory:!!workspace }))
      }
      const result = await store(async tx => {
        const actor = await session(tx, bearer, now)
        if (route === 'trips') {
          const cursor = body.cursor ?? ''
          requireInput(typeof cursor === 'string' && /^[a-zA-Z0-9_-]{0,80}$/.test(cursor))
          const page = await tx.after('owned/'+actor.uid, cursor, 21)
          const trips = page.slice(0,20)
          return { trips, next: page.length > 20 ? trips.at(-1).id : null }
        }
        if (route === 'logout') {
          await tx.remove('sessions', actor.key)
          return { signedOut: true }
        }
        return sync(tx, actor.uid, body)
      })
      return reply(200, result)
    } catch (error) {
      return error instanceof ApiError ? reply(error.status, { error: error.message })
        : reply(503, { error: 'unavailable' })
    }
  }
}
