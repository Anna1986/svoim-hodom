// The approval comes from the operator, never from the archive or a request body.
import {address} from './auth.mjs'
const check=(ok,code='INVALID_HISTORY')=>{if(!ok)throw Error(code)}
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const fields=(row,keys)=>Object.keys(row).sort().join(',')===keys
export function historyRows({history:h,users},snapshot,approval){
  const ids=new Set(users.map(u=>u.id))
  check(Array.isArray(h.admins)&&h.admins.length<=1,'ADMIN_MISMATCH')
  const admin=h.admins[0]
  const defer=approval?.defer===true&&approval.uid===undefined&&approval.snapshot===snapshot
  if(admin||approval){
    check(admin&&fields(admin,'user_id')&&ids.has(admin.user_id)&&uuid(admin.user_id)&&
      approval?.snapshot===snapshot&&(defer||approval.uid===admin.user_id),'ADMIN_MISMATCH')
  }
  const rows=[],seen=new Set(),threads=new Map()
  for(const {id,email,created_at=null,last_sign_in_at=null} of users){
    check((created_at===null||stamp(created_at))&&(last_sign_in_at===null||stamp(last_sign_in_at)))
    rows.push(['directory',id,{id,email:address(email),created_at,last_sign_in_at}])
  }
  for(const m of h.support_messages){
    check(fields(m,'created_at,done_at,from_admin,id,read_at,text,user_id')&&ids.has(m.user_id)&&
      Number.isSafeInteger(m.id)&&m.id>0&&m.id<1e15&&!seen.has(m.id)&&typeof m.from_admin==='boolean'&&
      typeof m.text==='string'&&m.text.length>0&&[...m.text].length<=4000&&stamp(m.created_at)&&
      [m.read_at,m.done_at].every(v=>v===null||stamp(v)))
    seen.add(m.id)
    threads.set(m.user_id,(threads.get(m.user_id)??0)+1)
    check(threads.get(m.user_id)<=100,'THREAD_CAPACITY')
    rows.push(['support-chat/'+m.user_id,String(Number.MAX_SAFE_INTEGER-m.id),{...m,origin:'supabase'}])
  }
  for(const v of h.visits){
    check(fields(v,'day,visitor')&&uuid(v.visitor)&&/^\d{4}-\d\d-\d\d$/.test(v.day)&&stamp(v.day)&&
      new Date(v.day).toISOString().slice(0,10)===v.day)
    const key=v.day+'/'+v.visitor
    check(!seen.has(key))
    seen.add(key)
    rows.push(['visits/supabase',key,v])
  }
  check(h.visits.length<=10000&&h.support_grants.length===0&&h.support_access_log.length===0)
  check(h.shares.every(s=>uuid(s.user_id)&&ids.has(s.user_id)&&!('token' in s)&&
    /^[a-f0-9]{64}$/.test(s.token_sha256)&&(s.revoked_at===null||stamp(s.revoked_at))))
  rows.push(['source-totals','supabase',{visits:h.visits.length,messages:h.support_messages.length,
    shares_active:h.shares.filter(s=>s.revoked_at===null).length}])
  if(admin)rows.push([defer?'pending-role':'workspace-role','admin',{uid:admin.user_id}])
  return rows
}
