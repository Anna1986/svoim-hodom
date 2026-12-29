// Real browser engines on loopback only. Never log the response or pairing values.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const engines=require('playwright')
async function run(name){
  const {bridge}=await import('../server/yandex/windows/bridge.mjs')
  const hostname='sh-test-synthetic.localhost',origin='https://'+hostname+':5443'
  const dir=fs.mkdtempSync(join(tmpdir(),'pair-'))
  let tls
  try{
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+hostname,
      '-addext','subjectAltName=DNS:'+hostname,'-keyout','key','-out','cert'],{cwd:dir,stdio:'ignore'})
    tls={key:fs.readFileSync(join(dir,'key')),cert:fs.readFileSync(join(dir,'cert'))}
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
  let answer,step='launch'
  const server=bridge({tls,origin,expires:Date.now()+90000,timeout:4500,assets:new Map([['index.html','<h1>Ready</h1>']]),
    approve:(code,signal)=>new Promise(resolve=>{
      signal.addEventListener('abort',()=>resolve(false),{once:true})
      answer=value=>resolve(value===code)
    })})
  const browser=await engines[name].launch(name==='chromium'?{executablePath:process.env.CHROMIUM_PATH}:{})
  try{
    await new Promise((resolve,reject)=>server.once('error',reject).listen(5443,'127.0.0.1',resolve))
    async function open(width){
      step='connect'
      const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width,height:800}})
      p.setDefaultTimeout(10000)
      assert.equal((await p.goto(origin)).status(),401)
      return p
    }
    async function begin(p){
      step='challenge'
      const response=p.waitForResponse(r=>r.url()===origin+'/_pair')
      await p.getByRole('button',{name:'Подключить браузер'}).click()
      const r=await response
      assert.equal(r.status(),200)
      assert.equal(await r.finished(),null)
      const h=p.getByText(/число [0-9]{6}/)
      await h.waitFor()
      assert(await p.evaluate(()=>document.readyState==='complete'&&!document.cookie))
      return (await h.innerText()).slice(-6)
    }
    const a=await open(390),b=await open(1280)
    await begin(a)
    step='busy'
    assert.equal(await b.evaluate(async()=> (await fetch('/_pair',{method:'POST'})).status),429)
    step='reject'
    answer('')
    await a.getByText(/Вход отменён/).waitFor()
    await a.goto(origin)
    await begin(a)
    step='timeout'
    await a.getByText(/Вход отменён/).waitFor()
    await a.goto(origin)
    for(const p of [a,b]){
      const value=await begin(p)
      step='accept'
      answer(value)
      await p.getByText('Ready').waitFor()
      assert(await p.evaluate(()=>!document.cookie))
      if(p===a)assert.equal((await b.goto(origin)).status(),401)
    }
    assert.equal((await a.reload()).status(),200)
    console.log('PASS',name,'complete page, busy, rejection, timeout, two separate sessions')
  }catch(e){console.error(name,step,e.name);process.exitCode=1}
  finally{server.closeAllConnections();server.close();await browser.close()}
}
;(async()=>{for(const name of (process.argv.length>2?process.argv.slice(2):['chromium','webkit']))await run(name)})().catch(e=>{console.error(e.name,e.code);process.exitCode=1})
