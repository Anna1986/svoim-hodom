import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:https'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {bridge} from '../server/yandex/windows/bridge.mjs'

test('TLS pairing completes HTML first, rejects replay and isolates four sessions',async t=>{
  const hostname='sh-test-synthetic.localhost',host=hostname+':5443',origin='https://'+host
  const dir=mkdtempSync(join(tmpdir(),'pair-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+hostname,
    '-addext','subjectAltName=DNS:'+hostname,'-keyout','key','-out','cert'],{cwd:dir,stdio:'ignore'})
  const tls={key:readFileSync(join(dir,'key')),cert:readFileSync(join(dir,'cert'))}
  let answer,signal
  const server=bridge({origin,tls,expires:Date.now()+30000,timeout:1500,assets:new Map([['index.html','ok']]),
    approve:(code,s)=>new Promise(resolve=>{signal=s;answer=input=>resolve(input===code)})})
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const call=(path,headers={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port:server.address().port,servername:hostname,ca:tls.cert,
      path,method:path==='/'?'GET':'POST',headers:{host,origin,...headers}},res=>{
      let body=''
      res.setEncoding('utf8').on('data',part=>{body+=part})
      res.on('end',()=>resolve({status:res.statusCode,body,cookies:res.headers['set-cookie']??[]}))
    })
    req.setTimeout(1200,()=>req.destroy(Error('unfinished pairing document')))
    req.on('error',reject).end()
  })
  const begin=async()=>{
    const r=await call('/_pair')
    assert.equal(r.status,200)
    assert(r.cookies.length===1&&r.cookies[0].includes('Secure; HttpOnly; SameSite=Strict'))
    const proof=r.body.match(/'X-Pair':'([a-f0-9]{64})'/)?.[1]
    const digits=r.body.match(/число (\d{6})/)?.[1]
    assert(proof&&digits&&answer)
    return {headers:{cookie:r.cookies[0].split(';')[0],'X-Pair':proof},digits}
  }
  assert.equal((await call('/_pair',{host:'localhost'})).status,403)
  assert.equal((await call('/_pair',{origin:'https://other.invalid'})).status,403)
  const {headers, digits}=await begin()
  assert.equal((await call('/_pair')).status,429)
  assert.equal((await call('/_poll',headers)).status,202)
  assert.equal((await call('/_poll',headers)).status,429)
  assert.equal((await call('/_accept',headers)).status,403)
  assert.equal((await call('/',headers)).status,401)
  answer('wrong')
  assert.equal((await call('/_poll',headers)).status,403)
  const cancel=await begin(),late=answer
  assert.equal((await call('/_cancel',cancel.headers)).status,204)
  assert(signal.aborted)
  const timeout=await begin()
  late(cancel.digits)
  assert.equal((await call('/_accept',timeout.headers)).status,403)
  await wait(1600)
  assert(signal.aborted)
  assert.equal((await call('/_accept',timeout.headers)).status,403)
  const sessions=new Set()
  for(let i=0;i<4;i++){
    const current=await begin()
    answer(current.digits)
    for(const bad of [{cookie:current.headers.cookie},{'X-Pair':current.headers['X-Pair']},
      {...current.headers,origin:'https://other.invalid'},{...current.headers,cookie:headers.cookie}])
      assert.equal((await call('/_accept',bad)).status,403)
    assert.equal((await call('/_poll',current.headers)).status,204)
    const r=await call('/_accept',current.headers)
    assert.equal(r.status,204)
    const auth=r.cookies.find(v=>v.startsWith('__Host-sh='))
    assert(auth?.includes('Path=/; Secure; HttpOnly; SameSite=Lax'))
    sessions.add(auth.split(';')[0])
    assert.equal((await call('/_accept',current.headers)).status,403)
  }
  assert.equal(sessions.size,4)
  for(const cookie of sessions)assert.equal((await call('/',{cookie})).status,200)
  assert.equal((await call('/_pair')).status,429)
})
