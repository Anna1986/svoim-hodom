import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {ydbStore} from './store.mjs'
import {objectStorage} from './files.mjs'
import {verifyCabinets} from './cabinet-check.mjs'

const reply=(statusCode,check,counts)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({check,counts})})
export async function handler(event,context){
  if(event?.check!=='check-cabinets'||event.httpMethod||event.requestContext||
     typeof event.snapshot!=='string'||!/^[a-f0-9]{64}$/.test(event.snapshot))return reply(400,'PRIVATE_SNAPSHOT_REQUIRED')
  const token=context?.token?.access_token
  if(!token)return reply(400,'SERVICE_ACCOUNT_REQUIRED')
  const {YDB_CONNECTION_STRING:endpoint,STORAGE_BUCKET:bucket}=process.env
  if(!endpoint?.startsWith('grpcs://'))return reply(400,'CHECK_YDB_CONNECTION_STRING')
  if(bucket!=='svoim-hodom-files')return reply(400,'CHECK_BUCKET_NAME')
  let driver
  try{
    driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(10000))
    const objects=objectStorage({bucket,iamToken:async()=>token})
    const counts=await verifyCabinets(ydbStore(query(driver)),event.snapshot,objects)
    return reply(200,'CABINETS_VERIFIED',counts)
  }catch(e){return reply(503,e.message==='MISMATCH'?'CABINET_MISMATCH':'CABINET_CHECK_FAILED')}
  finally{driver?.close()}
}
