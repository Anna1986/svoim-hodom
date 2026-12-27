import {seed} from './seed.mjs'
// Private test deployment only. A distinct YDB and service account are mandatory.
// Do not route a public gateway, preview, or migration worker to this entry.
import { createHash } from 'node:crypto'
import { Driver } from '@ydbjs/core'
import { AccessTokenCredentialsProvider } from '@ydbjs/auth/access-token'
import { query } from '@ydbjs/query'
import { ydbStore } from './store.mjs'
import { objectStorage } from './files.mjs'
import { postbox } from './postbox.mjs'
import { workspace } from './workspace.mjs'
import { createHandler } from './handler.mjs'
import { ApiError } from './sync.mjs'
import { address } from './auth.mjs'

export function testService(store, env, iamToken, send=fetch, clock=Date.now) {
  const { TEST_ORIGIN:origin, TEST_BUCKET:bucket, TEST_SENDER:sender }=env
  const recipients=new Set((env.TEST_RECIPIENTS??'').split(',').map(s=>address(s.trim())))
  if(env.TEST_MODE!=='synthetic-only' || !/^sh-test-[a-z0-9-]+$/.test(bucket) ||
    !/^https:\/\/sh-test-[a-z0-9.-]+(?::5443)?$/.test(origin) || /\.svoimhodom\.online(?::5443)?$/.test(origin) ||
    recipients.size!==2 || env.TEST_RECIPIENTS.split(',').length!==2) throw Error('Invalid test settings')
  const mail=postbox({origin,sender,iamToken,store,send,clock})
  return createHandler(store,{
    workspace, clock, objects:objectStorage({bucket,iamToken,send}),
    async deliver(message) {
      if (!recipients.has(message.email)) throw Error('Recipient denied')
      // Reserve before sending. Never refund an ambiguous network outcome.
      const allowed=await store(async tx=>{
        const previous=await tx.get('test-limits','mail')??{sent:0,last:-2000}
        const now=clock()
        if(previous.sent>=12 || now-previous.last<1500)return false
        await tx.put('test-limits','mail',{sent:previous.sent+1,last:now})
        return true
      })
      if(!allowed)throw new ApiError(429,'test_mail_limit')
      await mail(message)
    },
    async limit(event,route) {
      if((event.headers?.origin??event.headers?.Origin)!==origin) return false
      // Shared transactional cap across instances. Private ingress must also
      // rate-limit by trusted client address, before invoking the function.
      const auth=['signup','recover','login','confirm'].includes(route)
      if(auth){
        const json=event.isBase64Encoded?Buffer.from(event.body,'base64').toString('utf8'):event.body
        if(!recipients.has(address(JSON.parse(json).email))) return false
      }
      return store(async tx=>{
        const total=await tx.get('test-limits','total')??0
        if(total>=2500)return false
        await tx.put('test-limits','total',total+1)
        const key=auth?'auth':'api'
        const now=clock()
        const current=await tx.get('test-limits',key)
        const start=current?.start??now
        const fresh=now-start>=60000
        const count=fresh?0:(current?.count??0)
        if (count>=(auth?12:300)) return false
        await tx.put('test-limits',key,{start:fresh?now:start,count:count+1})
        return true
      })
    },
  })
}

export async function handler(event,context) {
  let driver
  try {
    const token=context?.token?.access_token
    const endpoint=process.env.TEST_YDB
    if (!token || !endpoint?.startsWith('grpcs://') || process.env.YDB_CONNECTION_STRING ||
        process.env.TEST_MODE!=='synthetic-only') throw Error('Test configuration required')
    driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(8000))
    const sql=query(driver)
    const store=ydbStore(sql)
    const app=testService(store,process.env,async()=>token)
    if(event.path==='/v1/health'){
      await sql`CREATE TABLE IF NOT EXISTS travel_sync (
        scope_id Utf8 NOT NULL, row_id Utf8 NOT NULL, payload Utf8 NOT NULL,
        PRIMARY KEY (scope_id,row_id)
      )`
      const ok=await store(async tx=>{
        const current=await tx.get('deployment','end')
        if(current!==undefined&&current!==process.env.TEST_END)return false
        await tx.put('deployment','end',process.env.TEST_END)
        return true
      })
      if(!ok)throw Error('Deployment mismatch')
      const objects=objectStorage({bucket:process.env.TEST_BUCKET,iamToken:async()=>token})
      if(process.env.TEST_SEED==='sh43-recovery-v1'){
        await seed(store,objects,address(process.env.TEST_RECIPIENTS.split(',')[0]))
        return {statusCode:200,body:'{"ready":true}'}
      }
      const probe=Buffer.from('sh43-check-'+process.env.TEST_END)
      const key=createHash('sha256').update(probe).digest('hex')
      await objects('PUT',key,probe)
      if(!(await objects('GET',key)).equals(probe))throw Error('Object mismatch')
      return {statusCode:200,body:'{"ready":true}'}
    }
    return await app(event)
  } catch {
    return {statusCode:503,headers:{'Cache-Control':'no-store'},body:'{"error":"unavailable"}'}
  } finally {driver?.close()}
}
