import test from 'node:test'
import assert from 'node:assert/strict'
import { policy, safeAttribution, safePageUrl, safeReferrer, screenFor, itemGoal } from '../src/analyticsPolicy.ts'
test('all personal routes map to fixed screen names without retaining identifiers',()=>{
 for(const [path,screen]of [['/trips/private-id','trip'],['/trips/private-id/edit','trip_edit'],['/trips/private-id/today','day'],['/items/ticket-number/edit','item_edit'],['/join/secret-token','invitation'],['/event-join/secret-token','event_invitation'],['/s/shared-secret','shared'],['/events/owner-secret/item-secret','guest_event'],['/planning/customer-request','planning_order'],['/admin/u/user-secret','admin']]){
  assert.equal(screenFor(path),screen)
  const url=safePageUrl(screenFor(path));assert.equal(url,policy.origin+'/?screen='+screen)
  assert.ok(!url.includes('secret')&&!url.includes('private-id')&&!url.includes('ticket-number'))
 }
 assert.equal(screenFor('/'),null);assert.equal(screenFor('/unknown/private'),null)
})
test('only approved campaign taxonomy crosses the analytics boundary',()=>{
 assert.deepEqual(safeAttribution('?utm_source=telegram&utm_medium=social&utm_campaign=Anna&utm_term=1234567890&email=a%40b.test&access_token=secret'),{utm_source:'telegram',utm_medium:'social'})
 for(const value of ['anna@example.test','%2B79991234567','secret-token','anna','telegram%40evil.test'])assert.deepEqual(safeAttribution('?utm_source='+value),{})
 const url=safePageUrl('home',{utm_source:'google',utm_medium:'cpc',utm_campaign:'private',token:'secret'})
 assert.equal(url,policy.origin+'/?screen=home&utm_source=google&utm_medium=cpc')
})
test('referrers never forward paths, query strings, hashes or unapproved hosts',()=>{
 assert.equal(safeReferrer('https://yandex.ru/search/?text=passport#secret'),'https://yandex.ru/')
 assert.equal(safeReferrer('https://www.google.com/search?q=private'),'https://www.google.com/')
 for(const url of ['https://anna.customer.test/order/private?email=x','https://google.com.evil.test/private','javascript:private','not a url'])assert.equal(safeReferrer(url),'')
})
test('record creation classification does not treat personal expenses as revenue',()=>{
 assert.equal(itemGoal('flight'),'ticket_added');assert.equal(itemGoal('transport'),'ticket_added')
 assert.equal(itemGoal('hotel'),'booking_added');assert.equal(itemGoal('car'),'booking_added')
 for(const c of ['other','voucher','insurance','route','revenue'])assert.equal(itemGoal(c),null)
 assert.deepEqual(policy.goals,['registration_success','trip_created','ticket_added','booking_added','companion_invited','planning_order'])
 assert.deepEqual(policy.utm.utm_term,[])
})

test('approved UTM campaigns and content are preserved but term and arbitrary values are discarded',()=>{
 assert.deepEqual(safeAttribution('?utm_source=whatsapp&utm_medium=messenger&utm_campaign=travel_planning&utm_content=chat&utm_term=PRIVATE_PHONE&token=secret'),{utm_source:'whatsapp',utm_medium:'messenger',utm_campaign:'travel_planning',utm_content:'chat'})
 for(const source of ['newsletter','facebook','youtube','direct','Anna'])assert.equal(safeAttribution('?utm_source='+source).utm_source,undefined)
 assert.equal(safeReferrer('https://wa.me/79991234567?text=private'),'https://wa.me/')
})
