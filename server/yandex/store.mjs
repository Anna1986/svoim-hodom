import { ApiError } from './sync.mjs'

// Buffer writes until the last read. A failed operation discards the entire
// batch, including receipts. Keep this state inside the SDK retry callback.
export function transactional(driver) {
  return work => driver(async db => {
    const pending = new Map()
    const stage = (scope, key, value) => {
      if (!pending.has(scope)) pending.set(scope, new Map())
      pending.get(scope).set(key, value)
    }
    const result = await work({
      get(scope, key) {
        const edits = pending.get(scope)
        return edits?.has(key) ? edits.get(key) : db.get(scope, key)
      },
      put: stage,
      remove: (scope, key) => stage(scope, key, undefined),
      async after(scope, cursor, count) {
        const edits = pending.get(scope) ?? new Map()
        const entries = new Map(await db.range(scope, cursor, count + edits.size))
        for (const [key, value] of edits) {
          if (key <= cursor) continue
          if (value === undefined) entries.delete(key)
          else entries.set(key, value)
        }
        return [...entries.keys()].sort().slice(0, count).map(key => entries.get(key))
      },
    })
    for (const [scope, edits] of pending) {
      for (const [key, value] of edits) await db.write(scope, key, value)
    }
    return result
  })
}

export function ydbStore(sql) {
  const execute = transactional(run => sql.begin({ isolation: 'serializableReadWrite' }, tx => run({
    async get(scope, key) {
      const [rows] = await tx`SELECT payload FROM travel_sync
        WHERE scope_id = ${scope} AND row_id = ${key}`
      return rows.length ? JSON.parse(rows[0].payload) : undefined
    },
    async range(scope, cursor, count) {
      const [rows] = await tx`SELECT row_id, payload FROM travel_sync
        WHERE scope_id = ${scope} AND row_id > ${cursor}
        ORDER BY row_id LIMIT CAST(${count} AS Uint64)`
      return rows.map(row => [row.row_id, JSON.parse(row.payload)])
    },
    async write(scope, key, value) {
      if (value === undefined) {
        await tx`DELETE FROM travel_sync WHERE scope_id = ${scope} AND row_id = ${key}`
      } else {
        await tx`UPSERT INTO travel_sync (scope_id, row_id, payload)
          VALUES (${scope}, ${key}, ${JSON.stringify(value)})`
      }
    },
  })))
  // @ydbjs/query wraps non-retryable callback errors after rollback.
  // Only restore our own API errors. Database errors remain unavailable.
  return async work => {
    try {
      return await execute(work)
    } catch (error) {
      if (error?.message === 'Transaction failed.' && error.cause instanceof ApiError) {
        throw error.cause
      }
      throw error
    }
  }
}
