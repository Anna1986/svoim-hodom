import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'

test('public containment never returns price, checklist, names, notes or files in either legacy mode', async () => {
  let handler
  const forbidden = () => { throw new Error('Public backend access forbidden') }
  const source = readFileSync(new URL('../supabase/functions/share/index.ts', import.meta.url), 'utf8')
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { handler = fn }, env: { get: forbidden } }, Response,
    createClient: forbidden, fetch: forbidden,
  })
  for (const include_details of [true, false]) {
    const response = await handler(new Request('https://synthetic.invalid/share', {
      method: 'POST', body: JSON.stringify({ token: 'synthetic-only-01234567890123456789', include_details,
        trip: { notes: 'PRIVATE_NOTES', packingList: ['PRIVATE_PACKING'] },
        ownerName: 'PRIVATE_NAME', ticketPrice: {amountMinor:123450,currency:'RUB'},
        bookingRef:'PRIVATE_PNR', files:[{url:'https://synthetic.invalid/PRIVATE_FILE'}] }),
    }))
    assert.equal(response.status,410)
    const text=await response.text()
    assert.doesNotMatch(text,/PRIVATE_|ticketPrice|packingList|ownerName|bookingRef|files|123450/)
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(),['error','message'])
  }
})
