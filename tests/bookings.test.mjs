import test from 'node:test'
import assert from 'node:assert/strict'
import {bookingNights,bookingDuration} from '../src/bookingMetrics.ts'
test('stay nights use calendar dates across DST and leap days',()=>{
 for(const [startDate,endDate,n]of [['2026-03-28','2026-03-30',2],['2028-02-28','2028-03-01',2],['2026-12-30','2027-01-02',3]])assert.equal(bookingNights({category:'hotel',startDate,endDate}),n)
 for(const [startDate,endDate]of [['','2026-01-02'],['2026-02-30','2026-03-02'],['2026-01-02','2026-01-02'],['2026-01-03','2026-01-02']])assert.equal(bookingNights({category:'hotel',startDate,endDate}),null)
 assert.equal(bookingNights({category:'car',startDate:'2026-01-01',endDate:'2026-01-02'}),null)
})
test('duration formats only a positive known interval and never guesses a timezone',()=>{
 assert.equal(bookingDuration(0,5400000),'1 ч 30 мин');assert.equal(bookingDuration(0,600000),'10 мин')
 for(const pair of [[null,1],[0,null],[1,1],[2,1],[NaN,1]])assert.equal(bookingDuration(...pair),'')
})
