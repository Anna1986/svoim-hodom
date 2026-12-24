import type {PlanningOrder,PlanningComment,PlanningCustomer,PlanningNotification} from '../planning'
import {planningProblem,type PlanningDetails,type OrderStatus} from '../planningModel'
import {syncNow,syncForHandoff} from './sync'
import {request} from './request'

const versions=new Map<string,number>()
function remember(order:PlanningOrder&{version:number}){
  versions.set(order.id,order.version)
  return order
}
export const listOrders=(customerId?:string)=>request<PlanningOrder[]>('order-list',{customerId})
export async function getOrder(id:string){
  return remember(await request<PlanningOrder&{version:number}>('order-get',{id}))
}
export async function submitOrder(id:string,details:PlanningDetails){
  const problem=planningProblem(details)
  if(problem)throw Error(problem)
  return remember(await request<PlanningOrder&{version:number}>('order-submit',{id,details}))
}
export const orderComments=(id:string)=>request<PlanningComment[]>('order-comments',{id})
export const addOrderComment=(id:string,body:string)=>request('order-comment',{id,body,key:crypto.randomUUID()})
export const setOrderStatus=(id:string,status:OrderStatus)=>request('order-status',{id,status,version:versions.get(id)})
async function transition(action:string,id:string){
  await syncForHandoff()
  const trip=await request<string>(action,{id,version:versions.get(id)})
  await syncNow()
  return trip
}
export const composeOrder=(id:string)=>transition('order-compose',id)
export const deliverOrder=(id:string)=>transition('order-deliver',id)
export const planningCustomers=()=>request<PlanningCustomer[]>('order-customers')
export const planningNotifications=()=>request<PlanningNotification[]>('order-alerts')
export const readPlanningNotification=(id:string)=>request('order-read',{id})
