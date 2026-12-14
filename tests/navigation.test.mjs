import test from 'node:test'
import assert from 'node:assert/strict'
import { activeNavigation, calendarTarget, NAV_LABELS } from '../src/navigation.ts'
test('four full navigation labels stay in the agreed order',()=>{
 assert.deepEqual([...NAV_LABELS],['Мои поездки','Куда поехать','Календарь','Профиль'])
})
test('calendar entry uses existing trip paths and falls back to choosing a trip',()=>{
 assert.equal(calendarTarget('/trips'),'/trips?view=calendar')
 assert.equal(calendarTarget('/trips/new'),'/trips?view=calendar')
 assert.equal(calendarTarget('/explore'),'/trips?view=calendar')
 assert.equal(calendarTarget('/trips/fixture-trip'),'/trips/fixture-trip?tab=plan&view=calendar')
 assert.equal(calendarTarget('/trips/fixture-trip/today'),'/trips/fixture-trip?tab=plan&view=calendar')
})
test('calendar and profile states do not activate two navigation items',()=>{
 for(const path of ['/trips','/trips/trip','/items/ticket','/trips/trip/today'])assert.equal(activeNavigation(path,''),'trips')
 assert.equal(activeNavigation('/trips','?view=calendar'),'calendar')
 assert.equal(activeNavigation('/trips/trip','?tab=plan&view=calendar'),'calendar')
 assert.equal(activeNavigation('/trips/trip','?tab=plan&view=map'),'trips')
 assert.equal(activeNavigation('/explore',''),'explore')
 for(const path of ['/settings','/settings/trash','/planning/new','/admin/orders','/reset-password'])assert.equal(activeNavigation(path,''),'profile')
})
