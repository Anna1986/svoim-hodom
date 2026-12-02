import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDate, tripDays, initialDay, dayPosition, zonedInstant, eventState, eventSpan, eventsForDay, highlightEvent, countdown, overlappingEvents, directionsUrl, eventPlace } from '../src/day.ts'

const trip = { id: 'trip', startDate: '2026-12-01', endDate: '2026-12-07', timeZone: 'Europe/Moscow' }
const item = (id, fields = {}) => ({ id, tripId: 'trip', category: 'voucher', title: id, place: 'Адрес', placeTo: '', startDate: '2026-12-02', startTime: '12:00', endDate: '', endTime: '13:00', ...fields })
const event = (i, fields = {}) => ({ key: i.id, date: i.startDate, time: i.startTime, timeEnd: i.endTime, label: '', item: i, ...fields })
const now = Date.parse('2026-12-02T09:30:00Z') // 12:30 Moscow

test('current trip day follows the selected trip timezone', () => {
  assert.equal(calendarDate(Date.parse('2026-12-01T22:00:00Z'), 'Europe/Moscow'), '2026-12-02')
  const days = tripDays(trip, [], '2026-12-02')
  assert.equal(days.length, 7)
  assert.equal(initialDay(days, '2026-12-02'), '2026-12-02')
  assert.equal(dayPosition(trip, '2026-12-03'), 'День 3 из 7')
})
test('future/past trips open first/last day', () => {
  const days = tripDays(trip, [], '2026-12-02')
  assert.equal(initialDay(days, '2026-11-20'), '2026-12-01')
  assert.equal(initialDay(days, '2026-12-20'), '2026-12-07')
})
test('undated and partially dated trips have usable day choices', () => {
  assert.deepEqual(tripDays({ startDate: '', endDate: '' }, ['2026-12-05', '2026-12-02'], '2026-12-03'), ['2026-12-02', '2026-12-05'])
  assert.deepEqual(tripDays({ startDate: '', endDate: '' }, [], '2026-12-03'), ['2026-12-03'])
  assert.equal(dayPosition({ startDate: '', endDate: '' }, '2026-12-03'), null)
  assert.deepEqual(tripDays({ startDate: '2026-12-01', endDate: '' }, ['2026-12-03'], '2026-12-02'), ['2026-12-01', '2026-12-02', '2026-12-03'])
})
test('calendar day numbering is unaffected by DST transitions', () => {
  assert.equal(dayPosition({ startDate: '2026-03-28', endDate: '2026-03-30' }, '2026-03-30'), 'День 3 из 3')
})
test('timezone conversion preserves wall times and supports different arrival zones', () => {
  assert.equal(zonedInstant('2026-12-02', '12:00', 'Europe/Moscow'), Date.parse('2026-12-02T09:00:00Z'))
  const flight = event(item('flight', { category: 'flight', timeZone: 'Europe/Moscow', endTimeZone: 'Asia/Dubai', startTime: '10:00', endTime: '16:00' }))
  assert.deepEqual(eventSpan(flight, trip), { start: Date.parse('2026-12-02T07:00:00Z'), end: Date.parse('2026-12-02T12:00:00Z') })
  assert.equal(eventSpan(event(item('unknown-flight', { category: 'flight' })), trip).start, null)
})
test('unknown timezones, invalid times, DST gaps/folds do not invent countdowns', () => {
  assert.equal(zonedInstant('2026-12-02', '12:00'), null)
  assert.equal(zonedInstant('2026-12-02', '25:30', 'UTC'), null)
  assert.equal(zonedInstant('2026-02-31', '12:00', 'UTC'), null)
  assert.equal(zonedInstant('2026-03-29', '02:30', 'Europe/Berlin'), null)
  assert.equal(zonedInstant('2026-10-25', '02:30', 'Europe/Berlin'), null)
  assert.equal(eventState(event(item('unknown')), { ...trip, timeZone: '' }, '2026-12-02', '2026-12-02', now), 'unknown')
})
test('known start/end gives current status, not a completion claim', () => {
  const e = event(item('museum'))
  assert.equal(eventState(e, trip, '2026-12-02', '2026-12-02', now), 'current')
  assert.equal(eventState(e, trip, '2026-12-02', '2026-12-02', now + 3600000), 'past')
  assert.equal(eventState(e, trip, '2026-12-01', '2026-12-02', now), 'past')
  assert.equal(eventState(e, trip, '2026-12-03', '2026-12-02', now), 'upcoming')
})
test('current event takes precedence, otherwise pick closest actual future instant', () => {
  const current = event(item('current'))
  const later = event(item('later', { startTime: '15:00', endTime: '16:00' }))
  assert.equal(highlightEvent([later, current], trip, '2026-12-02', '2026-12-02', now).event.item.id, 'current')
  const soon = event(item('soon', { startTime: '13:00', endTime: '14:00' }))
  assert.equal(highlightEvent([later, soon], trip, '2026-12-02', '2026-12-02', now).event.item.id, 'soon')
  assert.equal(highlightEvent([current], trip, '2026-12-01', '2026-12-02', now), null)
})
test('countdown is minute-accurate and never reports negative remaining time', () => {
  assert.equal(countdown(now + 60000, now), 'Через 1 мин')
  assert.equal(countdown(now + 3660000, now), 'Через 1 ч 1 мин')
  assert.equal(countdown(now, now), 'Сейчас')
  assert.equal(countdown(now - 1000, now), 'Сейчас')
})
test('time ordering, missing-time events, date switching', () => {
  const early = event(item('early', { startTime: '09:00' }))
  const late = event(item('late', { startTime: '18:00' }))
  const untimed = event(item('untimed', { startTime: '', endTime: '' }))
  const plan = [['2026-12-02', [late, untimed, early]], ['2026-12-03', [event(item('tomorrow'))]]]
  assert.deepEqual(eventsForDay(plan, [], '2026-12-02').map(e => e.item.id), ['early', 'late', 'untimed'])
  assert.deepEqual(eventsForDay(plan, [], '2026-12-03').map(e => e.item.id), ['tomorrow'])
})
test('only continuous activities carry over; stays/rentals do not repeat every day', () => {
  const fields = { startDate: '2026-12-01', endDate: '2026-12-03' }
  const rows = [item('flight', { ...fields, category: 'flight' }), item('hotel', { ...fields, category: 'hotel' }), item('car', { ...fields, category: 'car' })]
  assert.deepEqual(eventsForDay([], rows, '2026-12-02').map(e => e.item.id), ['flight'])
})
test('overlaps exclude stays, rentals, unknown times and touching boundaries', () => {
  const rows = [event(item('a')), event(item('b', { startTime: '12:30', endTime: '14:00' })), event(item('hotel', { category: 'hotel' })), event(item('car', { category: 'car' })), event(item('no-time', { startTime: '' }))]
  assert.deepEqual(overlappingEvents(rows, trip).map(pair => pair.map(e => e.item.id)), [['a', 'b']])
  assert.equal(overlappingEvents([event(item('a')), event(item('b', { startTime: '13:00', endTime: '14:00' }))], trip).length, 0)
  assert.equal(overlappingEvents([event(item('a')), event(item('b', { startTime: '12:30', endTime: '14:00' }))], { ...trip, timeZone: '' }).length, 1)
})
test('no overlap between unrelated wall clocks or duplicate phases of one booking', () => {
  const a = event(item('a', { timeZone: 'Asia/Tokyo' }))
  const b = event(item('b', { timeZone: 'Europe/Paris' }))
  assert.equal(overlappingEvents([a, b], trip).length, 0)
  assert.equal(overlappingEvents([a, { ...a, key: 'a:e' }], trip).length, 0)
})
test('arrival/return directions use destination coordinates, otherwise address', () => {
  const e = event(item('flight', { category: 'flight', place: 'Москва', placeTo: 'Дубай', placeToLL: [25, 55] }), { key: 'flight:e' })
  assert.deepEqual(eventPlace(e), { text: 'Дубай', ll: [25, 55] })
  assert.equal(new URL(directionsUrl('google', eventPlace(e))).searchParams.get('destination'), '25,55')
  assert.equal(new URL(directionsUrl('yandex', { text: 'Театр, Самара' })).searchParams.get('rtext'), '~Театр, Самара')
  assert.equal(directionsUrl('google', { text: '' }), null)
})
