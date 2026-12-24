import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { createSupabaseSync } from '../src/supabaseSync.ts'

function fixture(result = [], status = 200) {
  const calls = []
  const client = createClient('https://sync.invalid', 'test-only', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        calls.push({ url: new URL(url), method: init.method, body: init.body })
        return Response.json(result, { status })
      },
    },
  })
  return { backend: createSupabaseSync(client, 'private-files'), calls }
}

test('membership failures cannot look like the user lost all shared trips', async () => {
  const { backend, calls } = fixture({ message: 'denied' }, 403)
  await assert.rejects(backend.memberships('member'), { message: 'denied' })
  assert.equal(calls[0].url.searchParams.get('user_id'), 'eq.member')
  assert.deepEqual(await fixture().backend.memberships('member'), [])
})

test('joined trips are scoped by owner and trip with an inclusive page range', async () => {
  const { backend, calls } = fixture()
  await backend.joined('owner', 'trip', 500, 500)
  const q = calls[0].url.searchParams
  assert.deepEqual(['user_id', 'trip_id', 'order', 'offset', 'limit'].map(k => q.get(k)),
    ['eq.owner', 'eq.trip', 'id.asc', '500', '500'])
})

test('incremental pull keeps the server cursor and ascending order', async () => {
  const { backend, calls } = fixture([{ id: 'item' }])
  const cursor = '2026-01-01T00:00:00.123456Z'
  assert.deepEqual(await backend.changes(cursor, 500), [{ id: 'item' }])
  const q = calls[0].url.searchParams
  assert.equal(q.get('server_updated_at'), 'gt.' + cursor)
  assert.equal(q.get('order'), 'server_updated_at.asc')
  assert.equal(q.get('limit'), '500')
  await assert.rejects(fixture({ message: 'denied' }, 403).backend.changes(cursor, 500))
})

test('an editor updates an existing record without creating a new one', async () => {
  const { backend, calls } = fixture()
  const patch = { data: {}, deleted: true, updated_at: 5 }
  await backend.updateExisting('owner', 'record', patch)
  assert.equal(calls[0].method, 'PATCH')
  assert.equal(calls[0].url.searchParams.get('user_id'), 'eq.owner')
  assert.equal(calls[0].url.searchParams.get('id'), 'eq.record')
  assert.deepEqual(JSON.parse(calls[0].body), patch)
})

test('failed writes reject so the caller can keep the outbox entry', async () => {
  const { backend } = fixture({ message: 'denied' }, 403)
  const patch = { data: {}, deleted: true, updated_at: 5 }
  await assert.rejects(backend.updateExisting('owner', 'id', patch))
  await assert.rejects(backend.upsert({ user_id: 'owner', id: 'id', kind: 'item', ...patch }))
  await assert.rejects(backend.upload('owner/id', new Blob(['test'])))
})

test('unavailable attachment remains eligible for retry in the private bucket', async () => {
  const { backend, calls } = fixture({ message: 'missing' }, 404)
  assert.equal(await backend.download('owner', 'file'), null)
  assert.ok(calls[0].url.pathname.endsWith('/private-files/owner/file'))
})
