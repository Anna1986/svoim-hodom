// Run after the live build. Intercept every URL, including the production origin.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const root='https://svoimhodom.online/'
const gateway='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net'
const sessions=new Map()
let logins=0,ttl=63000,rotations=0,offset=0
const now=()=>Date.now()+offset
const random=()=>require('crypto').randomBytes(32).toString('base64url')
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
 try{
  const context=await browser.newContext({serviceWorkers:'block'})
  context.setDefaultTimeout(10000)
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url())
    if(url.origin===gateway){
      const headers={'access-control-allow-origin':root.slice(0,-1),'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type, X-SH-Session'}
      const reply=(json,status=200)=>route.fulfill({status,headers,json})
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers})
      const body=req.postDataJSON()
      const token=req.headers()['x-sh-session']?.slice(7)
      if(url.pathname==='/v1/login'){
        if(body.refresh){
          const old=[...sessions.values()].find(s=>s.refresh===body.refresh)
          if(!old||now()>=old.deadline)return reply({},401)
          rotations++
          delete old.refresh
          const next={...old,token:random(),refresh:random(),until:Math.min(old.deadline,now()+3600000)}
          sessions.set(next.token,next)
          return reply(next)
        }
        ++logins
        const user={uid:body.email.startsWith('alice')?'alice':'bob',token:random(),until:now()+ttl}
        if(body.remember&&ttl>3500)Object.assign(user,{refresh:random(),deadline:now()+30*86400000})
        sessions.set(user.token,user)
        return reply(user)
      }
      const user=sessions.get(token)
      if(!user||user.until<=now())return reply({},401)
      if(url.pathname==='/v1/logout'){sessions.delete(token);return reply({})}
      if(url.pathname==='/v1/profile')return reply({name:user.uid})
      if(['/v1/trips','/v1/companions'].includes(url.pathname))return reply({trips:[],next:null})
      if(url.pathname==='/v1/workspace')return reply(body.action==='is-admin'?false:[])
      return reply({},400)
    }
    if(!req.url().startsWith(root))return route.abort()
    return route.fulfill({path:'dist-yandex-live'+(url.pathname==='/'?'/index.html':url.pathname)})
  })
  const open=async()=>{const p=await context.newPage();await p.goto(root+'#/settings');return p}
  const login=async(p,name)=>{
    await p.locator('#account input[type=email]').fill(name+'@example.invalid')
    await p.locator('#account input[type=password]').fill('test-only-pass')
    await p.getByRole('button',{name:'Войти',exact:true}).click()
    await p.locator('.profile-name').filter({hasText:name}).waitFor()
  }
  const p=await open()
  await login(p,'alice')
  await p.waitForResponse(r=>rotations===1&&r.url()===gateway+'/v1/profile'&&r.request().method()==='POST')
  assert.equal(rotations,1)
  ttl=3600000
  await p.reload()
  await p.locator('.profile-card,#account').first().waitFor()
  if(process.env.BEFORE){assert.equal(await p.locator('#account').count(),1);console.log('REPRO: login form after refresh, server session still valid',sessions.size);return}
  await p.locator('.profile-name').filter({hasText:'alice'}).waitFor()
  await p.close()
  offset=3601000
  await context.addInitScript(ms=>{const time=Date.now;Date.now=()=>time()+ms},offset)
  const [a,b]=await Promise.all([open(),open()])
  for(const page of [a,b])await page.locator('.profile-name').filter({hasText:'alice'}).waitFor()
  assert.equal(logins,1)
  assert.equal(rotations,2)
  a.once('dialog',dialog=>dialog.accept())
  await a.getByRole('button',{name:'Выйти',exact:true}).click()
  await b.locator('.profile-card').waitFor({state:'detached'})
  await b.getByRole('button',{name:'Войти снова'}).click()
  await b.locator('#account').waitFor()
  await login(b,'bob')
  await b.reload()
  await b.locator('.profile-name').filter({hasText:'bob'}).waitFor()
  sessions.clear()
  await b.reload()
  await b.locator('#account').waitFor()
  ttl=3500
  await login(b,'alice')
  await b.locator('.profile-card').waitFor({state:'detached'})
  await b.reload()
  await b.locator('#account').waitFor()
  assert.equal(logins,3)
  console.log('PASS proactive rotation, reload, concurrent reopen after one hour, one rotation across tabs, cross-tab logout, account switch, revoked session and timeout')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
