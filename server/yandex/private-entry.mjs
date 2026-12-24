// The Windows bridge calls only this private function via ?integration=raw.
// Never forward the IAM Authorization header into application authentication.
import { handler as service } from './test-service.mjs'

const path=/^\/v1\/(health|workspace|profile|companions|trips|sync|signup|recover|confirm|login|logout|files|detach|upload|download)$/
const refuse=statusCode=>({statusCode,body:'{}'})
export async function invoke(input,context,env,run,now=Date.now()){
  try{
    if (typeof input==='string')input=JSON.parse(input)
    if (!context?.token?.access_token || !env.TEST_END || !Number.isSafeInteger(Number(env.TEST_END)) ||
        now>=Number(env.TEST_END) || Number(env.TEST_END)-now>86400000) return refuse(403)
    if (input?.format!=='sh-private-v1'||input.httpMethod||input.requestContext||
        input.origin!==env.TEST_ORIGIN||typeof input.path!=='string'||!path.test(input.path)||
        typeof input.body!=='string'||Buffer.byteLength(input.body)>2500000||
        (typeof input.session!=='string'||(input.session!==''&&!/^[\w-]{43}$/.test(input.session))))return refuse(400)
    const headers={origin:env.TEST_ORIGIN}
    if(input.session)headers.authorization='Bearer '+input.session
    const {statusCode,body}=await run({path:input.path,httpMethod:'POST',headers,body:input.body},context)
    return {statusCode,body}
  }catch{return refuse(503)}
}
export const handler=(input,context)=>invoke(input,context,process.env,service)
