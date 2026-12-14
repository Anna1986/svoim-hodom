import {Link} from 'react-router-dom'
import type {PlanningOrder,PlanningCustomer} from '../planning'
import {ORDER_STATUSES} from '../planningModel'
import {formatRangeShort,plural} from '../format'
import {CabinetIcon} from './CabinetIcon'
export function PlanningOrderCard({order,customer,prefix}:{order:PlanningOrder;customer?:PlanningCustomer;prefix:string}){
 const d=order.details
 return <Link to={`${prefix}/${order.id}`} className="planning-order-card row">
  <div className="planning-order-heading"><h2>{d.destination}</h2><span className={'planning-status planning-status-'+order.status}>{ORDER_STATUSES[order.status]}</span></div>
  <div className="planning-order-meta"><span><CabinetIcon name="calendar" size={18}/>{formatRangeShort(d.startDate,d.endDate)||'Даты уточняются'} · {d.duration} {plural(d.duration,'день','дня','дней')}</span><span><CabinetIcon name="users" size={18}/>{d.adults} {plural(d.adults,'взрослый','взрослых','взрослых')}{d.children.length?` · детей: ${d.children.length}`:''}</span><span><CabinetIcon name="wallet" size={18}/>{d.budget?`${new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(d.budget))} ${d.currency}`:'Бюджет уточняется'}</span></div>
  {customer&&<p className="planning-customer">{customer.name} · {customer.email}</p>}
  <div className="planning-order-footer"><span>Отправление: {d.origin} · заявка от {new Date(order.created_at).toLocaleDateString('ru-RU')}</span><span>{order.delivered_at?'Посмотреть результат':'Открыть заявку'} →</span></div>
 </Link>
}
