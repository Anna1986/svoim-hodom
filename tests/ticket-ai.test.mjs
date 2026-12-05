import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../supabase/functions/recognize-ticket/index.ts', import.meta.url), 'utf8')

function setup({ admin = true, key = 'test-secret', output = {} } = {}) {
  let serve
  const calls = []
  vm.runInNewContext(stripTypeScriptTypes(source), {
    AbortSignal, Blob, Response, TextDecoder, Uint8Array, btoa,
    Deno: {
      env: { get: (name) => ({ OPENAI_API_KEY: key, SUPABASE_URL: 'https://test.supabase.co', SUPABASE_ANON_KEY: 'test-anon' })[name] },
      serve: (handler) => { serve = handler },
    },
    fetch: async (url, options) => {
      calls.push({ url, options })
      if (url.endsWith('/rpc/is_admin')) return Response.json(admin)
      return Response.json({
        status: 'completed',
        output: [{ content: [{ type: 'output_text', text: JSON.stringify(output) }] }],
      })
    },
  })
  return { serve, calls }
}

function request(body = '%PDF-1.7\nSynthetic fixture', auth = 'Bearer test-jwt', type = 'application/pdf') {
  return new Request('https://function.example', {
    method: 'POST',
    headers: { 'Content-Type': type, ...(auth ? { authorization: auth } : {}) },
    body,
  })
}

test('AI import calls OpenAI only for admins with a configured key and a bounded PDF', async () => {
  const anonymous = setup()
  assert.equal((await anonymous.serve(request(undefined, ''))).status, 401)
  assert.equal(anonymous.calls.length, 0)
  for (const [options, input, status] of [
    [{ admin: false }, request(), 403],
    [{ key: '' }, request(), 503],
    [{}, request('not a PDF'), 415],
    [{}, request(new Uint8Array(8 * 1024 * 1024 + 1)), 413],
  ]) {
    const { serve, calls } = setup(options)
    assert.equal((await serve(input)).status, status)
    assert.equal(calls.length, 1)
  }
})

test('AI import sends a PDF without its original filename and filters output for the entry form', async () => {
  const { serve, calls } = setup({ output: {
    category: 'flight', title: 'SU 123', startDate: '2027-01-03', startTime: '15:20',
    endDate: '2027-02-31', endTime: '25:30', eventType: 'theatre', passengerName: 'Test passenger',
  } })
  const response = await serve(request())
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    parsed: { category: 'flight', fields: { title: 'SU 123', startDate: '2027-01-03', startTime: '15:20' } },
  })
  const body = JSON.parse(calls[1].options.body)
  assert.equal(body.store, false)
  assert.equal(body.input[0].content[0].filename, 'ticket.pdf')
  assert.match(body.input[0].content[0].file_data, /^data:application\/pdf;base64,JVBERi0/)
})

test('AI import sends JPEGs as vision inputs and rejects files falsely labeled as JPEG', async () => {
  const { serve, calls } = setup({ output: { category: 'hotel', title: 'Test Hotel' } })
  const response = await serve(request(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]), undefined, 'image/jpeg'))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { parsed: { category: 'hotel', fields: { title: 'Test Hotel' } } })
  const body = JSON.parse(calls[1].options.body)
  assert.deepEqual(body.input[0].content[0], {
    type: 'input_image', image_url: 'data:image/jpeg;base64,/9j/4P/Z', detail: 'high',
  })
  assert.equal((await serve(request('No image data', undefined, 'image/jpeg'))).status, 415)
  assert.equal(calls.length, 3)
})
