import {useState} from 'react'
import type {ExampleTrip} from '../homeExamples'
import shanghai from '../demoMaps/shanghai.json' with { type: 'json' }
import petersburg from '../demoMaps/petersburg.json' with { type: 'json' }
import istanbul from '../demoMaps/istanbul.json' with { type: 'json' }
import kazan from '../demoMaps/kazan.json' with { type: 'json' }

// Web Mercator, north up. Origin and unit describe the locally clipped 600 × 440 view.
// Offset only the numbered callouts, never the route or the geographic anchor.
const maps={shanghai,petersburg,istanbul,kazan}
const offsets: Record<string, Record<number,number[]>>={
  'shanghai-0-full':{1:[54,220],2:[88,62],3:[190,154]},
  'shanghai-4-full':{0:[64,244],1:[66,64],2:[172,146]},
  'shanghai-2':{1:[276,110],2:[398,68]},
  'petersburg-0':{0:[356,56],1:[447,151]},
  'istanbul-0':{1:[370,248],2:[248,248]},
  'istanbul-1':{0:[110,133],3:[226,60],1:[410,263],2:[448,376]},
}
export function ExampleMap({trip,day}:{trip:ExampleTrip;day:number}){
  const {artwork,city}=trip
  const {stops,center}=maps[artwork][day]
  const airport=artwork==='shanghai'&&(day===0||day===4)
  const [full,setFull]=useState(airport)
  const [selected,select]=useState(0)
  const view=full?shanghai[0].full!:center
  const pins=offsets[artwork+'-'+day+(full?'-full':'')]
  const points=stops.map(([label,lat,lon],i)=>{
    const x=((Number(lon)+180)/360-view.origin[0])/view.unit
    const y=((1-Math.asinh(Math.tan(Number(lat)*Math.PI/180))/Math.PI)/2-view.origin[1])/view.unit
    const [left,top]=pins?.[i]??[x,y]
    return {label:String(label),x,y,left,top,i}
  })
  const visible=points.filter(p=>p.x>=0&&p.x<=600)
  const scale=[20,50,100,200,500,1000,2000,5000,10000].filter(n=>n<=view.meters*120).pop()!
  const visits=trip.days[day].visits
  const line=visible.map(p=>p.x+','+p.y).join(' ')
  return <>
    <div className="example-map" role="group" aria-label={'Карта · '+city}>
      <svg viewBox="0 0 600 440" aria-hidden="true">
        <path d={view.green} fill="#cfe5d8" fillRule="evenodd"/>
        <path d={view.water} fill="#a9d6f4" fillRule="evenodd"/>
        <g fill="none" strokeLinejoin="round" strokeLinecap="round">
          <path d={view.minor} stroke="white" strokeWidth="3"/>
          <path d={view.major} stroke="#fffdf6" strokeWidth="6"/>
          <polyline points={line} stroke="white" strokeWidth="9"/>
          <polyline points={line} stroke="var(--primary)" strokeWidth="5" strokeDasharray="9 10"/>
          {visible.map(p=><g key={p.i}>
            <line x1={p.x} y1={p.y} x2={p.left} y2={p.top} stroke="#243f79" strokeWidth="2"/>
            <circle cx={p.x} cy={p.y} r="5" fill="#243f79" stroke="white" strokeWidth="2"/>
          </g>)}
        </g>
      </svg>
      <span className="map-north">↑ С</span>
      <span className="map-scale" style={{width:scale/view.meters/6+'%'}}>{scale>=1000?scale/1000+' км':scale+' м'}</span>
      {visible.map(p=><button key={p.i} style={{left:p.left/6+'%',top:p.top/4.4+'%'}}
        aria-label={(p.i+1)+'. '+p.label} aria-pressed={selected===p.i} onClick={()=>select(p.i)}>{p.i+1}</button>)}
    </div>
    <div className="map-caption" aria-live="polite">
      <strong>{selected+1}. {points[selected].label}</strong>
      {airport&&<button onClick={()=>{setFull(!full);if(full)select(day===0?1:0)}}>{full?'Приблизить центр':'Весь путь'}</button>}
    </div>
    <p className="map-credit">Схема, не пешая навигация. Пунктир показывает порядок остановок.<br/>© OpenStreetMap contributors · VersaTiles<br/>ODbL · openstreetmap.org/copyright</p>
    <ol className="map-events">{visits.map(([time,title,detail],i)=><li key={time}>
      <button aria-pressed={selected===i} onClick={()=>{select(i);if(!visible.includes(points[i]))setFull(true)}}>
        <time>{time}</time><span>{i+1}. {title}</span>
      </button>
      {selected===i&&<p>{detail}</p>}
    </li>)}</ol>
  </>
}
