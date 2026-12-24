import type { SupabaseClient } from '@supabase/supabase-js'
import type { SyncBackend } from './syncBackend'

const COLS = 'user_id, trip_id, id, kind, data, updated_at, deleted, server_updated_at'

export function createSupabaseSync(client: SupabaseClient, bucket: string): SyncBackend {
  return {
    async memberships(uid) {
      const { data, error } = await client.from('trip_members').select('owner_id, trip_id, role').eq('user_id', uid)
      if (error) throw error
      return data ?? []
    },
    async joined(owner, tripId, offset, limit) {
      const { data, error } = await client.from('records').select(COLS)
        .eq('user_id', owner).eq('trip_id', tripId).order('id').range(offset, offset + limit - 1)
      if (error) throw error
      return data ?? []
    },
    async changes(cursor, limit) {
      const { data, error } = await client.from('records').select(COLS)
        .gt('server_updated_at', cursor).order('server_updated_at', { ascending: true }).limit(limit)
      if (error) throw error
      return data ?? []
    },
    async findRecord(id) {
      const { data } = await client.from('records').select(COLS).eq('id', id).limit(1)
      return data?.[0]
    },
    async updateExisting(owner, id, patch) {
      const { error } = await client.from('records').update(patch).eq('user_id', owner).eq('id', id)
      if (error) throw error
    },
    async upsert(row) {
      const { error } = await client.from('records').upsert(row)
      if (error) throw error
    },
    async upload(path, file) {
      const { error } = await client.storage.from(bucket).upload(path, file, { upsert: true, contentType: file.type })
      if (error) throw error
    },
    async remove(path) {
      // Preserve the existing best-effort cleanup before writing a tombstone.
      await client.storage.from(bucket).remove([path])
    },
    async download(owner, id) {
      const { data, error } = await client.storage.from(bucket).download(`${owner}/${id}`)
      return error ? null : data
    },
    async profile(uid) {
      const { data, error } = await client.from('profiles').select('name').eq('user_id', uid).maybeSingle()
      return error ? null : data
    },
    async rename(uid, name) {
      const { data, error } = await client.from('profiles').update({ name }).eq('user_id', uid).select('name').single()
      return error ? null : data
    },
  }
}
