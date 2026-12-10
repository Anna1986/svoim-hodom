import test from 'node:test'
import assert from 'node:assert/strict'
import { DESTINATIONS, REGIONS, matchesDestination, customDestination } from '../src/destinations.ts'
import { emptyPlanningDetails, inclusiveDuration, planningProblem } from '../src/planningModel.ts'
test('expanded destinations retain old choices and cover all requested regions with unique codes',()=>{
 assert.ok(DESTINATIONS.length>=120)
 assert.equal(new Set(DESTINATIONS.map(d=>d.code)).size,DESTINATIONS.length)
 for(const region of REGIONS.filter(r=>r!=='Свои направления')) assert.ok(DESTINATIONS.filter(d=>d.region===region).length>=5,region)
 for(const code of ['IST','HKT','LED','RGK'])assert.ok(DESTINATIONS.some(d=>d.code===code))
})
test('destination search matches city, country and region without case or ё differences',()=>{
 const paris=DESTINATIONS.find(d=>d.code==='PAR')
 assert.ok(matchesDestination(paris,' ПАРИЖ '))
 assert.ok(matchesDestination(paris,'франция'))
 assert.ok(matchesDestination(paris,'европа'))
 assert.equal(matchesDestination(paris,'Токио'),false)
 assert.ok(matchesDestination(customDestination('Орёл','Россия','fixture'),'орел'))
})
test('custom countries and cities keep arbitrary names without pretending to have an airport code',()=>{
 const a=customDestination('  Суздаль ',' Россия ','id')
 assert.equal(a.city,'Суздаль');assert.equal(a.country,'Россия');assert.equal(a.custom,true);assert.equal(a.code,'custom:id')
 assert.equal(customDestination('','Исландия','id').city,'Исландия')
 assert.throws(()=>customDestination(' ',' ','id'))
 assert.throws(()=>customDestination('a'.repeat(101),'','id'))
})
test('planning dates use inclusive calendar days across leap days and DST',()=>{
 assert.equal(inclusiveDuration('2028-02-28','2028-03-01'),3)
 assert.equal(inclusiveDuration('2026-03-28','2026-03-30'),3)
 assert.equal(inclusiveDuration('2026-02-30','2026-03-01'),null)
 assert.equal(inclusiveDuration('2026-03-03','2026-03-01'),null)
})
test('planning form validates dates, travellers, children and monetary input',()=>{
 const d={...emptyPlanningDetails(),destination:'Париж',origin:'Самара'}
 assert.equal(planningProblem(d),'')
 for(const change of [{origin:''},{destination:' '},{duration:0},{adults:0},{adults:1.5},{children:[18]},{children:[-1]},{children:Array(21).fill(5)},{budget:'1e9'},{budget:'1.234'},{currency:'BAD'},{preferences:['admin']},{wishes:'x'.repeat(4001)},{endDate:'2026-12-11'},{startDate:'2026-02-30'}])assert.ok(planningProblem({...d,...change}),JSON.stringify(change))
 assert.equal(planningProblem({...d,startDate:'2026-12-10',endDate:'2026-12-12',duration:3,children:[0,17],budget:'0.29'}),'')
})
