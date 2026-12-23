// Private test deployment only. A distinct YDB and service account are mandatory.
// Do not route a public gateway, preview, or migration worker to this entry.
import { Driver } from '@ydbjs/core'
import { AccessTokenCredentialsProvider } from '@ydbjs/auth/access-token'
import { query } from '@ydbjs/query'
import { ydbStore } from './store.mjs'
import { objectStorage } from './files.mjs'
import { postbox } from './postbox.mjs'
import { createHandler } from './handler.mjs'
import { address } from './auth.mjs'

export function testService(store, env, iamToken, send=fetch, clock=Date.now) {
  const { TEST_ORIGIN:origin, TEST_BUCKET:bucket, TEST_SENDER:sender }=env
  const recipients=new Set((env.TEST_RECIPIENTS??'').split(',').map(s=>address(s.trim())))
  if(env.TEST_MODE!=='synthetic-only' || !/^sh-test-[a-z0-9-]+$/.test(bucket) ||
    !/^https:\/\/sh-test-[a-z0-9.-]+$/.test(origin) || /\.svoimhodom\.online$/.test(origin) ||
    recipients.size<2 || recipients.size>5) throw Error('Invalid test settings')
  const mail=postbox({origin,sender,iamToken,store,send,clock})
  return createHandler(store,{
    clock, objects:objectStorage({bucket,iamToken,send}),
    async deliver(message) {
      if (!recipients.has(message.email)) throw Error('Recipient denied')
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
    return await testService(ydbStore(query(driver)),process.env,async()=>token)(event)
  } catch {
    return {statusCode:503,headers:{'Cache-Control':'no-store'},body:'{"error":"unavailable"}'}
  } finally {driver?.close()}
}
