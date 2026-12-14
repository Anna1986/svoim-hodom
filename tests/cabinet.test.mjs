import test from 'node:test'
import assert from 'node:assert/strict'
import {nextTripEvent} from '../src/day.ts'
import photos from '../src/destinationPhotos.json' with {type:'json'}
import {readFileSync} from 'node:fs'
const trip={id:'fixture',startDate:'2026-12-01',endDate:'2026-12-07',timeZone:'Europe/Moscow'}
const event=(id,date,start,end='')=>({key:id,date,time:start,timeEnd:end,label:'',item:{id,tripId:'fixture',category:'voucher',title:id,startDate:date,startTime:start,endDate:'',endTime:end}})
const group=events=>[...new Set(events.map(e=>e.date))].sort().map(date=>[date,events.filter(e=>e.date===date)])
const now=Date.parse('2026-12-02T09:30:00Z')
test('trip overview chooses a current event before a later upcoming event',()=>{
 const events=[event('past','2026-12-02','08:00','09:00'),event('current','2026-12-02','12:00','13:00'),event('next','2026-12-02','15:00','16:00')]
 assert.equal(nextTripEvent(trip,group(events),events.map(e=>e.item),now).event.key,'current')
})
test('trip overview skips completed events and advances to the next trip day',()=>{
 const events=[event('past','2026-12-02','08:00','09:00'),event('tomorrow','2026-12-03','10:00','11:00')]
 const selected=nextTripEvent(trip,group(events),events.map(e=>e.item),now)
 assert.equal(selected.event.key,'tomorrow');assert.equal(selected.kind,'schedule')
 assert.equal(nextTripEvent(trip,group(events.slice(0,1)),events.slice(0,1).map(e=>e.item),now),null)
})
test('unknown timezone is shown as schedule, not an invented current status',()=>{
 const events=[event('unknown','2026-12-02','12:00','13:00')]
 assert.equal(nextTripEvent({...trip,timeZone:''},group(events),events.map(e=>e.item),now).kind,'schedule')
})
test('destination assets are local, licensed and not fetched with user trip parameters',()=>{
 assert.equal(photos.length,6)
 for(const photo of photos){assert.ok(photo.path.startsWith('images/destinations/'));assert.ok(photo.source.startsWith('https://commons.wikimedia.org/'));assert.ok(photo.author);assert.ok(photo.license.startsWith('CC BY')||photo.license==='Public domain');assert.ok(readFileSync(new URL('../public/'+photo.path,import.meta.url)).length>1000)}
})
