import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { ApiError, digest, requireInput } from './sync.mjs'

const derive = promisify(scrypt)
const random = () => randomBytes(32).toString('base64url')
const invalid = () => { throw new ApiError(401, 'unauthorized') }
const deriveKey = (password, salt) => derive(password, salt, 64, {
  N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024,
})
export function address(value) {
  requireInput(typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value))
  return value.toLowerCase()
}

export async function session(tx, authorization, now) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '')
  if (!match) invalid()
  const key = digest(match[1])
  const active = await tx.get('sessions', key)
  if (!active || active.until <= now) invalid()
  const account = await tx.get('accounts', active.account)
  if (!account || account.pendingActivation || active.generation !== account.generation) invalid()
  return { uid: account.uid, key }
}

// For the prototype only. The HTTP boundary keeps these routes disabled unless
// both a trusted request limiter and a delivery adapter are supplied.
export async function auth(store, route, body, { deliver, now, directory=false }) {
  if (route === 'signup' || route === 'recover') {
    const email = address(body.email)
    const account = digest(email)
    const token = random()
    const issue = await store(async tx => {
      const current = await tx.get('accounts', account)
      if (Boolean(current) !== (route === 'recover')) return false
      const previous = await tx.get('links', account)
      if (previous && previous.issued + 60000 > now) return false
      await tx.put('links', account, { hash: digest(token), issued: now, route })
      return true
    })
    // Never send inside a retryable database callback.
    if (issue) await deliver({ email, token, route })
    return { accepted: true }
  }
  const { password } = body
  requireInput(typeof password === 'string' && password.length <= 256)
  const email = address(body.email)
  const account = digest(email)
  if (route === 'confirm') {
    requireInput(password.length >= 12 && typeof body.token === 'string' && body.token.length === 43)
    const hash = digest(body.token)
    const check = link => {
      if (!link || link.hash !== hash || link.issued + 900000 <= now) invalid()
    }
    await store(async tx => check(await tx.get('links', account)))
    const salt = random()
    const verifier = (await deriveKey(password, salt)).toString('base64')
    return store(async tx => {
      const link = await tx.get('links', account)
      check(link)
      const current = await tx.get('accounts', account)
      if (Boolean(current) !== (link.route === 'recover')) invalid()
      const uid=current?.uid??randomUUID()
      if(directory&&!current)await tx.put('directory',uid,{id:uid,email,created_at:new Date(now).toISOString(),last_sign_in_at:null})
      await tx.put('accounts', account, {
        uid, generation: (current?.generation ?? 0) + 1,
        email, salt, verifier,
      })
      await tx.remove('links', account)
      return { confirmed: true }
    })
  }
  if (route !== 'login') throw new ApiError(404, 'not_found')
  const record = await store(tx => tx.get('accounts', account))
  const candidate = await deriveKey(password, record?.salt ?? random())
  if (!record || record.pendingActivation || !timingSafeEqual(candidate, Buffer.from(record.verifier, 'base64'))) invalid()
  const token = random()
  const until = now + 3600000
  return store(async tx => {
    const current = await tx.get('accounts', account)
    if (current?.generation !== record.generation || current.uid !== record.uid) invalid()
    if(directory){
      const info=await tx.get('directory',record.uid)
      if(info)await tx.put('directory',record.uid,{...info,last_sign_in_at:new Date(now).toISOString()})
    }
    await tx.put('sessions', digest(token), { account, generation: record.generation, until })
    return { token, until, uid: record.uid }
  })
}
