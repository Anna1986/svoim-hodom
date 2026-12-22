import { fileRequest, maxBytes } from './files.mjs'
import { auth, session } from './auth.mjs'
import { ApiError, requireInput, sync } from './sync.mjs'

const reply = (statusCode, data) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(data),
})

export function createHandler(store, { clock = Date.now, deliver, limit, objects } = {}) {
  return async event => {
    try {
      if (event.httpMethod !== 'POST') return reply(405, { error: 'method' })
      const route = /^\/v1\/(sync|signup|recover|confirm|login|logout|upload|download)$/.exec(event.path)?.[1]
      if (!route) return reply(404, { error: 'not_found' })
      const files = route === 'upload' || route === 'download'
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
      if (files) {
        if (!objects || !limit) return reply(503, { error: 'files_disabled' })
        return reply(200, await fileRequest(store, objects, bearer, now, body, route === 'upload'))
      }
      if (route !== 'sync' && route !== 'logout') {
        if (!limit || !deliver) return reply(503, { error: 'auth_disabled' })
        return reply(200, await auth(store, route, body, { deliver, now }))
      }
      const result = await store(async tx => {
        const actor = await session(tx, bearer, now)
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
