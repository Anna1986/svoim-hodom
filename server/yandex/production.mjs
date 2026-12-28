// Only the gateway service account can invoke the private function.
import { Driver } from '@ydbjs/core'
import { AccessTokenCredentialsProvider } from '@ydbjs/auth/access-token'
import { query } from '@ydbjs/query'
import { ydbStore } from './store.mjs'
import { candidateStore } from './candidate.mjs'
import { objectStorage } from './files.mjs'
import { postbox } from './postbox.mjs'
import { workspace } from './workspace.mjs'
import { createHandler } from './handler.mjs'
import { ApiError } from './sync.mjs'

const origin='https://svoimhodom.online'
export function production(store,{PROD_SNAPSHOT:id,PROD_BUCKET:bucket,PROD_SENDER:sender},iamToken){
  if(!/^sh-prod-[a-f0-9]{14}$/.test(bucket)||!/^[-a-z0-9._+]+@svoimhodom\.online$/.test(sender))
    throw Error('Wrong destination')
  const db=candidateStore(store,id)
  const mail=postbox({origin,sender,iamToken,store:db,clock:Date.now})
  const reserve=(key,max,period)=>db(async tx=>{
    const now=Date.now()
    const current=await tx.get('limits',key)
    const start=current&&now-current.start<period?current.start:now
    const n=start===current?.start?current.n:0
    if(n>=max)return false
    await tx.put('limits',key,{start,n:n+1})
    return true
  })
  return createHandler(db,{
    workspace,objects:objectStorage({bucket,iamToken}),
    async deliver(message){
      if(!await reserve('mail',50,86400000))throw new ApiError(429,'mail_limit')
      await mail(message)
    },
    async limit(event,route){
      if((event.headers?.origin??event.headers?.Origin)!==origin)return false
      return ['signup','login','recover','confirm'].includes(route)?
        reserve('auth',12,60000):reserve('api',300,60000)
    },
  })
}
export async function gateway(event,run){
  const h=Object.fromEntries(Object.entries(event.headers??{}).map(([k,v])=>[k.toLowerCase(),v]))
  if(h.origin!==origin)return {statusCode:403,body:'{}'}
  const headers={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'no-store',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-SH-Session'}
  if(event.httpMethod==='OPTIONS')return {statusCode:h['access-control-request-method']==='POST'?204:403,headers,body:''}
  if(event.httpMethod!=='POST')return {statusCode:405,headers,body:'{}'}
  const result=await run({...event,headers:{origin,authorization:h['x-sh-session']}})
  return {...result,headers:{...result.headers,...headers}}
}
export const handler=(event,context)=>gateway(event,input=>invoke(input,context))
async function invoke(event,context){
  let driver
  try{
    const token=context?.token?.access_token,endpoint=process.env.PROD_YDB
    if(!token||!endpoint?.startsWith('grpcs://ydb.serverless.yandexcloud.net:2135/?database=/ru-central1/')||
      process.env.TEST_MODE||process.env.YDB_CONNECTION_STRING)throw Error('Wrong environment')
    driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(8000))
    return await production(ydbStore(query(driver)),process.env,async()=>token)(event)
  }catch{return {statusCode:503,body:'{"error":"unavailable"}'}}
  finally{await driver?.close()}
}
