import {readFileSync} from 'node:fs'
import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {ydbStore} from './store.mjs'
import {objectStorage} from './files.mjs'
import {mailBudget} from './mail-budget.mjs'
import {preview} from './preview.mjs'

const page=readFileSync(new URL('./preview.html',import.meta.url),'utf8')
const reply=(statusCode,data,html=false)=>({statusCode,headers:{
  'Content-Type':html?'text/html; charset=utf-8':'application/json',
  'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
},body:html?data:JSON.stringify(data)})
export async function handler(event,context){
  const direct=!event?.httpMethod&&!event?.requestContext&&!event?.body
  if(direct&&!['preview-ready','preview-code'].includes(event?.check))return reply(400,{check:'PRIVATE_CHECK_REQUIRED'})
  let code
  if(!direct){
    if(event?.path!=='/'||!event.requestContext)return reply(404,{})
    if(event.httpMethod==='GET')return reply(200,page,true)
    if(event.httpMethod!=='POST'||typeof event.body!=='string'||event.body.length>128)return reply(400,{})
    code=event.isBase64Encoded?Buffer.from(event.body,'base64').toString():event.body
    if(!/^[a-f0-9]{32}$/.test(code))return reply(403,{})
  }
  const token=context?.token?.access_token
  const {YDB_CONNECTION_STRING:endpoint,STORAGE_BUCKET:bucket,MAIL_TEST_TO:email,YDB_SNAPSHOT_ID:id}=process.env
  if(!token||!endpoint?.startsWith('grpcs://')||bucket!=='svoim-hodom-files'||!email||!/^[a-f0-9]{64}$/.test(id))
    return reply(503,{check:'CHECK_PREVIEW_SETTINGS'})
  let driver
  try{
    driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(10000))
    const db=ydbStore(query(driver))
    const p=preview(db,id,email,objectStorage({bucket,iamToken:async()=>token}),async(to,pin)=>{
      await mailBudget(db)()
      const response=await fetch('https://postbox.cloud.yandex.net/v2/email/outbound-emails',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json','X-YaCloud-SubjectToken':token},
        body:JSON.stringify({FromEmailAddress:'noreply@svoimhodom.online',Destination:{ToAddresses:[to]},
          Content:{Simple:{Subject:{Data:'Своим ходом — просмотр путешествий'},Body:{Text:{
            Data:'Код для одного просмотра действует 15 минут. Никому его не передавайте.\n\n'+pin
          }}}}})
      })
      if(!response.ok)throw Error('MAIL')
    })
    if(direct){
      if(event.check==='preview-code')return await p.issue()?reply(200,{check:'CODE_SENT'}):reply(429,{check:'WAIT_ONE_MINUTE'})
      await p.identity()
      return reply(200,{check:'PREVIEW_READY'})
    }
    const trips=await p.open(code)
    return trips?reply(200,{trips}):reply(403,{})
  }catch(e){return reply(503,{check:direct&&e.message==='OWNER'?'CHECK_MAIL_TEST_TO':'PREVIEW_FAILED'})}
  finally{driver?.close()}
}
