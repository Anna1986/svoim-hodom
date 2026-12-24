import { Dexie, type Table } from 'dexie'
import type { Change, Operation, ResponsePage, Identity, tripSync } from './yandexSync'

type LocalChange = (Change & { deleted: false }) | { kind: 'item'; id: string; deleted: true }
type RecordState = Change & { revision: number }
type Replica = {
  tripId: string
  cursor: number
  generation: number
  rows: Map<string, RecordState>
  pending: Operation[]
  blocked: boolean
}

function empty(tripId: string): Replica {
  return { tripId, cursor: 0, generation: 0, rows: new Map(), pending: [], blocked: false }
}

// Each trip is one atomic snapshot in a separate database. Never reuse the
// production Dexie stores, Supabase cursors or localStorage outbox.
export function offlineTrips(origin: string, session: () => Identity | null, transport: typeof tripSync, send?: typeof fetch) {
  const identity = session()
  if (!identity) throw new Error('Sign in first')
  const { uid, token } = identity
  const db = new Dexie('travel-yandex-v1:' + JSON.stringify([origin, uid]))
  db.version(1).stores({ trips: 'tripId' })
  const table: Table<Replica, string> = db.table('trips')
  function check() {
    const current = session()
    if (current?.uid !== uid || current.token !== token) throw new Error('Session changed')
    return current
  }
  const flush = transport(origin, check, send)

  async function read(tripId: string) {
    check()
    const state = await table.get(tripId)
    check()
    return state ?? empty(tripId)
  }

  function edit(tripId: string, fn: (state: Replica) => void) {
    check()
    return db.transaction('rw', table, async () => {
      const state = await read(tripId)
      fn(state)
      await table.put(state)
      check()
    })
  }

  function save(tripId: string, change: LocalChange) {
    return edit(tripId, state => {
      if (state.blocked) throw new Error('Access revoked')
      if (!/^[\w-]{1,80}$/.test(tripId) || !/^[\w-]{1,80}$/.test(change.id)
        || (change.kind === 'trip') !== (change.id === tripId)
        || (!change.deleted && (change.data.id !== change.id ||
          (change.kind === 'item' && change.data.tripId !== tripId)))) throw new Error('Invalid trip change')
      if (!change.deleted && new Blob([JSON.stringify(change.data)]).size > 32768) throw new Error('Record too large')
      // Never replace an operation: a previous request may have committed even
      // when the response was lost. Its successor waits for the receipt.
      state.pending.push({ ...change, key: crypto.randomUUID(), base: state.rows.get(change.id)?.revision ?? 0 })
    })
  }

  async function snapshot(tripId: string) {
    const state = await read(tripId)
    const visible = new Map<string, Change>()
    if (!state.blocked) {
      for (const row of state.rows.values()) if (!row.deleted) visible.set(row.id, row)
      for (const op of state.pending) {
        if (op.deleted) visible.delete(op.id)
        else visible.set(op.id, op)
      }
    }
    return { records: [...visible.values()], pending: state.pending.length, cursor: state.cursor, blocked: state.blocked }
  }

  function accept(state: Replica, sent: Operation[], page: ResponsePage) {
    for (const [index, op] of sent.entries()) {
      if (state.pending[0]?.key !== op.key) throw new Error('Concurrent sync')
      state.pending.shift()
      const revision = page.acknowledgements[index].revision
      const next = state.pending.find(p => p.id === op.id)
      if (next) next.base = revision
      if ((state.rows.get(op.id)?.revision ?? 0) < revision) {
        state.rows.set(op.id, { ...op, data: op.data ?? {}, revision })
      }
    }
    for (const row of page.changes) {
      if ((state.rows.get(row.id)?.revision ?? 0) < row.revision) state.rows.set(row.id, row)
    }
    state.cursor = page.cursor
    state.generation++
  }

  async function sync(tripId: string, signal?: AbortSignal) {
    const state = await read(tripId)
    if (state.blocked) throw new Error('Access revoked')
    const operations: Operation[] = []
    const ids = new Set<string>()
    for (const op of state.pending) {
      if (ids.has(op.id) || operations.length === 20 ||
        new Blob([JSON.stringify([...operations, op])]).size > 128000) break
      ids.add(op.id)
      operations.push(op)
    }
    const commit = (_uid: string, page: ResponsePage) => edit(tripId, latest => {
      if (latest.generation !== state.generation) throw new Error('Concurrent sync')
      accept(latest, operations, page)
    })
    try {
      const more = await flush({ tripId, cursor: state.cursor, operations }, commit, signal)
      return more || (await read(tripId)).pending.length > 0
    } catch (error) {
      if ((error as {status?: number})?.status !== 403) throw error
      // An editor may simply have become a reader. Only hide the cache if
      // the server also denies a read. Never discard an unsent local change.
      if (operations.length) {
        let readable = false
        try {
          await flush({ tripId, cursor: 0, operations: [] }, async () => { readable = true }, signal)
        } catch (probe) {
          if ((probe as {status?: number})?.status !== 403) throw probe
        }
        if (readable) throw new Error('Read-only trip')
      }
      await edit(tripId, latest => {
        if (latest.generation !== state.generation) return
        latest.rows.clear()
        latest.cursor = 0
        latest.blocked = true
        latest.generation++
      })
      throw error
    }
  }

  return { save, snapshot, sync, close: () => db.close() }
}
