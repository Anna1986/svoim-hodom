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

export function bridge({tls,origin,expires,assets,invoke,approve}){
  const host=new URL(origin).host
  const sessions=new Set()
  let busy=false,count=0,minute=0,total=0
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
        if(busy||sessions.size>=4)return send(429)
        busy=true
        try{
          const code=String(randomInt(100000,1000000))
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'"})
          res.write('<!doctype html><meta charset="utf-8"><h1>Введите в окне PowerShell число '+code+'</h1>'+' '.repeat(2048))
          if(!await approve(code)||res.destroyed)return res.end('<p>Вход отменён</p>')
          // An ephemeral, single-use redemption secret stays in this response.
          const ticket=randomBytes(32).toString('hex')
          pending.set(ticket,Date.now()+20000)
          res.end(`<script>fetch('/_accept',{method:'POST',headers:{'X-Pair':'${ticket}'}}).then(r=>{if(r.ok)location.replace('/')})</script>`)
        }finally{busy=false}
        return
      }
      if(path==='/_accept'&&req.method==='POST'){
        const ticket=req.headers['x-pair']
        const deadline=pending.get(ticket)
        pending.delete(ticket)
        if(!deadline||deadline<Date.now())return send(403)
        const cookie=randomBytes(32).toString('hex')
        sessions.add(cookie)
        res.setHeader('Set-Cookie','__Host-sh='+cookie+'; Path=/; Secure; HttpOnly; SameSite=Lax')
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
  const pending=new Map()
  server.requestTimeout=30000
  server.headersTimeout=10000
  return server
}
