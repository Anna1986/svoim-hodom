// Offline administrative entry point only. Supply the complete trusted source
// projection (id, email, email_confirmed_at). Never call from an HTTP route.
import { address } from './auth.mjs'
import { digest } from './sync.mjs'

export async function importAccounts(store, users) {
  const identities = new Map(), owners = new Set()
  let deferred = 0
  for (const { id, email, email_confirmed_at: confirmed } of users) {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) || owners.has(id))
      throw Error('Invalid or duplicate owner')
    owners.add(id)
    const normalized = address(email)
    const key = digest(normalized)
    if (identities.has(key)) throw Error('Duplicate email')
    if (confirmed !== null && (typeof confirmed !== 'string' || !Number.isFinite(Date.parse(confirmed))))
      throw Error('Missing confirmation status')
    identities.set(key, { uid:id, email:normalized, confirmed:confirmed !== null })
    if (confirmed === null) deferred++
  }
  return store(async tx => {
    let created = 0
    for (const [key, identity] of identities) {
      const { uid,email,confirmed } = identity
      const prior = await tx.get('accounts', key)
      const binding = await tx.get('import-owners', uid)
      if (binding !== undefined || prior !== undefined) {
        if (!confirmed || binding !== key || prior?.uid !== uid || prior.email !== email)
          throw Error('Identity conflict')
        continue
      }
      if (!confirmed) continue
      await tx.remove('links',key)
      await tx.put('import-owners',uid,key)
      await tx.put('accounts',key,{uid,email,generation:0,pendingActivation:true})
      created++
    }
    return {created,deferred,unchanged:users.length-created-deferred}
  })
}
