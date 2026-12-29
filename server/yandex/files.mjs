import { ApiError, digest, requireInput } from './sync.mjs'
import { session } from './auth.mjs'

export const maxBytes = 1792 * 1024 // 1.75 MiB, leaves room for double base64 and JSON
const valid = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value)

export function objectStorage({ bucket, iamToken, send = fetch }) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('Invalid bucket')
  return async (method, key, body) => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid object key')
    const response = await send('https://storage.yandexcloud.net/' + bucket + '/attachments/' + key, {
      method, redirect: 'error', signal: AbortSignal.timeout(10000), body,
      headers: { Authorization: 'Bearer ' + await iamToken(), 'Content-Type': 'application/octet-stream' },
    })
    if (!response.ok) throw new Error('Object unavailable')
    if (method === 'GET') {
      const size = Number(response.headers.get('content-length'))
      if (!Number.isSafeInteger(size) || size < 1 || size > maxBytes) throw new Error('Invalid object size')
      // Bound actual data, even if the storage response misreports its size.
      const reader = response.body?.getReader()
      if (!reader) throw new Error('Empty object response')
      const chunks = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > size || total > maxBytes) throw new Error('Invalid object size')
          chunks.push(value)
        }
        if (total !== size) throw new Error('Invalid object size')
        return Buffer.concat(chunks, total)
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
    }
  }
}

// Only item attachments. A client cannot pass a storage path, bucket or owner.
// Immutable keys keep retries safe. Unreferenced objects need offline cleanup.
export async function fileRequest(store, objects, bearer, now, body, writing, action = "") {
  const { tripId, itemId, fileId } = body
  requireInput(valid(tripId) && valid(itemId) && (action==='files' || valid(fileId)))
  if(action==='files') requireInput(!('cursor' in body) || body.cursor==='' || valid(body.cursor))
  const scope = 'files/' + tripId + '/' + itemId
  const check = async tx => {
    const { uid } = await session(tx, bearer, now)
    const head = await tx.get('trips', tripId)
    const role = head?.owner === uid ? 'owner' : (await tx.get('members/' + tripId, uid))?.role
    const item = await tx.get('records/' + tripId, itemId)
    const trip = await tx.get('records/' + tripId, tripId)
    if (!head || !trip || trip.data.trashedAt || !item || item.deleted || item.kind !== 'item'
        || !['owner', 'editor', 'viewer'].includes(role) || (writing && role === 'viewer')) {
      throw new ApiError(403, 'forbidden')
    }
    if(action==='files'){
      const records=await tx.after(scope,body.cursor??'',21)
      const files=records.slice(0,20).map(({metadata:m,size})=>{
        requireInput(valid(m?.id))
        return {id:m.id,name:m.name,mime:m.mime,createdAt:m.createdAt,size}
      })
      return {files,next:records.length>20?files.at(-1).id:null}
    }
    return tx.get(scope, fileId)
  }
  if(action==='files') return store(check)
  if(action==='detach') return store(async tx=>{
    const prior=await check(tx)
    if(prior)await tx.put('detached/'+tripId+'/'+itemId,fileId,{hash:prior.hash})
    await tx.remove(scope,fileId)
    return {removed:true}
  })
  const current = await store(check)
  if (!writing) {
    if (!current) throw new ApiError(404, 'not_found')
    const bytes = await objects('GET', current.key)
    if (bytes.length !== current.size || digest(bytes) !== current.hash) throw new Error('File mismatch')
    // Recheck after network I/O, including membership revocation or logout.
    const latest = await store(check)
    if (!latest || latest.key !== current.key || latest.hash !== current.hash || latest.size !== current.size) {
      throw new ApiError(403, 'forbidden')
    }
    return { fileId, content: bytes.toString('base64') }
  }
  requireInput(typeof body.content === 'string' && body.content.length <= 4 * Math.ceil(maxBytes / 3))
  const bytes = Buffer.from(body.content, 'base64')
  requireInput(bytes.length > 0 && bytes.length <= maxBytes && bytes.toString('base64') === body.content)
  const hash = digest(bytes)
  const key = digest(JSON.stringify([tripId, itemId, fileId, hash]))
  if (current && current.key !== key) throw new ApiError(409, 'conflict')
  if (!current) {
    const {name='файл',mime='application/octet-stream',createdAt=now}=body
    requireInput(typeof name==='string' && name.length<=512 && typeof mime==='string' && mime.length<=128 && Number.isSafeInteger(createdAt))
    const metadata={id:fileId,ownerType:'item',ownerId:itemId,name,mime,createdAt,size:bytes.length}
    await objects('PUT', key, bytes)
    await store(async tx => {
      const latest = await check(tx)
      if (latest && latest.key !== key) throw new ApiError(409, 'conflict')
      if(!latest){
        await tx.put(scope, fileId, { key, hash, size: bytes.length, metadata })
        await tx.remove('detached/'+tripId+'/'+itemId,fileId)
      }
    })
  }
  return { fileId, size: bytes.length }
}
