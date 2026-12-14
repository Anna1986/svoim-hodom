import test from 'node:test'
import assert from 'node:assert/strict'
import {dayProgramText,russianDayDate} from '../src/dayProgram.ts'
const event=(overrides={})=>({key:'PRIVATE_ITEM_ID',date:'2026-12-02',time:'10:30',timeEnd:'11:30',label:'PRIVATE_LABEL',item:{id:'PRIVATE_ITEM_ID',tripId:'PRIVATE_TRIP_ID',category:'voucher',eventType:'tour',title:'PRIVATE_NAME private@example.test +79999999999',place:'PRIVATE_ADDRESS',bookingRef:'PRIVATE_BOOKING',link:'https://example.test/#/s/PRIVATE_TOKEN',notes:'PRIVATE_DOCUMENT'},...overrides})
test('Russian numeric date is exact and independent of browser locale',()=>{
 assert.equal(russianDayDate('2026-01-02'),'02.01.2026')
 assert.equal(russianDayDate('2024-02-29'),'29.02.2024')
 for(const invalid of ['2026-02-29','2026-13-01','secret@example.test','2026-01-02?token=x',''])assert.equal(russianDayDate(invalid),'Дата не указана')
})
test('day text contains only date, validated times and static event types',()=>{
 const text=dayProgramText('2026-12-02',[event()])
 assert.equal(text,'Программа дня · 02.12.2026\n10:30–11:30 — Экскурсия')
 for(const forbidden of ['PRIVATE','@','http','79999999999'])assert.equal(text.includes(forbidden),false)
})
test('export handles no-time, empty days and hotel milestones without free-form labels',()=>{
 const hotel=event({time:'14:00',timeEnd:'',label:'Заселение',item:{category:'hotel'}})
 assert.equal(dayProgramText('2026-12-02',[hotel,event({time:'',timeEnd:''})]),'Программа дня · 02.12.2026\n14:00 — Заселение\nБез времени — Экскурсия')
 assert.equal(dayProgramText('2026-12-02',[]),'Программа дня · 02.12.2026\nСобытия не запланированы.')
})
test('malformed clocks, labels and unknown categories cannot inject exported content',()=>{
 const hostile=event({time:'10:30 PRIVATE_TOKEN',timeEnd:'24:60',label:'PRIVATE_LABEL',item:{category:'__proto__',eventType:'constructor'}})
 assert.equal(dayProgramText('2026-12-02',[event({time:'10:30\n',timeEnd:''})]),'Программа дня · 02.12.2026\nБез времени — Экскурсия')
 assert.equal(dayProgramText('PRIVATE_DATE',[hostile]),'Программа дня · Дата не указана\nБез времени — Запись')
})
