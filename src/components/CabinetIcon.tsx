/** Official Tabler outline icons, MIT (public/licenses/tabler-icons.txt); stroke aligned to 1.8px. */
import pencil from '../assets/cabinet-icons/pencil.svg'
import plane from '../assets/cabinet-icons/plane.svg'
import train from '../assets/cabinet-icons/train.svg'
import bed from '../assets/cabinet-icons/bed.svg'
import car from '../assets/cabinet-icons/car.svg'
import ticket from '../assets/cabinet-icons/ticket.svg'
import file_text from '../assets/cabinet-icons/file-text.svg'
import shield from '../assets/cabinet-icons/shield.svg'
import route from '../assets/cabinet-icons/route.svg'
import users from '../assets/cabinet-icons/users.svg'
import map from '../assets/cabinet-icons/map.svg'
import wallet from '../assets/cabinet-icons/wallet.svg'
import backpack from '../assets/cabinet-icons/backpack.svg'
import calendar from '../assets/cabinet-icons/calendar.svg'
import dots from '../assets/cabinet-icons/dots.svg'
import sun from '../assets/cabinet-icons/sun.svg'
import clock from '../assets/cabinet-icons/clock.svg'
import map_pin from '../assets/cabinet-icons/map-pin.svg'
import share from '../assets/cabinet-icons/share.svg'
import plus from '../assets/cabinet-icons/plus.svg'
import photo from '../assets/cabinet-icons/photo.svg'
import download from '../assets/cabinet-icons/download.svg'
import trash from '../assets/cabinet-icons/trash.svg'
const icons = {'pencil':pencil,'photo':photo,'download':download,'trash':trash,'sun':sun,'clock':clock,'map-pin':map_pin,'share':share,'plus':plus,'plane':plane,'train':train,'bed':bed,'car':car,'ticket':ticket,'file-text':file_text,'shield':shield,'route':route,'users':users,'map':map,'wallet':wallet,'backpack':backpack,'calendar':calendar,'dots':dots}
export type CabinetIconName = keyof typeof icons
export function CabinetIcon({name,size=24}: {name:CabinetIconName;size?:number}) {
  return <span className="cabinet-icon" data-icon={name} aria-hidden="true" style={{width:size,height:size,maskImage:`url("${icons[name]}")`,WebkitMaskImage:`url("${icons[name]}")`}}/>
}
