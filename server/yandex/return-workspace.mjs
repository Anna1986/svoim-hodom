// Offline, synthetic rehearsal only. Identity and role approvals are separate
// inputs, never inferred from profile metadata or granted by the client.
import {digest} from './sync.mjs'
import {isDeepStrictEqual as equal} from 'node:util'
const check=(value,reason='RETURN_RELATION_MISMATCH')=>{if(!value)throw Error(reason)}
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const stamp=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))
const compare=(a,b)=>a<b?-1:a>b?1:0
export function workspaceProjection(db,baseline,review,cutoff){
  const ids=new Map(),emails=new Set(),legacy=new Set(baseline.users)
  const accounts=[],admins=[],orders=[],comments=[],notifications=[],events=[],invitations=[]
  const messages=[],grants=[],audit=[],history=[],counts={}
  const get=(scope,key)=>db.get(scope+':'+key)
  const trip=id=>get('trips',id)
  const record=(t,id)=>get('records/'+t,id)
  const user=id=>ids.has(id)
  for(const {id,email} of review.identities){
    check(uuid(id)&&!ids.has(id)&&typeof email==='string'&&/^[a-z0-9._+-]+@example\.invalid$/.test(email)&&!emails.has(email),'IDENTITY_COLLISION')
    ids.set(id,email)
    emails.add(email)
    const key=digest(email),a=get('accounts',key),info=get('directory',id)
    check(a?.uid===id&&a.email===email,'UNMAPPED_ACCOUNT')
    if(legacy.has(id))check(get('import-owners',id)===key,'IDENTITY_COLLISION')
    else check(!a.pendingActivation&&a.generation>0&&info&&stamp(info.created_at)&&!get('import-owners',id),'UNCONFIRMED_ACCOUNT')
    if(info)check(info.id===id&&info.email===email)
    accounts.push({id,email,origin:legacy.has(id)?'source':'yandex',
      created_at:info?.created_at??null,last_sign_in_at:info?.last_sign_in_at??null})
  }
  check([...legacy].every(user)&&new Set(review.admins).size===review.admins.length)
  const entries=[...db].sort(([a],[b])=>compare(a,b))
  for(const [key,v] of entries){
    const [scope,id,...rest]=key.split(':'),[type,t,item,...tail]=scope.split('/')
    check(id&&!rest.length&&!tail.length,'INVALID_SCOPE')
    counts[type]=(counts[type]??0)+1
    switch(type){
      case 'accounts':check(user(v.uid)&&digest(ids.get(v.uid))===id,'UNMAPPED_ACCOUNT');break
      case 'directory':check(user(id)&&id===v.id);break
      case 'import-owners':check(legacy.has(id)&&digest(ids.get(id))===v);break
      case 'workspace-role':
        check(scope===type&&id==='admin'&&user(v.uid)&&equal(v,{uid:v.uid}),'ADMIN_MISMATCH')
        admins.push(v.uid)
        break
      case 'visits':
        check(['supabase','yandex'].includes(t)&&uuid(v.visitor)&&id===v.day+'/'+v.visitor&&stamp(v.day))
        history.push({type,scope,id,value:v})
        break
      case 'source-totals':
        check(id==='supabase')
        history.push({type,scope,id,value:v})
        break
      case 'orders':{
        check(uuid(id)&&v.id===id&&user(v.customer_id)&&Number.isSafeInteger(v.version)&&v.version>0)
        check((v.status==='ready')===(v.delivered_at!==null))
        if(v.trip_id!==null){
          const h=trip(v.trip_id)
          check(h&&h.owner===v.planner_id&&v.planner_id!==v.customer_id&&h.orderId===id&&h.draft===!v.delivered_at)
          if(h.draft)check(review.admins.includes(h.owner),'PRIVATE_DRAFT_WITHOUT_PLANNER')
        }else check(v.planner_id===null&&!v.delivered_at)
        orders.push(v)
        break
      }
      case 'comments':
        check(uuid(id)&&id===v.id&&get('orders',t)&&user(v.admin_id))
        comments.push({...v,order_id:t})
        break
      case 'alerts':{
        const order=get('orders',id)
        check(user(t)&&order&&v.id===id&&v.order_id===id&&
          (v.kind==='new_order'||v.kind==='delivered'&&order.customer_id===t&&order.delivered_at))
        // Source alert IDs are scoped by recipient. Preserve that composite key.
        notifications.push({...v,recipient_id:t,created_at:v.kind==='delivered'?order.delivered_at:order.created_at})
        break
      }
      case 'trips':{
        const data=record(id,id)?.data
        check(data&&get('owned/'+v.owner,id)?.id===id)
        if(v.orderId)check(get('orders',v.orderId)?.trip_id===id&&data.planningOrderId===v.orderId&&v.draft===data.planningDraft)
        else check(!('planningOrderId' in data||'planningDraft' in data))
        break
      }
      case 'owned':check(trip(id)?.owner===t&&id===v.id&&v.trash===(record(id,id)?.data.trashedAt!=null));break
      case 'members':check(!trip(t)?.draft);break
      case 'feed':check(equal(record(t,v.id),v)&&id===String(v.revision).padStart(16,'0'));break
      case 'event-members':{
        const h=trip(t),r=record(t,item),gen=get('event-generation/'+t,item)??0
        check(h&&!h.draft&&r?.kind==='item'&&id===v.userId&&user(id)&&h.owner!==id&&
          ['trip','event'].includes(v.scope)&&Number.isSafeInteger(v.gen)&&v.gen>=0&&v.gen<=gen)
        const live=v.gen===gen&&!r.deleted&&r.data.category==='voucher'
        if(v.scope==='event'){
          const guest=get('guest/'+id,h.owner+'/'+item)
          check(guest?.trip===t&&guest.gen===v.gen)
        }
        // A trip invitation never creates an independent, permanent event grant.
        events.push({owner_id:h.owner,item_id:item,trip_id:t,user_id:id,scope:v.scope,generation:v.gen,
          active:live&&v.scope==='event'&&record(t,t).data.trashedAt==null})
        break
      }
      case 'guest':{
        const m=get('event-members/'+v.trip+'/'+v.id,t)
        check(id===v.owner+'/'+v.id&&trip(v.trip)?.owner===v.owner&&m?.scope==='event'&&m.gen===v.gen)
        break
      }
      case 'event-links':
      case 'invitations':{
        const event=type==='event-links',tid=event?v.trip:v.tripId
        check(trip(tid)?.owner===v.owner&&['viewer','editor'].includes(v.role)&&Number.isSafeInteger(v.until))
        if(event)check(record(tid,v.id)?.kind==='item'&&['trip','event'].includes(v.scope)&&(v.scope!=='event'||v.role==='viewer'))
        // Archive metadata only. Never copy a bearer, token digest, epoch or barrier.
        invitations.push({owner_id:v.owner,trip_id:tid,item_id:event?v.id:null,scope:event?v.scope:'trip',
          role:v.role,until:v.until,seq:v.seq??null,generation:v.gen??null,revoked:true})
        break
      }
      case 'withdrawn':
      case 'event-withdrawn':
        check(trip(t)&&user(id))
        history.push({type,trip_id:t,item_id:item??null,user_id:id,blocked:type==='withdrawn'?v.length:v})
        break
      case 'event-generation':
        check(record(t,id)&&Number.isSafeInteger(v)&&v>0)
        history.push({type,trip_id:t,item_id:id,generation:v})
        break
      case 'support-grants':
        check(id===v.user_id&&user(id)&&uuid(v.id)&&stamp(v.created_at)&&Date.parse(v.expires_at)-Date.parse(v.created_at)===86400000)
        grants.push(v)
        break
      case 'support-audit':{
        const keyId=id.slice(-36)
        check(uuid(keyId)&&user(t)&&user(v.actor)&&uuid(v.grantId)&&stamp(v.at)&&
          (v.kind==='view'?v.actor!==t:['open','close'].includes(v.kind)&&v.actor===t))
        audit.push({...v,id:keyId,user_id:t})
        break
      }
      case 'support-chat':
        check(user(t)&&(!v.origin||v.origin==='supabase'&&v.user_id===t&&(v.done_at===null||stamp(v.done_at)))&&Number.isSafeInteger(v.id)&&id===String(Number.MAX_SAFE_INTEGER-v.id)&&
          typeof v.from_admin==='boolean'&&stamp(v.created_at)&&(!v.read_at||stamp(v.read_at)))
        messages.push({...v,user_id:t})
        break
      case 'detached':case 'migration-deletions':
        history.push({type,scope,id,value:v})
        break
      // Validated by reversePlan, or intentionally counted but never exported
      // as credentials, live links, runtime limits or replayable receipts.
      case 'shared':case 'profiles':case 'records':case 'files':
      case 'receipts':case 'sessions':case 'links':case 'support-receipts':
      case 'event-keys':case 'event-barrier':case 'invite-keys':
      case 'mail-budget':case 'test-limits':case 'deployment':break
      default:throw Error('UNSUPPORTED_RETURN_SCOPE')
    }
  }
  check(equal(admins,[...review.admins].sort()),'ADMIN_MISMATCH')
  // Original support IDs were global. Allocate new thread-local messages only
  // above that range, retaining the mapping in the frozen workspace receipt.
  const imported=messages.filter(m=>m.origin==='supabase')
  const keys=new Set(imported.map(m=>m.id))
  check(keys.size===imported.length,'MESSAGE_COLLISION')
  const totals=get('source-totals','supabase')
  check((totals?.messages??0)===imported.length&&
    (totals?.visits??0)===history.filter(e=>e.scope==='visits/supabase').length,'HISTORY_MISMATCH')
  let next=imported.reduce((n,m)=>Math.max(n,m.id),0)
  messages.sort((a,b)=>a.id-b.id||compare(a.user_id,b.user_id))
  for(const m of messages){
    m.target_id=m.origin==='supabase'?m.id:++next
    check(Number.isSafeInteger(m.target_id)&&m.target_id>0)
  }
  const opens=new Map(),closed=new Set()
  for(const e of audit)if(e.kind==='open'){
    check(!opens.has(e.grantId))
    opens.set(e.grantId,e)
  }
  for(const e of audit){
    const open=opens.get(e.grantId)
    check(open?.user_id===e.user_id&&open.at<=e.at)
    if(e.kind==='close'){check(!closed.has(e.grantId));closed.add(e.grantId)}
    if(e.kind==='view')check(Date.parse(e.at)<Date.parse(open.at)+86400000&&
      !audit.some(x=>x.kind==='close'&&x.grantId===e.grantId&&x.at<e.at))
  }
  for(const g of grants)check(!closed.has(g.id)&&opens.get(g.id)?.user_id===g.user_id&&opens.get(g.id).at===g.created_at)
  check(equal(counts,review.counts),'INVENTORY_MISMATCH')
  return {cutoff,counts,accounts:accounts.sort((a,b)=>compare(a.id,b.id)),admins,orders,comments,notifications,
    events,invitations,history,grants,audit,messages}
}
