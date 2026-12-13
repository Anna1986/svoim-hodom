import {useState} from 'react'
import type {Destination} from '../destinations'
import photos from '../destinationPhotos.json'
import {CabinetIcon} from './CabinetIcon'
/** Reuse licensed local photos; generic scenery is explicitly illustrative. */
export function DestinationPhoto({destination}:{destination:Destination}){
 const [failed,setFailed]=useState(false)
 const keys:Record<string,string>={'Париж':'paris','Москва':'moskva','Санкт-Петербург':'saint-petersburg','Стамбул':'istanbul'}
 const exact=keys[destination.city],key=exact||(destination.moods.includes('nature')?'mountains':'coast')
 const photo=photos.find(p=>p.key===key)!
 return <div className="destination-photo" data-photo={key}>{failed?<div className="destination-photo-fallback"><CabinetIcon name="map" size={32}/></div>:<img src={import.meta.env.BASE_URL+photo.path} alt={exact?destination.city:'Пейзаж для вдохновения'} loading="lazy" onError={()=>setFailed(true)}/>}{!exact&&<small>Фото для вдохновения</small>}</div>
}
