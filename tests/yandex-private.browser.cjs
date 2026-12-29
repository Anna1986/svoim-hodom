// Local integration only. No DNS changes, OS trust changes, real mail or cloud.
const { chromium }=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const {join}=require('node:path')
const {tmpdir}=require('node:os')

async function run(){
  const {bridge}=await import('../server/yandex/windows/bridge.mjs')
  const {invoke}=await import('../server/yandex/private-entry.mjs')
  const {testService}=await import('../server/yandex/test-service.mjs')
  const host='sh-test-synthetic.localhost', origin='https://'+host+':5443'
  const assets=new Map(fs.readdirSync('dist-yandex',{recursive:true}).filter(p=>fs.statSync(join('dist-yandex',p)).isFile())
    .map(p=>[p.replaceAll('\\','/'),fs.readFileSync(join('dist-yandex',p))]))
  const dir=fs.mkdtempSync(join(tmpdir(),'sh-test-'))
  const key=join(dir,'key'),cert=join(dir,'cert')
  let tls
  try{
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,
      '-addext','subjectAltName=DNS:'+host,'-keyout',key,'-out',cert],{stdio:'ignore'})
    tls={key:fs.readFileSync(key),cert:fs.readFileSync(cert)}
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
  const expires=Date.now()+60000,email='a@example.invalid'
  const env={TEST_MODE:'synthetic-only',TEST_ORIGIN:origin,TEST_END:String(expires),
    TEST_BUCKET:'sh-test-synthetic',TEST_SENDER:'test@sh-test.example.invalid',TEST_RECIPIENTS:email+',b@example.invalid'}
  const rows=new Map()
  const store=work=>work({get:(s,k)=>rows.get(s+':'+k),put:(s,k,v)=>rows.set(s+':'+k,v),
    remove:(s,k)=>rows.delete(s+':'+k),after:()=>[]})
  let link,answer
  const api=testService(store,env,async()=>'synthetic',async(url,init)=>{
    assert.equal(new URL(url).hostname,'postbox.cloud.yandex.net')
    link=JSON.parse(init.body).Content.Simple.Body.Text.Data.split('\n').pop()
    return new Response()
  })
  const server=bridge({tls,origin,expires,assets,approve:code=>new Promise(resolve=>{answer=n=>resolve(n===code)}),
    invoke:(path,body,session)=>invoke(JSON.stringify({format:'sh-private-v1',origin,path,body,session}),
      {token:{access_token:'synthetic'}},env,api)})
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  let step='connect'
  try{
    await new Promise((resolve,reject)=>server.once('error',reject).listen(5443,'127.0.0.1',resolve))
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:390,height:840}})
    page.setDefaultTimeout(8000)
    const button=name=>page.getByRole('button',{name,exact:true})
    assert.equal((await page.goto(origin)).status(),401)
    const status=(path,method='GET')=>page.evaluate(async([p,m])=>(await fetch(p,{method:m,headers:{'Content-Type':'application/json'},body:m==='POST'?'{}':undefined})).status,[path,method])
    assert.equal(await status('/index.html'),403)
    assert.equal(await status('/v1/sync','POST'),403)
    step='pair'
    await button('Подключить браузер').click({noWaitAfter:true})
    const code=await page.getByText(/число [0-9]{6}/).innerText()
    answer(code.slice(-6))
    await button('Регистрация').waitFor()
    step='private routes'
    assert.equal(await status('/mail'),404)
    assert.equal(await status('/v1/health','POST'),404)
    assert.equal(await status('/v1/sync','POST'),401)
    step='register'
    await button('Регистрация').click()
    await page.getByLabel('Почта').fill(email)
    await button('Прислать ссылку').click()
    await page.locator('.notice').waitFor()
    assert.equal(new URL(link).origin,origin)
    step='confirm'
    await page.goto(link)
    const form=async name=>{
      await page.locator('#account input[type=email]').fill(email)
      await page.locator('#account input[type=password]').fill(password)
      await button(name).click()
    }
    const password=crypto.randomUUID()
    await form('Сохранить пароль')
    step='login'
    await button('Войти').waitFor()
    await form('Войти')
    await page.locator('.name-prompt input').fill('Тест')
    await button('Сохранить имя').click()
    await page.getByText('Пока нет путешествий').waitFor()
    console.log('PASS HTTPS pairing, access checks, private entry, synthetic Postbox, login and profile')
  }catch(e){console.error(step,e.name,e.stack?.match(/browser.cjs:\d+/)?.[0]);process.exitCode=1}
  finally{server.closeAllConnections();server.close();await browser.close()}
}
run().catch(e=>{console.error(e.name,e.code);process.exitCode=1})
