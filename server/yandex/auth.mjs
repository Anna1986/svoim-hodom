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
  const hash = digest(match[1])
  // Route by prefix without an extra read for old callers. A pre-existing
  // random bearer with the same prefix still falls back to its original key.
  const modern = match[1].startsWith('v2_') ? await tx.get('sessions', 'access:'+hash) : null
  const key = modern ? 'access:'+hash : hash
  const active = modern ?? await tx.get('sessions', key)
  if (modern) {
    const family=await tx.get('sessions',modern.family)
    if(!family||family.until<=now||family.account!==modern.account||family.generation!==modern.generation)invalid()
  }
  if (!active || active.until <= now) invalid()
  const account = await tx.get('accounts', active.account)
  if (!account || account.pendingActivation || active.generation !== account.generation) invalid()
  return { uid: account.uid, key }
}

// Separate key spaces keep refresh credentials unusable as access bearers,
// including after rolling back to an older handler.
async function issue(tx,family,record,uid,now){
  const token='v2_'+randomBytes(30).toString('base64url'),refresh=random()
  const until=Math.min(now+3600000,record.until)
  const hash=digest(refresh)
  await tx.put('sessions',family,{...record,hash})
  await tx.put('sessions','refresh:'+hash,{family})
  await tx.put('sessions','access:'+digest(token),{
    account:record.account,generation:record.generation,until,family
  })
  return {uid,token,until,refresh,deadline:record.until}
}

async function rotate(store,refresh,now){
  if(typeof refresh!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(refresh))invalid()
  const hash=digest(refresh)
  const result=await store(async tx=>{
    const link=await tx.get('sessions','refresh:'+hash)
    if(!link)return null
    const family=await tx.get('sessions',link.family)
    if(!family)return null
    const account=await tx.get('accounts',family.account)
    if(family.hash!==hash||family.until<=now||!account||account.pendingActivation||account.generation!==family.generation){
      // Commit replay revocation before returning 401 outside the transaction.
      await tx.remove('sessions',link.family)
      return null
    }
    return issue(tx,link.family,{account:family.account,generation:family.generation,until:family.until},account.uid,now)
  })
  return result??invalid()
}

export async function logout(tx,bearer,now){
  const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(bearer??'')
  if(!match)invalid()
  const key='access:'+digest(match[1])
  const row=await tx.get('sessions',key)
  // A sleeping tab can revoke its own family even after its access expired.
  if(row){
    await tx.remove('sessions',row.family)
    await tx.remove('sessions',key)
  }else{
    const actor=await session(tx,bearer,now)
    await tx.remove('sessions',actor.key)
  }
  return {signedOut:true}
}

export async function auth(store, route, body, { deliver, now, directory=false }) {
  if(route==='login'&&Object.hasOwn(body,'refresh'))return rotate(store,body.refresh,now)
  if (route === 'signup' || route === 'recover') {
    const email = address(body.email)
    const account = digest(email)
    const token = random()
    const issue = await store(async tx => {
      const current = await tx.get('accounts', account)
      if (Boolean(current) !== (route === 'recover')) return false
      const previous = await tx.get('links', account)
      if (previous && previous.issued + 60000 > now) return false
      const hash = digest(token)
      if (previous?.indexed) await tx.remove('links', 'reset:' + previous.hash)
      if (current) await tx.put('links', 'reset:' + hash, { account, uid: current.uid, generation: current.generation })
      await tx.put('links', account, { hash, issued: now, route, indexed: !!current })
      return true
    })
    // Never send inside a retryable database callback.
    if (issue) await deliver({ email, token, route })
    return { accepted: true }
  }
  const { password } = body
  requireInput(typeof password === 'string' && password.length <= 256)
  if (route === 'confirm') {
    requireInput(password.length >= 12 && typeof body.token === 'string' && /^[\w-]{43}$/.test(body.token))
    const hash = digest(body.token)
    const key = 'reset:' + hash
    // Legacy links and registration still require the address. An old client
    // can also submit an address with a new link, but cannot retarget it.
    const supplied = Object.hasOwn(body, 'email') ? address(body.email) : undefined
    async function resolve(tx) {
      const index = await tx.get('links', key)
      const account = index?.account ?? (supplied && digest(supplied))
      if (!account || (supplied && digest(supplied) !== account)) invalid()
      const link = await tx.get('links', account)
      if (!link || link.hash !== hash || link.issued + 900000 <= now) invalid()
      if (Boolean(index) !== Boolean(link.indexed) || (index && link.route !== 'recover')) invalid()
      return { account, link, index }
    }
    await store(resolve)
    const salt = random()
    const verifier = (await deriveKey(password, salt)).toString('base64')
    return store(async tx => {
      const { account, link, index } = await resolve(tx)
      const current = await tx.get('accounts', account)
      if (Boolean(current) !== (link.route === 'recover')) invalid()
      if (index && (current.uid !== index.uid || current.generation !== index.generation)) invalid()
      const email = current?.email ?? supplied
      if (!email || digest(email) !== account) invalid()
      const uid=current?.uid??randomUUID()
      if(directory&&!current)await tx.put('directory',uid,{id:uid,email,created_at:new Date(now).toISOString(),last_sign_in_at:null})
      await tx.put('accounts', account, {
        uid, generation: (current?.generation ?? 0) + 1,
        email, salt, verifier,
      })
      await tx.remove('links', account)
      if (index) await tx.remove('links', key)
      // Match only the browser's own saved login, without returning an identifier.
      return { confirmed: true, ...(index && !supplied ? { sessionTag: digest(body.token + ':' + uid) } : {}) }
    })
  }
  if (route !== 'login') throw new ApiError(404, 'not_found')
  const account = digest(address(body.email))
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
    if(body.remember===true)return issue(tx,'family:'+randomUUID(),{
      account,generation:record.generation,until:now+30*86400000
    },record.uid,now)
    await tx.put('sessions', digest(token), { account, generation: record.generation, until })
    return { token, until, uid: record.uid }
  })
}
