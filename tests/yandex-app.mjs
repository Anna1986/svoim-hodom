// Loopback-only synthetic test server. Never include this file in a deployment.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { workspace } from '../server/yandex/workspace.mjs'
import { digest } from '../server/yandex/sync.mjs'
import { createHandler } from '../server/yandex/handler.mjs'
import { transactional } from '../server/yandex/store.mjs'

const origin='http://127.0.0.1:5192'
const rows=new Map(), bytes=new Map(), inbox=new Map()
let serial=Promise.resolve()
const store=transactional(work=>{
  const done=serial.then(()=>work({
    get:(scope,key)=>rows.get(scope+':'+key),
    range:(scope,key,n)=>[...rows.keys()].filter(k=>k.startsWith(scope+':')&&k>scope+':'+key)
      .sort().slice(0,n).map(k=>[k.slice(scope.length+1),rows.get(k)]),
    write:(scope,key,value)=>value===undefined?rows.delete(scope+':'+key):rows.set(scope+':'+key,value),
  }))
  serial=done.catch(()=>{})
  return done
})
const api=createHandler(store,{
  workspace,limit:()=>true,
  objects:async(method,key,data)=>method==='GET'?bytes.get(key):bytes.set(key,data),
  deliver:async({email,token})=>inbox.set(email,token),
})
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.woff2':'font/woff2',
  '.jpg':'image/jpeg','.avif':'image/avif','.png':'image/png','.gz':'application/gzip'}
const mailbox='<!doctype html><meta charset="utf-8"><title>Локальная почта</title><form method="post"><label>Тестовый адрес <input name="email" type="email" required></label><button>Открыть письмо</button></form>'
let drop=false
export const keys=[]
export function loseReply(){drop=true;keys.length=0}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy',req.url==='/mail'?'same-origin':'no-referrer')
  res.setHeader('X-Frame-Options','DENY')
  if(req.headers.host!=='127.0.0.1:5192')return res.writeHead(403).end()
  try{
    if(req.method==='POST' && req.headers.origin===origin){
      let body=''
      for await(const chunk of req.setEncoding('utf8')){
        body+=chunk
        if(body.length>2500000)return res.writeHead(413).end()
      }
      if(req.url==='/mail'){
        const email=new URLSearchParams(body).get('email')?.toLowerCase()
        const token=inbox.get(email)
        if(!token)return res.writeHead(404,{'Content-Type':'text/html'}).end(mailbox)
        inbox.delete(email)
        return res.writeHead(303,{Location:'/account/confirm#token='+token}).end()
      }
      if(!req.url.startsWith('/v1/'))return res.writeHead(404).end()
      if(['signup','recover','login','confirm'].includes(req.url.slice(4)) &&
        !/^[\w.+-]+@example\.invalid$/i.test(JSON.parse(body).email))return res.writeHead(403).end()
      const result=await api({path:req.url,httpMethod:'POST',headers:req.headers,body})
      if (req.url==='/v1/sync' && result.statusCode===200) {
        const operation=JSON.parse(body).operations[0]
        if (operation && (drop || keys.length===1)) {
          keys.push(operation.key)
          if (drop) {drop=false;res.writeHead(200,{'Content-Length':'512'});res.write('{');return setTimeout(()=>res.destroy(),50)}
        }
      }
      return res.writeHead(result.statusCode,result.headers).end(result.body)
    }
    if(req.method!=='GET')return res.writeHead(403).end()
    if(req.url==='/mail')return res.writeHead(200,{'Content-Type':'text/html'}).end(mailbox)
    const path=['/','/account/confirm'].includes(req.url)?'/index.html':req.url
    if(!/^\/[\w./-]+$/.test(path)||path.includes('..')||path.startsWith('/v1/'))return res.writeHead(404).end()
    const data=await readFile('dist-yandex'+path)
    res.writeHead(200,{'Content-Type':types[extname(path)]??'application/octet-stream'}).end(data)
  }catch{res.writeHead(404).end()}
})
server.listen(5192,'127.0.0.1',()=>console.log(origin+' (synthetic only, local inbox at /mail)'))
export {server}
// Test harness only. Never reachable via HTTP, signup fields or browser code.
export async function enablePlanner(email){
  if(!email.endsWith('@example.invalid'))throw Error('Test accounts only')
  await store(async tx=>{
    const {uid}=await tx.get('accounts',digest(email))
    await tx.put('workspace-role','admin',{uid})
  })
}

// Existing request from before the pause. Local fixture only, no HTTP route.
export async function seedPlanningOrder(email){
  if(!email.endsWith('@example.invalid'))throw Error('Test accounts only')
  const id=crypto.randomUUID(), stamp=new Date().toISOString()
  await store(async tx=>{
    const {uid}=await tx.get('accounts',digest(email))
    const details={destination:'Тестовое направление',origin:'Старт',startDate:'',endDate:'',duration:7,adults:1,children:[],budget:'',currency:'RUB',preferences:[],wishes:''}
    await tx.put('orders',id,{id,customer_id:uid,details,status:'new',planner_id:null,trip_id:null,delivered_at:null,created_at:stamp,updated_at:stamp,version:1})
  })
  return id
}
