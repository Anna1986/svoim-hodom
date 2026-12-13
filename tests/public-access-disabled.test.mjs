import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
test('redesign cannot issue legacy public links or render private shared data',()=>{
 const share=readFileSync(new URL('../src/components/ShareSheet.tsx',import.meta.url),'utf8')
 const page=readFileSync(new URL('../src/pages/SharedTrip.tsx',import.meta.url),'utf8')
 assert.doesNotMatch(share,/navigator\.share|createShare|listShares|bookingRef|fetchShared/)
 assert.doesNotMatch(page,/fetchShared|fetch\(|Attachments|TripMap|bookingRef|ownerName/)
 const client=readFileSync(new URL('../src/share.ts',import.meta.url),'utf8')
 assert.doesNotMatch(client,/\.insert\(/)
 const day=readFileSync(new URL('../src/pages/MyDay.tsx',import.meta.url),'utf8')
 assert.match(day,/DayProgramSheet/);assert.match(day,/MembersSheet/);assert.doesNotMatch(day,/ShareSheet/)
})
