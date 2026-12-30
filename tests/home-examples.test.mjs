import {readFileSync} from 'node:fs'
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

test('local day maps cover every event, including airport transfers and the Bosphorus',()=>{
  for(const trip of [shanghai,...routes]){
    const maps=JSON.parse(readFileSync(new URL('../src/demoMaps/'+trip.artwork+'.json',import.meta.url),'utf8'))
    assert.equal(maps.length,trip.days.length)
    for(const [i,{stops,center}] of maps.entries()){
      assert.equal(stops.length,trip.days[i].visits.length)
      const airport=trip===shanghai&&(i===0||i===4)
      const view=airport?maps[0].full:center
      if(trip.artwork==='istanbul'&&i===1)assert.ok(view.water.length>100)
      for(const [name,lat,lon] of stops){
        assert.ok(name&&Number.isFinite(lat)&&Number.isFinite(lon))
        const x=(lon+180)/360
        const y=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2
        for(const layer of airport&&!name.startsWith('Аэропорт')?[view,center]:[view]){
          assert.ok(Math.abs((x-layer.origin[0])/layer.unit-300)<300,name)
          assert.ok(Math.abs((y-layer.origin[1])/layer.unit-220)<220,name)
        }
      }
    }
  }
})
