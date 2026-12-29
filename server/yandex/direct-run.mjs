import {execFileSync} from 'node:child_process'
import {readFileSync,existsSync,mkdirSync,writeFileSync,renameSync,openSync,closeSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {ydbStore} from './store.mjs'
import {objectStorage} from './files.mjs'
import {destination,provision,projection,copy} from './direct.mjs'
import {apiClient,ensure,Stop} from './windows/cloud.mjs'

let step='START'
const log=s=>{step=s;console.log('SH43',s)}
async function main(){
  const [, ,name,budget,cli]=process.argv
  ensure(Number(process.versions.node.split('.')[0])>=24,'NODE_24_REQUIRED')
  if(name==='DryRun'){log('OFFLINE; no network, credentials or changes');return}
  ensure(process.platform==='win32'&&budget==='50'&&cli&&!process.stdin.isTTY,'APPROVAL_REQUIRED')
  const yc=(...args)=>execFileSync(cli,args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000,windowsHide:true}).trim()
  log('YC_CONFIG')
  const cloud=yc('config','get','cloud-id')
  ensure(name===destination(cloud),'WRONG_CLOUD')
  const dir=join(process.env.LOCALAPPDATA,'SvoimHodom-Production',name)
  mkdirSync(dir,{recursive:true})
  const file=join(dir,'resources.json'),lock=file+'.lock'
  closeSync(openSync(lock,'wx'))
  let driver
  try{
    const state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{cloud,name}
    ensure(state.cloud===cloud&&state.name===name,'LOCAL_BINDING')
    function save(){
      writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600})
      renameSync(file+'.tmp',file)
    }
    log('SUPABASE_READ_ONLY')
    let key=''
    for await(const part of process.stdin){key+=part;ensure(key.length<=1024,'KEY_LENGTH')}
    const plan=await projection(key.trim())
    key=''
    log('SOURCE_VERIFIED')
    const token=yc('iam','create-token')
    ensure(token.length>20&&!/\s/.test(token),'YC_AUTH')
    const {endpoint,bucket}=await provision({cloud,name,request:apiClient(()=>token),state,save,log})
    log('YDB_CONNECT')
    driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(25000))
    const sql=query(driver)
    await sql`CREATE TABLE IF NOT EXISTS travel_sync (scope_id Utf8 NOT NULL,row_id Utf8 NOT NULL,
      payload Utf8 NOT NULL, PRIMARY KEY (scope_id,row_id))`
    const store=ydbStore(sql)
    const storage=objectStorage({bucket,iamToken:async()=>token,send:async(url,init)=>{
      if(init.method==='PUT')init.headers['If-None-Match']='*'
      const response=await fetch(url,init)
      if(init.method==='GET'&&response.status===404)throw new Stop('ABSENT_OBJECT')
      return response
    }})
    const result=await copy(plan,{store,
      read:k=>storage('GET',k).catch(e=>{if(e instanceof Stop&&e.message==='ABSENT_OBJECT')return null;throw e}),
      create:(k,v)=>storage('PUT',k,v),
      async count(snapshot){
        const prefix='candidate/'+snapshot+'/'
        const [rows]=await sql`SELECT COUNT(*) AS n FROM travel_sync WHERE scope_id >= ${prefix} AND scope_id < ${prefix.slice(0,-1)+"0"}`
        return Number(rows[0].n)
      }
    },log)
    console.log('COPY_OK (private, no switch)',JSON.stringify({...result,folder:state.folders.id,database:state.databases.id,bucket}))
  }finally{
    try{await driver?.close()}finally{unlinkSync(lock)}
  }
}
main().catch(e=>{
  const message=e instanceof Stop&&/^[A-Z0-9_]+$/.test(e.message)?e.message:
    /^(SOURCE_[A-Z_]+|CHECK_SUPABASE_SECRET_KEY|UNSUPPORTED_ACTIVE_DATA|ADMIN_MISMATCH|INVALID_HISTORY)$/.test(e.message)?e.message:'STOPPED'
  console.error('STOP',step,message)
  process.exitCode=1
})
