import { reachGoalOnce } from './analytics'
import { supabase } from './supabase'
import { syncNow, syncForHandoff } from './sync'
import { planningProblem, type PlanningDetails, type OrderStatus } from './planningModel'
export interface PlanningOrder {
  id: string; customer_id: string; details: PlanningDetails; status: OrderStatus;
  planner_id: string | null; trip_id: string | null; delivered_at: string | null; created_at: string; updated_at: string;
}
export interface PlanningComment { id: string; body: string; admin_id: string; created_at: string }
export interface PlanningNotification { id: string; order_id: string; kind: 'new_order' | 'delivered'; read_at: string | null }
export interface PlanningCustomer { user_id: string; name: string; email: string }
function failure() { return new Error(navigator.onLine ? 'Не получилось выполнить действие. Проверьте права и попробуйте ещё раз.' : 'Для этого действия нужен интернет. Черновик формы сохранён.') }
export async function listOrders(customerId?: string): Promise<PlanningOrder[]> {
  const rows: PlanningOrder[]=[]
  for(let offset=0;;offset+=500) {
    let query=supabase.from('planning_orders').select('*').order('created_at',{ascending:false}).order('id').range(offset,offset+499)
    if(customerId)query=query.eq('customer_id',customerId)
    const {data,error}=await query
    if(error)throw failure(); rows.push(...(data??[]));if(!data||data.length<500)return rows
  }
}
export async function getOrder(id: string): Promise<PlanningOrder | null> {
  const {data,error}=await supabase.from('planning_orders').select('*').eq('id',id).maybeSingle()
  if(error) throw failure(); return data
}
export async function submitOrder(id: string, details: PlanningDetails): Promise<PlanningOrder> {
  const problem=planningProblem(details); if(problem) throw new Error(problem)
  const {error}=await supabase.from('planning_orders').insert({id,details:{...details,destination:details.destination.trim(),origin:details.origin.trim()}})
  // Retrying a request after a lost response must reuse the same UUID.
  if(error && error.code!=='23505') throw failure()
  const order=await getOrder(id); if(!order) throw failure(); reachGoalOnce('planning_order',id); return order
}
export async function orderComments(id: string): Promise<PlanningComment[]> {
  const {data,error}=await supabase.from('planning_comments').select('id,body,admin_id,created_at').eq('order_id',id).order('created_at')
  if(error) throw failure(); return data ?? []
}
export async function addOrderComment(id: string, body: string) {
  const {error}=await supabase.from('planning_comments').insert({order_id:id,body:body.trim()})
  if(error) throw failure()
}
export async function setOrderStatus(id: string,status: OrderStatus) {
  const {data,error}=await supabase.from('planning_orders').update({status}).eq('id',id).select('id')
  if(error || !data?.length) throw failure()
}
export async function composeOrder(id: string): Promise<string> {
  await syncForHandoff()
  const before=await getOrder(id)
  const {data,error}=await supabase.rpc('compose_planning_order',{p_id:id})
  if(error) throw failure(); if(before&&!before.trip_id&&typeof data==='string')reachGoalOnce('trip_created',data); await syncNow(); return data
}
export async function deliverOrder(id: string): Promise<string> {
  await syncForHandoff()
  const {data,error}=await supabase.rpc('deliver_planning_order',{p_id:id})
  if(error) throw failure(); await syncNow(); return data
}
export async function planningCustomers(): Promise<PlanningCustomer[]> {
  const {data,error}=await supabase.rpc('planning_customers')
  if(error) throw failure(); return data ?? []
}
export async function planningNotifications(): Promise<PlanningNotification[]> {
  const {data,error}=await supabase.from('planning_notifications').select('id,order_id,kind,read_at').is('read_at',null).order('created_at',{ascending:false})
  if(error) throw failure(); return data ?? []
}
export async function readPlanningNotification(id: string) {
  const {error}=await supabase.from('planning_notifications').update({read_at:new Date().toISOString()}).eq('id',id)
  if(error) throw failure()
}
