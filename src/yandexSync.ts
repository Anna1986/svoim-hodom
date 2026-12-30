// Experimental transport. Not selected by the production Supabase client.
export type Identity = { uid: string; token: string; epoch?: symbol }
export type Change = { id: string; kind: 'trip' | 'item'; deleted: boolean; data: Record<string, unknown> }
export type Operation = { key: string; base: number } & ((Change & { deleted: false }) | { kind: 'item'; id: string; deleted: true; data?: never })
type RequestPage = { tripId: string; cursor: number; operations: Operation[] }
type Receipt = { key: string; revision: number }
export type ResponsePage = {
  tripId: string; owner: string; role: 'owner' | 'editor' | 'viewer'
  cursor: number; more: boolean; changes: (Change & { revision: number })[]
  acknowledgements: Receipt[]
}

export class SyncHttpError extends Error {
  status: number
  constructor(status: number) {
    super('Sync HTTP ' + status)
    this.status = status
  }
}

// Flush one trip. Persist receipts, data and cursor atomically in the caller.
// The caller keeps stable operation keys until commit succeeds, even on timeout.
export function tripSync(origin: string, session: () => Identity | null, send: typeof fetch = fetch) {
  const url = new URL(origin)
  if (url.protocol !== 'https:' || origin !== url.origin) throw new Error('Invalid API origin')
  return async (page: RequestPage, commit: (uid: string, page: ResponsePage) => Promise<void>, signal?: AbortSignal) => {
    const identity = session()
    if (!identity) throw new SyncHttpError(401)
    const { token, uid } = identity
    const response = await send(origin + '/v1/sync', {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(page),
    })
    if (!response.ok) throw new SyncHttpError(response.status)
    const result: ResponsePage = await response.json()
    const { cursor, changes, acknowledgements } = result
    let previous = page.cursor
    if (result.tripId !== page.tripId || !result.owner || !['owner', 'editor', 'viewer'].includes(result.role)
      || typeof result.more !== 'boolean' || !Number.isSafeInteger(cursor) || cursor < page.cursor
      || !Array.isArray(changes) || changes.length > 20 || !Array.isArray(acknowledgements)
      || acknowledgements.length !== page.operations.length
      || acknowledgements.some((r, i) => r.key !== page.operations[i].key || !Number.isSafeInteger(r.revision) || r.revision < 1)
    ) throw new Error('Invalid sync response')
    for (const row of changes) {
      if (!Number.isSafeInteger(row.revision) || row.revision <= previous || !row.id
        || typeof row.deleted !== 'boolean' || !['trip', 'item'].includes(row.kind)
        || (row.kind === 'trip') !== (row.id === page.tripId)
        || (!row.deleted && (row.data.id !== row.id || (row.kind === 'item' && row.data.tripId !== page.tripId)))
      ) throw new Error('Invalid sync change')
      previous = row.revision
    }
    if (previous !== cursor || (result.more && cursor === page.cursor)) throw new Error('Invalid sync cursor')
    signal?.throwIfAborted()
    const current = session()
    if (current?.uid !== uid || (identity.epoch ? current.epoch !== identity.epoch : current.token !== token)) throw new SyncHttpError(401)
    await commit(uid, result)
    return result.more
  }
}
