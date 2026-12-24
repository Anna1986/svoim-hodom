import {randomBytes} from 'node:crypto'
import {address} from './auth.mjs'
import {digest} from './sync.mjs'
import {candidateStore} from './candidate.mjs'
import {exercise} from './cabinet-check.mjs'

// Single owner, no HTTP mail trigger and no client-controlled user ID.
export function preview(db,id,email,storage,deliver,clock=Date.now){
  const store=candidateStore(db,id)
  const account=digest(address(email)),slot=digest(id+'/'+account)
  async function identity(){
    return store(async tx=>{
      const user=await tx.get('accounts',account)
      if(!user?.pendingActivation||user.email!==address(email)||
         await tx.get('import-owners',user.uid)!==account)throw Error('OWNER')
      return {id:user.uid,email:user.email}
    })
  }
  async function issue(){
    await identity()
    const code=randomBytes(16).toString('hex'),issued=clock()
    const ok=await db(async tx=>{
      const prev=await tx.get('preview-codes',slot)
      if(prev&&prev.issued+60000>issued)return false
      await tx.put('preview-codes',slot,{hash:digest(code),issued})
      return true
    })
    if(ok)await deliver(email,code)
    return ok
  }
  async function open(code){
    if(typeof code!=='string'||!/^[a-f0-9]{32}$/.test(code))return null
    const accepted=await db(async tx=>{
      const row=await tx.get('preview-codes',slot)
      if(!row||row.hash!==digest(code)||row.issued+900000<=clock())return false
      await tx.put('preview-codes',slot,{issued:row.issued})
      return true
    })
    if(!accepted)return null
    const user=await identity()
    const c=await exercise(store,(method,key)=>{
      if(method!=='GET')throw Error('READ_ONLY')
      return storage(method,key)
    },user)
    if(c.uid!==user.id||Object.keys(c.shared).length)throw Error('ACCESS')
    const rows=[...c.records.values()],files=[...c.attachments.values()]
    const text=x=>typeof x==='string'?x.slice(0,200):''
    return rows.filter(x=>x.row.kind==='trip').map(({row,tripId})=>({
      title:text(row.data.title),start:text(row.data.startDate),end:text(row.data.endDate),
      trash:row.data.trashedAt!=null,
      items:rows.filter(x=>x.row.kind==='item'&&x.tripId===tripId).map(({row:r})=>({
        title:text(r.data.title),date:text(r.data.startDate),files:files.filter(f=>f.ownerId===r.id).length
      }))
    }))
  }
  return {identity,issue,open}
}
