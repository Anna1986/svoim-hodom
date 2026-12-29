// public.trip_members, migration 20261114. Ownership never comes from a grant.
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const check=ok=>{if(!ok)throw Error('UNSUPPORTED_ACTIVE_DATA')}
export function memberships(records,users,links){
  check(Array.isArray(links))
  const trips=new Map(),seen=new Set()
  for(const r of records)if(r.kind==='trip'){
    check(!trips.has(r.id))
    trips.set(r.id,r)
  }
  const rows=[]
  for(const link of links){
    check(link&&Object.keys(link).sort().join(',')==='joined_at,owner_id,role,trip_id,user_id')
    const {owner_id,trip_id,user_id,role,joined_at}=link
    const t=trips.get(trip_id),key=trip_id+'/'+user_id
    check([owner_id,trip_id,user_id].every(uuid)&&users.has(user_id)&&users.has(owner_id)&&owner_id!==user_id&&
      t?.user_id===owner_id&&t.trip_id===trip_id&&t.data?.id===trip_id&&!t.deleted&&!t.data.planningDraft&&
      ['viewer','editor'].includes(role)&&typeof joined_at==='string'&&Number.isFinite(Date.parse(joined_at))&&!seen.has(key))
    seen.add(key)
    rows.push(['members/'+trip_id+':'+user_id,{userId:user_id,role}],['shared/'+user_id+':'+trip_id,{id:trip_id}])
  }
  return rows
}
export function reconcile(baseline,db,roles){
  memberships(baseline.records,new Set(baseline.users),baseline.trip_members)
  for(const prior of baseline.trip_members){
    const {trip_id:t,user_id:u,owner_id:o}=prior
    const current=roles.find(r=>r.trip_id===t&&r.user_id===u)
    check(db.get('trips:'+t)?.owner===o)
    if(!current){
      const revoked=db.get('withdrawn/'+t+':'+u)
      check(Array.isArray(revoked)&&revoked.every(k=>/^[a-f0-9]{64}$/.test(k)))
    }else{
      check(current.owner_id===o&&(current.role===prior.role||current.role==='viewer'))
      current.joined_at=prior.joined_at
    }
  }
}
