import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export async function verify(api,send=fetch){
  assert.equal(api,'https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net','Gateway mismatch')
  const origin='https://svoimhodom.online'
  for(const method of ['OPTIONS','POST']){
    const pre=method==='OPTIONS'
    const r=await send(api+'/v1/trips',{method,redirect:'error',signal:AbortSignal.timeout(25000),
      headers:pre?{origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,x-sh-session'}:
        {origin,'Content-Type':'application/json'},body:pre?undefined:'{}'})
    assert.equal(r.status,pre?204:401)
    assert.equal(r.headers.get('access-control-allow-origin'),origin)
    if(pre)assert.match(r.headers.get('access-control-allow-headers')??'',/x-sh-session/i)
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv[2]==='html'){
    const html=readFileSync('dist-yandex-live/index.html','utf8')
    for(const x of ['<h1 ','name="robots" content="index, follow"','rel="canonical" href="https://svoimhodom.online/"',
      'name="sh-api" content="'+process.env.SH43_GATEWAY+'"'])assert.ok(html.includes(x),x)
    assert.ok(!html.includes('noindex'))
  }else await verify(process.env.SH43_GATEWAY)
}
