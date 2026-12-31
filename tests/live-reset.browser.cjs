// Run against dist-yandex-live. All browser and mail traffic stays in this process.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const origin='https://svoimhodom.online'
const api='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net'
async function run(){
  const {createHandler}=await import('../server/yandex/handler.mjs')
  const {postbox}=await import('../server/yandex/postbox.mjs')
  const {transactional}=await import('../server/yandex/store.mjs')
  const {digest}=await import('../server/yandex/sync.mjs')
  const rows=new Map()
  const store=transactional(work=>work({
    get:(s,k)=>rows.get(s+':'+k),range:()=>[],
    write:(s,k,v)=>rows.set(s+':'+k,v)
  }))
  const email='demo@example.invalid',password='synthetic-password'
  rows.set('accounts:'+digest(email),{uid:'demo',email,generation:0,pendingActivation:true})
  rows.set('profiles:demo',{name:'Demo'})
  let link,confirms=0
  const deliver=postbox({store,origin,sender:'robot@example.invalid',iamToken:async()=>'test',
    send:async(_,opts)=>{
      link=JSON.parse(opts.body).Content.Simple.Body.Text.Data.split('\n').at(-1)
      return {ok:true}
    }})
  const handle=createHandler(store,{deliver,limit:()=>true})
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}})
    page.setDefaultTimeout(6000)
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===origin)return route.fulfill({path:'dist-yandex-live'+(url.pathname==='/'?'/index.html':url.pathname)})
      if(url.origin!==api)return route.abort()
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type, X-SH-Session'}
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers})
      if(url.pathname==='/v1/confirm'){
        confirms++
        assert.deepEqual(Object.keys(req.postDataJSON()).sort(),['password','token'])
      }
      const result=await handle({httpMethod:'POST',path:url.pathname,body:req.postData(),headers:{authorization:req.headers()['x-sh-session']}})
      return route.fulfill({status:result.statusCode,headers:{...headers,...result.headers},body:result.body})
    })
    await page.goto(origin+'/#/settings?forgot=1')
    const field=page.locator('#account input[type=email]')
    const submit=()=>page.locator('#account .btn-primary').click()
    await field.fill(email)
    await submit()
    await page.getByText('Если адрес подходит',{exact:false}).waitFor()
    assert.ok(link.startsWith(origin+'/#/account/confirm?token=')&&!link.includes('demo'))
    await page.goto('about:blank')
    await page.goto(link)
    const pass=page.locator('#account input[name=password]')
    await pass.waitFor()
    assert.equal(await field.count(),0)
    assert.equal(await page.locator('#account input').count(),2)
    assert.ok(!page.url().includes('token'))
    if(process.env.RESET_SCREENSHOT)await page.screenshot({path:process.env.RESET_SCREENSHOT})
    await pass.fill(password)
    await page.locator('[name=repeat]').fill(password+'!')
    await submit()
    await page.getByText('Пароли не совпадают').waitFor()
    assert.equal(confirms,0)
    await page.locator('[name=repeat]').fill(password)
    await submit()
    await field.waitFor()
    assert.equal(confirms,1)
    assert.equal(await pass.inputValue(),'')
    await field.fill(email)
    await pass.fill(password)
    await submit()
    await page.locator('.profile-name').filter({hasText:'Demo'}).waitFor()
    console.log('PASS local mail link, two passwords, mismatch, confirm, sign in')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
