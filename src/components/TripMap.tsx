import {useEffect,useMemo,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {eventTypeOf,type Item,type Trip} from '../db'
import {formatShort} from '../format'
import {buildStops,locate,orderForDay,pointUrl,routeUrl,setMapProvider,useMapProvider,type LatLng,type MapStop} from '../geo'
import {CabinetIcon,type CabinetIconName} from './CabinetIcon'
const icons:Record<string,CabinetIconName>={flight:'plane',transport:'train',hotel:'bed',car:'car',voucher:'ticket',route:'route',other:'file-text'}
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!)
const valid=(p:unknown):p is LatLng=>Array.isArray(p)&&p.length===2&&p.every(n=>typeof n==='number'&&Number.isFinite(n))&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180
const signature=(s:MapStop)=>s.query+'|'+s.context
const role=(s:MapStop)=>eventTypeOf(s.item)?.label||s.role
function when(s:MapStop){return s.category==='hotel'?`${formatShort(s.item.startDate)}${s.item.endDate?' — '+formatShort(s.item.endDate):''}`:s.dates[0]?`${formatShort(s.dates[0])}${s.time?' · '+s.time:''}`:'Без даты'}
export default function TripMap({trip,items,day:controlledDay,canEdit=false}:{trip:Trip;items:Item[];day?:string;canEdit?:boolean}){
 const [localDay,setLocalDay]=useState('all')
 const day=controlledDay??localDay
 const provider=useMapProvider(),stops=useMemo(()=>buildStops(trip,items),[trip,items])
 const [found,setFound]=useState<Record<string,{query:string;point:LatLng|null}>>({}),[failed,setFailed]=useState(false),[tileError,setTileError]=useState(false),[selected,setSelected]=useState(''),[online,setOnline]=useState(navigator.onLine)
 const box=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),layer=useRef<L.LayerGroup|null>(null),markers=useRef<Record<string,L.Marker>>({}),fitted=useRef('')
 const point=(s:MapStop):LatLng|null|undefined=>valid(s.known)?s.known:found[s.key]?.query===signature(s)?found[s.key].point:undefined
 useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}},[])
 useEffect(()=>{
  let alive=true;setFailed(false)
  if(online)void(async()=>{for(const s of stops){if(!alive)return;if(valid(s.known))continue
   try{const ll=await locate(s.query,s.context);if(alive)setFound(old=>({...old,[s.key]:{query:signature(s),point:valid(ll)?ll:null}}))}catch{if(alive)setFailed(true);return}
  }})()
  return()=>{alive=false}
 },[stops,online])
 const visible=useMemo(()=>day==='all'?[...stops].sort((a,b)=>((a.dates[0]??'9')+(a.category==='hotel'?a.item.startTime||'99':a.time||'99')).localeCompare((b.dates[0]??'9')+(b.category==='hotel'?b.item.startTime||'99':b.time||'99'))):orderForDay(stops,day),[stops,day])
 const placed=visible.filter(s=>point(s)),pending=visible.filter(s=>point(s)===undefined).length
 useEffect(()=>{
  if(!box.current)return
  const m=L.map(box.current,{zoomControl:true,attributionControl:true,fadeAnimation:false,zoomAnimation:!window.matchMedia('(prefers-reduced-motion: reduce)').matches}).setView([41.9,12.49],4)
  if(!(typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__)){
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'}).addTo(m)
  tiles.on('tileerror',()=>setTileError(true));tiles.on('tileload',()=>setTileError(false));m.attributionControl.setPrefix(false)
  }else m.attributionControl.setPrefix(false)
  map.current=m;layer.current=L.layerGroup().addTo(m)
  return()=>{m.remove();map.current=null;fitted.current=''}
 },[stops.length===0])
 useEffect(()=>{
  const m=map.current,g=layer.current;if(!m||!g)return
  g.clearLayers();markers.current={};const pts:LatLng[]=[]
  visible.forEach((s,index)=>{
   const ll=point(s);if(!ll)return;pts.push(ll)
   const icon=L.divIcon({className:'map-pin-wrap',html:`<span class="map-pin ${selected===s.key?'is-selected':''}">${index+1}</span>`,iconSize:[32,36],iconAnchor:[16,34],popupAnchor:[0,-30]})
   const popup=`<div class="map-pop"><div class="map-pop-sub">${esc([role(s),when(s)].filter(Boolean).join(' · '))}</div><div class="map-pop-title">${esc(s.item.title)}</div><div class="map-pop-sub">${esc(s.query)}</div><div class="map-pop-links"><a href="#/items/${encodeURIComponent(s.item.id)}">Подробнее</a><a href="${pointUrl(provider,ll)}" target="_blank" rel="noopener">Открыть в картах</a></div></div>`
   markers.current[s.key]=L.marker(ll,{icon,title:`${index+1}. ${s.item.title}`,keyboard:true}).bindPopup(popup).on('click',()=>setSelected(s.key)).addTo(g)
  })
  if(selected)markers.current[selected]?.openPopup()
  if(pts.length>1)L.polyline(pts,{color:'#214BC4',weight:2,opacity:.6,dashArray:day==='all'?'6 8':undefined}).addTo(g)
  const sig=trip.id+day+JSON.stringify(pts)
  if(pts.length&&fitted.current!==sig){fitted.current=sig;if(pts.length===1)m.setView(pts[0],14);else m.fitBounds(L.latLngBounds(pts),{padding:[36,36],maxZoom:15})}
 },[visible,found,provider,day,selected,trip.id])
 useEffect(()=>{setSelected('')},[day,trip.id])
 function focus(s:MapStop){setSelected(s.key);const marker=markers.current[s.key];if(!marker||!map.current)return;map.current.setView(marker.getLatLng(),Math.max(map.current.getZoom(),15));marker.openPopup();box.current?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'})}
 if(!stops.length)return <section className="plan-empty"><CabinetIcon name="map" size={36}/><h2>Пока нет мест на карте</h2><p className="muted">Добавьте адрес к жилью или событию, а в билетах укажите откуда и куда.</p>{canEdit&&<Link className="btn btn-primary" to={`/trips/${trip.id}/add`}>Добавить событие</Link>}</section>
 const route=placed.map(s=>point(s)!).filter((ll,i,arr)=>i===0||ll.join()!==arr[i-1].join())
 return <div className="trip-map">
  {controlledDay===undefined&&<div className="plan-day-strip" aria-label="Дни маршрута"><button className={day==='all'?'active':''} onClick={()=>setLocalDay('all')}>Весь маршрут</button>{[...new Set(stops.flatMap(s=>s.dates))].sort().map(date=><button key={date} className={day===date?'active':''} onClick={()=>setLocalDay(date)}>{formatShort(date)}</button>)}</div>}
  <div className="plan-map-layout"><div className="plan-map-column"><section className="plan-map-surface" aria-label="Карта мест путешествия"><div ref={box} className="map-box"/>
   <div className="plan-map-caption"><span>{day==='all'?'Весь маршрут':'Места выбранного дня'} · {visible.length}</span><small>Линии соединяют точки плана</small></div>
  </section>
  <div className="plan-map-tools"><div className="map-open"><span className="muted small">Открывать маршрут в</span><div className="view-toggle">{(['yandex','google'] as const).map(p=><button key={p} className={provider===p?'active':''} aria-pressed={provider===p} onClick={()=>setMapProvider(p)}>{p==='yandex'?'Яндекс':'Google'}</button>)}</div></div>{day!=='all'&&route.length>1&&<a className="btn btn-soft" href={routeUrl(provider,route)} target="_blank" rel="noopener"><CabinetIcon name="route" size={20}/>Маршрут дня</a>}</div>
  </div><section className="plan-map-stops" aria-label="Места в порядке посещения"><div className="plan-list-heading"><h2>Места и события</h2><span className="muted small">{visible.length}</span></div>
   {!visible.length?<div className="plan-empty"><CabinetIcon name="sun" size={28}/><h3>День без маршрута</h3><p className="muted">На этот день мест пока нет.</p></div>:<ol className="map-list">{visible.map((s,i)=>{
    const ll=point(s)
    return <li key={s.key} className={selected===s.key?'is-selected':''}><button className="map-item" disabled={!ll} onClick={()=>focus(s)} aria-pressed={selected===s.key} aria-label={`Показать на карте: ${s.item.title}`}><span className="map-num">{i+1}</span><CabinetIcon name={icons[s.category]||'file-text'} size={20}/><span className="row-body"><span className="row-sub">{[role(s),when(s)].filter(Boolean).join(' · ')}</span><strong className="row-title">{s.item.title}</strong><span className="row-sub">{s.query}</span></span></button><div className="plan-map-item-actions"><Link to={`/items/${s.item.id}`}>Подробнее</Link>{ll?<a href={pointUrl(provider,ll)} target="_blank" rel="noopener">В картах ↗</a>:<Link to={`/items/${s.item.id}${canEdit?'/edit':''}`}>{ll===null?'Уточнить адрес':'Нет координат'}</Link>}</div></li>
   })}</ol>}
  </section></div>
  {typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__ ?
    <p className="plan-map-notice" role="status">На схеме только сохранённые координаты. Внешняя карта получит их, если вы откроете ссылку.</p> : (!online||failed||tileError)&&<p className="plan-map-notice" role="status">{!online?'Нет интернета. План и сохранённые координаты доступны; подложка карты может не загрузиться.':failed?'Не получилось найти часть адресов. Список событий доступен.':'Не удалось загрузить часть карты. Список мест и ссылки доступны.'}</p>}
  {!!pending&&online&&!failed&&<p className="muted small" role="status">Ищем места на карте… осталось {pending}</p>}

 </div>
}
