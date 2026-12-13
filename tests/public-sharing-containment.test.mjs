import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../supabase/functions/share/index.ts', import.meta.url), 'utf8')
let handler
const forbidden = () => { throw new Error('Forbidden backend access') }
vm.runInNewContext(source.replace('(req: Request)', '(req)'), {
  Deno: { serve: fn => { handler = fn }, env: { get: forbidden } },
  Response, fetch: forbidden, console: { log: forbidden, error: forbidden, warn: forbidden },
})
const expected = {
  error: 'not_found',
  message: 'Срок действия ссылки завершён. Попросите владельца путешествия создать новую ссылку',
}
function headers(response) {
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
}
for (const [label, body] of [
  ['legacy full', {token:'synthetic-legacy-full-0123456789',include_details:true}],
  ['legacy plan', {token:'synthetic-legacy-plan-0123456789',include_details:false}],
  ['future token', {token:'v2.synthetic.not-issued'}],
  ['unknown version', {token:'v999.synthetic.not-issued'}],
  ['client override', {token:'synthetic-token-0123456789',trip_id:'PRIVATE_TRIP',user_id:'PRIVATE_USER',files:true}],
  ['missing token', {}], ['malformed JSON', 'not json'],
]) test(`deny ${label} without reading any body or backend`, async () => {
  const request = new Request('https://synthetic.invalid/share', {method:'POST',body:JSON.stringify(body)})
  request.json = forbidden
  request.text = forbidden
  const response = await handler(request)
  assert.equal(response.status,410)
  headers(response)
  assert.deepEqual(await response.json(),expected)
})
test('deny every non-preflight HTTP method without logging token', async () => {
  for(const method of ['GET','HEAD','PUT','PATCH','DELETE']) {
    const response=await handler(new Request('https://synthetic.invalid/share?token=PRIVATE_SENTINEL',{method}))
    assert.equal(response.status,410)
    headers(response)
    assert.ok(!(await response.text()).includes('PRIVATE_SENTINEL'))
  }
})
test('CORS preflight returns no data and protective headers', async () => {
  const response=await handler(new Request('https://synthetic.invalid/share',{method:'OPTIONS'}))
  assert.equal(response.status,204)
  headers(response)
  assert.equal(await response.text(),'')
})
test('containment source has no privileged clients or data access', () => {
  assert.doesNotMatch(source,/import\s|createClient|createSigned|\.from\(|getUser|console\.|req\.(json|text|url)|Deno\.env/)
})
