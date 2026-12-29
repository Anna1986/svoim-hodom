// Relational mapping is fixed here. No identifiers or SQL supplied by the archive.
export function layout({restored:r,files,recovery,manifest},expected){
  const w=r.workspace,byUser=new Map(r.profiles.map(p=>[p.user_id,p.name]))
  const tables=[]
  function table(name,fields,rows,generated=false){
    const columns=fields.split(' ')
    tables.push({name,columns,generated,values:rows.map(row=>columns.map(k=>row[k]))})
  }
  table('auth.users','id email created_at raw_user_meta_data',w.accounts.map(a=>({...a,raw_user_meta_data:{name:byUser.get(a.id)}})))
  table('profiles','user_id name',r.profiles,true) // auth.users trigger
  // Load admins last so the order trigger cannot manufacture notifications.
  table('planning_orders','id customer_id details status planner_id trip_id delivered_at created_at updated_at',w.orders)
  table('planning_comments','id order_id admin_id body created_at',w.comments)
  table('planning_notifications','recipient_id order_id kind read_at created_at',w.notifications)
  table('records','user_id id kind data trip_id deleted updated_at',r.records)
  table('trip_members','owner_id trip_id user_id role joined_at',r.trip_members.map(m=>({...m,joined_at:new Date(m.joined_at??w.cutoff).toISOString()})))
  table('event_members','owner_id item_id user_id',w.events.filter(m=>m.active))
  table('storage.objects','bucket_id name bytes sha256',r.objects.map(o=>({
    bucket_id:'files',name:o.path,bytes:Buffer.from(files.get(o.path),'base64'),sha256:o.sha256
  })))
  table('admins','user_id',w.admins.map(user_id=>({user_id})))
  // Source message IDs are only unique per thread. Retain originals in recovery.workspace.
  table('support_messages','id user_id text created_at from_admin read_at done_at',
    w.messages.map(m=>({...m,id:m.target_id,done_at:m.done_at??null})))
  table('visits','day visitor',w.history.filter(h=>h.scope==='visits/supabase').map(h=>h.value))
  table('support_access_log','user_id admin_id at',w.audit.filter(e=>e.kind==='view').map(e=>({...e,admin_id:e.actor})))
  // The older support RPC returns broader data. Consent cannot cross that boundary.
  table('support_grants','user_id',[])
  table('shares','user_id',[])
  table('trip_invites','owner_id',[])
  table('event_invites','owner_id',[])
  table('recovery.workspace','id payload',[{id:true,payload:w}])
  table('recovery.journals','uid device payload digest',recovery.map(({payload,sha256})=>({...payload,payload,digest:sha256})))
  table('recovery.jobs','key uid device seq payload',recovery.flatMap(({payload:p})=>p.jobs.map(j=>({...j,uid:p.uid,device:p.device,payload:j}))))
  table('recovery.receipt','id digest manifest',[{id:true,digest:expected,manifest}])
  return tables
}
