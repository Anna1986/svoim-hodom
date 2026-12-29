import test from 'node:test'
import assert from 'node:assert/strict'
import { shanghai, routes } from '../src/homeExamples.ts'

test('public itineraries have complete, chronological days and no private record fields', () => {
  const trips = [shanghai, ...routes]
  assert.deepEqual(trips.map(t => [t.city, t.days.length]), [
    ['Шанхай', 5], ['Санкт-Петербург', 3], ['Стамбул', 3], ['Казань', 2],
  ])
  for (const trip of trips) {
    assert.deepEqual(Object.keys(trip).sort(), ['alt','artwork','city','days','description'])
    for (const {title, visits} of trip.days) {
      assert.ok(title && visits.length >= 3)
      let previous = ''
      for (const [time, place, detail] of visits) {
        assert.match(time, /^([01]\d|2[0-3]):[0-5]\d$/)
        assert.ok(previous < time && place && detail)
        previous = time
      }
    }
  }
})
