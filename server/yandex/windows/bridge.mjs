import {createServer} from 'node:https'
import {randomBytes,randomInt} from 'node:crypto'
import {extname} from 'node:path'

const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.woff2':'font/woff2',
  '.jpg':'image/jpeg','.avif':'image/avif','.png':'image/png','.gz':'application/gzip'}
const paths=/^\/v1\/(workspace|profile|companions|trips|sync|signup|recover|confirm|login|logout|files|detach|upload|download)$/
const pair=`<!doctype html><html lang="ru"><meta charset="utf-8"><title>Своим ходом</title>
<h1>Закрытый тест</h1><p>Подключите этот браузер к запущенному на компьютере стенду.</p>
<form action="/_pair" method="post"><button>Подключить браузер</button></form></html>`

export function bridge({tls,origin,expires,assets,invoke,approve,timeout=90000}){
  const host=new URL(origin).host
  const sessions=new Set()
  if(!/^https:\/\/sh-test-[a-z0-9-]+\.localhost:5443$/.test(origin)||!Number.isFinite(expires))throw Error('INVALID_LOCAL_ORIGIN')
  const secret=()=>randomBytes(32).toString('hex')
  let active=null,count=0,minute=0,total=0
  function clear(c){
    if(!c||active!==c)return
    active=null
    clearTimeout(c.timer)
    c.abort.abort()
  }
  function arm(c){
    clearTimeout(c.timer)
    c.timer=setTimeout(()=>clear(c),Math.max(0,c.end-Date.now())).unref()
  }
  const server=createServer({...tls,minVersion:'TLSv1.2'},async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','same-origin')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    const send=(code,body='',type='text/plain')=>res.writeHead(code,{'Content-Type':type}).end(body)
    try{
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==host||Date.now()>=expires)return send(403)
      const path=req.url
      if(path==='/mail'||path.startsWith('/mail/'))return send(404)
      if(req.method==='POST'&&req.headers.origin!==origin)return send(403)
      if(path==='/_pair'&&req.method==='POST'){
        if(active||sessions.size>=4)return send(429,'Подключение уже запрошено или достигнут лимит браузеров.','text/plain; charset=utf-8')
        const code=String(randomInt(100000,1000000))
        const challenge=active={proof:secret(),binding:secret(),abort:new AbortController(),
          end:Math.min(expires,Date.now()+timeout),next:0,approved:false}
        arm(challenge)
        const nonce=secret()
        res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'")
        res.setHeader('Set-Cookie','__Host-pair='+challenge.binding+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=120')
        res.once('close',()=>{if(!res.writableFinished)clear(challenge)})
        // Never keep the document open while readline waits for human input.
        res.once('finish',async()=>{
          if(active!==challenge)return
          try{
            const accepted=await approve(code,challenge.abort.signal)
            if(active!==challenge)return
            if(accepted!==true||Date.now()>=challenge.end)return clear(challenge)
            challenge.approved=true
            challenge.end=Math.min(expires,Date.now()+20000)
            arm(challenge)
          }catch{clear(challenge)}
        })
        return send(200,`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Своим ходом</title><h1>Введите в окне PowerShell число ${code}</h1>
<p>Введите его только на этом компьютере. Ввод скрыт. Не отправляйте число в чат.</p>
<button>Отменить</button><script nonce="${nonce}">
const call=path=>fetch(path,{method:'POST',headers:{'X-Pair':'${challenge.proof}'},redirect:'error',cache:'no-store'})
let done=false
function stop(){
  done=true
  document.querySelector('h1').textContent='Вход отменён или время истекло'
  document.querySelector('p').textContent=''
  const b=document.querySelector('button')
  b.textContent='Вернуться'
  b.onclick=()=>location.replace('/')
}
document.querySelector('button').onclick=()=>{if(!done){stop();call('/_cancel').catch(()=>{})}}
async function poll(){
  try{
    const r=await call('/_poll')
    if(done)return
    if(r.status===202||r.status===429)return setTimeout(poll,900)
    if(r.status!==204)return stop()
    done=true
    document.querySelector('button').disabled=true
    if((await call('/_accept')).status===204)return location.replace('/')
  }catch{}
  document.querySelector('button').disabled=false
  stop()
}
poll()
</script></html>`,'text/html; charset=utf-8')
      }
      if(req.method==='POST'&&['/_poll','/_cancel','/_accept'].includes(path)){
        const c=active
        const binding=/(?:^|;\s*)__Host-pair=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie??'')?.[1]
        if(!c||binding!==c.binding||req.headers['x-pair']!==c.proof)return send(403)
        if(Date.now()>=c.end){clear(c);return send(403)}
        if(path==='/_poll'){
          if(Date.now()<c.next)return send(429)
          c.next=Date.now()+500
          return send(c.approved?204:202)
        }
        if(path==='/_accept'&&(!c.approved||sessions.size>=4))return send(403)
        clear(c)
        const cookies=['__Host-pair=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0']
        if(path==='/_accept'){
          const cookie=secret()
          sessions.add(cookie)
          cookies.push('__Host-sh='+cookie+'; Path=/; Secure; HttpOnly; SameSite=Lax')
        }
        res.setHeader('Set-Cookie',cookies)
        return send(204)
      }
      const cookie=/(?:^|;\s*)__Host-sh=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie??'')?.[1]
      if(!sessions.has(cookie)){
        if(req.method==='GET'&&(path==='/'||path==='/_pair'))return send(401,pair,'text/html; charset=utf-8')
        return send(403)
      }
      if(req.method==='GET'){
        const file=path==='/'||path==='/account/confirm'?'index.html':path.slice(1)
        if(!assets.has(file))return send(404)
        res.setHeader('Referrer-Policy','no-referrer')
        return send(200,assets.get(file),types[extname(file)]??'application/octet-stream')
      }
      if(req.method!=='POST'||!paths.test(path)||req.headers['content-type']!=='application/json')return send(404)
      if(minute!==Math.floor(Date.now()/60000)){count=0;minute=Math.floor(Date.now()/60000)}
      if(++count>180||++total>2000)return send(429)
      const session=req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1]??''
      let body=''
      for await(const chunk of req.setEncoding('utf8')){
        body+=chunk
        if(body.length>2500000)return send(413)
      }
      if(Buffer.byteLength(body)>2500000)return send(413)
      const result=await invoke(path,body,session)
      if(![200,400,401,403,404,409,413,429,500,503].includes(result.statusCode)||typeof result.body!=='string')return send(502)
      return send(result.statusCode,result.body,'application/json')
    }catch{if(!res.headersSent)send(503);else res.destroy()}
  })
  server.once('close',()=>clear(active))
  server.requestTimeout=30000
  server.headersTimeout=10000
  return server
}
