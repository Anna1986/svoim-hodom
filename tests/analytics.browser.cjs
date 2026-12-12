/* All collector and Supabase requests are intercepted. No analytics test event
 * or synthetic personal data is submitted to the real counter or database. */
const {chromium,webkit,devices}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const base=process.env.ANALYTICS_URL||'http://127.0.0.1:4181'
const uid='60000000-0000-0000-0000-000000000001'
const privateEmail='PRIVATE_EMAIL@example.test',privateName='PRIVATE_NAME',secretToken='PRIVATE_INVITATION_TOKEN_0123456789'
const user={id:uid,email:privateEmail,aud:'authenticated',role:'authenticated',user_metadata:{name:privateName},email_confirmed_at:'2026-01-01T00:00:00Z',created_at:'2026-01-01T00:00:00Z'}
function token(u){const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return{access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:u.id,exp:4102444800,role:'authenticated'})+'.fixture',refresh_token:'PRIVATE_REFRESH_TOKEN',token_type:'bearer',expires_at:4102444800,expires_in:3600,user:u}}
const stub=`(function(){var queued=window.ym.a||[];window.__metrikaCalls=[];window.ym=function(){var args=Array.from(arguments);window.__metrikaCalls.push(args);fetch('https://mc.yandex.ru/watch/114992222',{method:'POST',body:JSON.stringify(args)}).catch(function(){});};queued.forEach(function(a){window.ym.apply(window,a)});})();`
let passed=0
const cors=request=>({'access-control-allow-origin':request.headers().origin||'*','access-control-allow-credentials':'true','access-control-allow-methods':'GET, POST, PATCH, DELETE, OPTIONS','access-control-allow-headers':request.headers()['access-control-request-headers']||'*'})
const check=async(label,fn)=>{await fn();console.log('PASS '+(++passed)+': '+label)}
;(async()=>{
 const engine=process.env.ANALYTICS_ENGINE||'chromium'
 const browser=await(engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{executablePath:process.env.WEBKIT_EXECUTABLE_PATH||undefined}:{executablePath:'/usr/bin/chromium',args:['--no-sandbox','--ignore-certificate-errors']})
 const contexts=[]
 try{
  async function setup({guest=false,consent=null,blocked=false,real=false,confirmLater=false}={}){
   const context=await browser.newContext({...(engine==='webkit'?devices['iPhone 13']:{}),viewport:{width:390,height:844},ignoreHTTPSErrors:true});contexts.push(context)
   await context.addInitScript(({guest,consent,user,session,uid})=>{
    if(window!==window.top)return
    // Keep all fixture traffic interceptable; the offline SW has its own regression suite.
    if('serviceWorker' in navigator)Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>undefined})
    if(navigator.share)Object.defineProperty(navigator,'share',{value:async()=>{throw new DOMException('Fixture cancelled','AbortError')}})
    if(consent)localStorage.setItem('analytics:consent:v1',consent)
    if(!guest){localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token',JSON.stringify(session));localStorage.setItem('sync:seeded:'+uid,'1')}
   },{guest,consent,user,session:token(user),uid})
   const packets=[],apiCalls=[];let activeUser=user,invite=null,order=null,loseOrderResponse=true
   await context.route(/https:\/\/[^/]*yandex\.(ru|com|net)\//,async route=>{
    const request=route.request();packets.push({url:request.url(),body:request.postData()||'',headers:request.headers()})
    if(request.url().includes('/metrika/tag.js')){
     if(blocked)return route.abort('blockedbyclient')
     return route.fulfill({contentType:'application/javascript',body:real?await fs.readFile(process.env.YANDEX_TAG_FILE||'/workspace/work/yandex-real-tag.js','utf8'):stub})
    }
    const callback=new URL(request.url()).searchParams.get('callback')
    return route.fulfill({status:200,contentType:callback?'application/javascript':'application/json',headers:cors(request),body:callback&&/^[_a-zA-Z0-9]+$/.test(callback)?callback+'({})':'{}'})
   })
   await context.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**',async route=>{
    const request=route.request();if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors(request),body:''});const url=new URL(request.url()),path=url.pathname,body=request.postData()?request.postDataJSON():null;apiCalls.push({path,body})
    let data=[],status=200
    if(path.endsWith('/rpc/is_admin'))data=false
    if(path.endsWith('/profiles'))data={name:activeUser.user_metadata.name}
    if(path.endsWith('/auth/v1/user'))data=activeUser
    if(path.endsWith('/auth/v1/signup')){activeUser={...user,id:'60000000-0000-0000-0000-000000000002',email_confirmed_at:confirmLater?undefined:user.email_confirmed_at,identities:[{id:'fixture-email-identity'}]};data=confirmLater?activeUser:token(activeUser)}
    if(path.endsWith('/trip_invites')){if(request.method()==='POST'){invite=body.token;return route.fulfill({status:201,headers:cors(request),body:''})}data=invite?[{token:invite}]:[]}
    if(path.endsWith('/rpc/trip_people'))data=[{user_id:uid,name:privateName,role:'owner'}]
    if(path.endsWith('/planning_orders')){
     if(request.method()==='POST'){
      order=order||{...body,customer_id:activeUser.id,status:'new',planner_id:null,trip_id:null,delivered_at:null,created_at:'2026-12-10T00:00:00Z',updated_at:'2026-12-10T00:00:00Z'}
      if(loseOrderResponse){loseOrderResponse=false;status=500;data={message:'Synthetic lost response'}}else{status=409;data={code:'23505',message:'Duplicate fixture'}}
     }else data=url.searchParams.has('id')?order:order?[order]:[]
    }
    await route.fulfill({status,headers:cors(request),contentType:'application/json',body:JSON.stringify(data)})
   })
   const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('requestfailed',r=>{if(r.url().includes('supabase.co'))console.error('API REQUEST FAILED',r.method(),new URL(r.url()).pathname,r.failure())});page.on('pageerror',e=>errors.push(e.message))
   await page.goto(base+'/?utm_source=telegram&utm_medium=social&utm_campaign=PRIVATE_CAMPAIGN&email=PRIVATE_EMAIL&token=PRIVATE_TOKEN#/trips')
   await page.getByRole('heading').first().waitFor()
   const frame=()=>page.frames().find(f=>f.url().includes('analytics-frame.html'))
   const readyFrame=async()=>frame()||await page.waitForEvent('framenavigated',{predicate:f=>f.url().includes('analytics-frame.html')})
   const calls=async()=>frame()?await frame().evaluate(()=>window.__metrikaCalls||[]):[]
   const goals=async name=>(await calls()).filter(c=>c[1]==='reachGoal'&&(!name||c[2]===name))
   async function waitGoal(name,count){await (await readyFrame()).waitForFunction(({name,count})=>(window.__metrikaCalls||[]).filter(c=>c[1]==='reachGoal'&&c[2]===name).length===count,{name,count},{polling:50})}
   async function go(path){await page.evaluate(p=>{location.hash='#'+p},path)}
   return {page,context,packets,apiCalls,errors,frame,readyFrame,calls,goals,waitGoal,go}
  }
  const main=await setup(),p=main.page
  await check('no third-party requests or iframe before explicit consent',async()=>{
   assert.equal(main.packets.length,0);assert.equal(await p.locator('iframe').count(),0);assert.equal(await p.evaluate(()=>typeof window.ym),'undefined');assert.equal(await p.locator('noscript img').count(),0)
  })
  await check('counter is isolated, initialised once and produces one initial manual view',async()=>{
   await p.getByRole('button',{name:'Разрешить аналитику',exact:true}).click();await p.locator('iframe').waitFor({state:'attached'})
   await (await main.readyFrame()).waitForFunction(()=>window.__metrikaCalls?.some(c=>c[1]==='hit'),null,{polling:50})
   const commands=await main.calls(),init=commands.filter(c=>c[1]==='init');assert.equal(init.length,1);assert.equal(commands.filter(c=>c[1]==='hit').length,1)
   assert.equal(init[0][0],114992222);assert.equal(init[0][2].defer,true)
   for(const flag of ['webvisor','clickmap','trackLinks'])assert.equal(init[0][2][flag],false)
   assert.equal(init[0][2].ecommerce,'dataLayer')
   assert.equal(await p.locator('iframe').getAttribute('sandbox'),'allow-scripts');assert.equal(await p.locator('iframe').getAttribute('referrerpolicy'),'no-referrer')
   const isolation=await main.frame().evaluate(()=>{let blocked=false;try{parent.document.body.innerText}catch{blocked=true};return{blocked,origin:window.origin,referrer:document.referrer,url:location.href,dataLayer:window.dataLayer}})
   assert.equal(isolation.blocked,true);assert.equal(isolation.origin,'null');assert.equal(isolation.referrer,'');assert.ok(!isolation.url.includes('PRIVATE'));assert.deepEqual(isolation.dataLayer,[])
   assert.equal(await p.evaluate(()=>typeof window.ym),'undefined')
  })
  await check('SPA transitions use static URLs/titles and never reinitialise the counter',async()=>{
   await main.go('/settings');await p.getByRole('heading',{name:'Профиль',exact:true}).waitFor();await (await main.readyFrame()).waitForFunction(()=>window.__metrikaCalls.filter(c=>c[1]==='hit').length===2,null,{polling:50})
   await main.go('/trips');await p.getByRole('heading',{name:'Мои путешествия',exact:true}).waitFor();await (await main.readyFrame()).waitForFunction(()=>window.__metrikaCalls.filter(c=>c[1]==='hit').length===3,null,{polling:50})
   assert.equal((await main.calls()).filter(c=>c[1]==='init').length,1)
   const first=(await main.calls()).find(c=>c[1]==='hit')[2];assert.ok(first.includes('utm_source=telegram')&&first.includes('utm_medium=social'));assert.ok(!first.includes('PRIVATE_CAMPAIGN'))
  })
  let tripId
  await check('trip goal follows successful persistence, not validation or editing',async()=>{
   await main.go('/trips/new');await p.getByRole('button',{name:'Создать поездку',exact:true}).click();assert.equal((await main.goals('trip_created')).length,0)
   await p.getByLabel(/Название/).fill('PRIVATE_TRIP_NAME');await p.getByRole('button',{name:'Создать поездку',exact:true}).click();await p.waitForURL(/#\/trips\/[a-f0-9-]+$/);tripId=new URL(p.url()).hash.split('/').pop();await main.waitGoal('trip_created',1)
   await main.go('/trips/'+tripId+'/edit');await p.getByLabel(/Название/).fill('PRIVATE_TRIP_EDIT');await p.getByRole('button',{name:'Сохранить',exact:true}).click();await p.waitForURL(url=>url.hash==='#/trips/'+tripId);assert.equal((await main.goals('trip_created')).length,1)
  })
  await check('ticket and booking goals occur only for new successful category records',async()=>{
   for(const [category,name,goal]of [['flight','PRIVATE_TICKET_1234567890123456','ticket_added'],['hotel','PRIVATE_BOOKING_ABCDE','booking_added']]){
    await main.go('/trips/'+tripId+'/items/new?category='+category);await p.getByLabel(/Название/).fill(name);await p.getByRole('button',{name:'Сохранить',exact:true}).click();await p.waitForURL(/#\/items\//);await main.waitGoal(goal,1)
   }
  })
  await check('new invitation emits once, reuse/copy does not repeat it or expose a token',async()=>{
   await main.go('/trips/'+tripId);await p.getByRole('button',{name:'Попутчики',exact:true}).click();const dialog=p.getByRole('dialog',{name:'Участники поездки'})
   await dialog.getByRole('button',{name:'Отправить приглашение',exact:true}).click();await main.waitGoal('companion_invited',1)
   await dialog.getByRole('button',{name:'Отправить приглашение',exact:true}).click();assert.equal((await main.goals('companion_invited')).length,1)
   await dialog.getByRole('button',{name:'Закрыть',exact:true}).click()
  })
  await check('planning request counts once after confirmed response and idempotent retry',async()=>{
   await main.go('/planning/new');await p.getByLabel('Желаемое направление',{exact:true}).fill('PRIVATE_DESTINATION');await p.getByLabel('Город отправления',{exact:true}).fill('PRIVATE_ORIGIN')
   await p.getByLabel('Дополнительные пожелания',{exact:true}).fill('PRIVATE_DOCUMENT_CONTENT PRIVATE_PHONE_79991234567')
   await p.getByRole('button',{name:'Отправить заявку',exact:true}).click();await p.getByRole('alert').waitFor();assert.equal((await main.goals('planning_order')).length,0)
   await p.getByRole('button',{name:'Отправить заявку',exact:true}).click();await p.getByText(/Заявка отправлена!/).waitFor();await main.waitGoal('planning_order',1)
   assert.equal(main.apiCalls.filter(c=>c.path.endsWith('/planning_orders')&&c.body?.id).length,2)
  })
  await check('persistent local dedupe prevents replay after reload and retry of the same order',async()=>{
   const submitted=main.apiCalls.find(c=>c.path.endsWith('/planning_orders')&&c.body?.id).body
   await p.reload();await (await main.readyFrame()).waitForFunction(()=>window.__metrikaCalls?.some(c=>c[1]==='hit'),null,{polling:50})
   await p.evaluate(({uid,draft})=>localStorage.setItem('planning:draft:'+uid,JSON.stringify(draft)),{uid,draft:submitted})
   await main.go('/planning/new');await p.getByRole('button',{name:'Отправить заявку',exact:true}).click();await p.getByText(/Заявка отправлена!/).waitFor();await p.waitForTimeout(100)
   assert.equal(main.packets.filter(packet=>packet.body.includes('"reachGoal","planning_order"')).length,1)
  })
  await check('outbound packets contain no app identifiers, user data, tokens, form values or ecommerce',async()=>{
   const operationTokens=main.apiCalls.filter(c=>c.path.endsWith('/trip_invites')&&c.body?.token).map(c=>c.body.token)
   const forbidden=[...operationTokens,uid,privateEmail,privateName,tripId,'PRIVATE_TOKEN','PRIVATE_CAMPAIGN','PRIVATE_TRIP_NAME','PRIVATE_TRIP_EDIT','PRIVATE_TICKET','PRIVATE_BOOKING','PRIVATE_DESTINATION','PRIVATE_ORIGIN','PRIVATE_DOCUMENT_CONTENT','79991234567','PRIVATE_REFRESH_TOKEN']
   for(const packet of main.packets){let text=JSON.stringify(packet);try{text+=' '+decodeURIComponent(text)}catch{};for(const value of forbidden)assert.ok(!text.includes(value),'analytics leaked '+value)}
   const messages=await main.calls();assert.ok(messages.every(c=>['init','hit','reachGoal'].includes(c[1])));assert.equal(messages.some(c=>JSON.stringify(c).includes('purchase')),false)
   const ledger=JSON.parse(await p.evaluate(()=>localStorage.getItem('analytics:goals:v1')));assert.ok(ledger.length>=5&&ledger.every(s=>/^[a-f0-9]{64}$/.test(s)))
  })
  await check('withdrawal removes vendor execution and prevents later views and goals',async()=>{
   await main.go('/settings');await p.getByRole('button',{name:'Отключить аналитику',exact:true}).click();assert.equal(await p.locator('iframe').count(),0)
   const before=main.packets.length;await main.go('/trips');await p.getByRole('heading',{name:'Мои путешествия',exact:true}).waitFor();assert.equal(main.packets.length,before)
  })
  const declined=await setup();const d=declined.page
  await check('initial refusal blocks analytics and later acceptance does not replay past operations',async()=>{
   await d.getByRole('button',{name:'Без аналитики',exact:true}).click();await declined.go('/trips/new');await d.getByLabel(/Название/).fill('Before consent fixture');await d.getByRole('button',{name:'Создать поездку',exact:true}).click();await d.waitForURL(/#\/trips\/[a-f0-9-]+$/)
   assert.equal(declined.packets.length,0);assert.equal(await d.locator('iframe').count(),0)
   await declined.go('/settings');await d.getByRole('button',{name:'Разрешить аналитику',exact:true}).click();await (await declined.readyFrame()).waitForFunction(()=>window.__metrikaCalls?.some(c=>c[1]==='hit'),null,{polling:50});assert.equal((await declined.goals()).length,0)
  })
  const unsafe=await setup({consent:'denied'})
  await check('counter refuses to start in an unsandboxed iframe, even with a forged init message',async()=>{
   await unsafe.page.evaluate(()=>{
    const child=document.createElement('iframe');child.id='unsafe-test-frame';child.referrerPolicy='no-referrer';child.src=new URL('analytics-frame.html',location.href.split('#')[0].split('?')[0]).href;document.body.appendChild(child)
   })
   const child=await unsafe.readyFrame();await child.waitForLoadState('load')
   await unsafe.page.evaluate(()=>document.getElementById('unsafe-test-frame').contentWindow.postMessage({channel:'svoim-metrika-v1',type:'init',url:'https://svoimhodom.online/?screen=home',referrer:''},'*'))
   await unsafe.page.waitForTimeout(100);assert.equal(unsafe.packets.length,0)
  })
  const signup=await setup({guest:true});const s=signup.page
  await check('confirmed registration sends registration_success once after the auth response',async()=>{
   await s.getByRole('button',{name:'Разрешить аналитику',exact:true}).click();await s.locator('iframe').waitFor({state:'attached'});await (await signup.readyFrame()).waitForFunction(()=>window.__metrikaCalls?.some(c=>c[1]==='hit'),null,{polling:50})
   await signup.go('/settings');await s.getByRole('button',{name:'Регистрация',exact:true}).click();await s.getByLabel('Имя или никнейм',{exact:true}).fill('PRIVATE_SIGNUP_NAME');await s.getByLabel('Почта',{exact:true}).fill('PRIVATE_SIGNUP_EMAIL@example.test');await s.getByLabel(/Пароль/).fill('PrivatePassword12345');assert.equal((await signup.goals('registration_success')).length,0)
   await s.getByRole('button',{name:'Создать аккаунт',exact:true}).click();await signup.waitGoal('registration_success',1)
   for(const packet of signup.packets){const text=JSON.stringify(packet);assert.ok(!text.includes('PRIVATE_SIGNUP')&&!text.includes('PrivatePassword')&&!text.includes('60000000-0000-0000-0000-000000000002'))}
  })
  const pending=await setup({guest:true,consent:'granted',confirmLater:true});const q=pending.page
  await check('email confirmation is required before counting a pending registration',async()=>{
   await pending.go('/settings');await q.getByRole('button',{name:'Регистрация',exact:true}).click();await q.getByLabel('Имя или никнейм',{exact:true}).fill('PRIVATE_PENDING_NAME');await q.getByLabel('Почта',{exact:true}).fill('pending@example.test');await q.getByLabel(/Пароль/).fill('PrivatePassword12345');await q.getByRole('button',{name:'Создать аккаунт',exact:true}).click();await q.getByText(/Мы отправили письмо/).waitFor()
   assert.equal((await pending.goals('registration_success')).length,0)
   const confirmed={...user,id:'60000000-0000-0000-0000-000000000002'}
   await q.evaluate(({session,uid})=>{localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token',JSON.stringify(session));localStorage.setItem('sync:seeded:'+uid,'1')},{session:token(confirmed),uid:confirmed.id})
   await q.reload();await pending.waitGoal('registration_success',1)
   assert.equal(await q.evaluate(()=>localStorage.getItem('analytics:registration:v1')),null)
  })
  const blocked=await setup({consent:'granted',blocked:true});const b=blocked.page
  await check('blocked counter does not block creating or saving a trip',async()=>{
   await blocked.go('/trips/new');await b.getByLabel(/Название/).fill('Adblock fixture trip');await b.getByRole('button',{name:'Создать поездку',exact:true}).click();await b.waitForURL(/#\/trips\/[a-f0-9-]+$/);await b.getByRole('heading',{name:'Adblock fixture trip',exact:true}).waitFor();assert.ok(blocked.packets.every(p=>p.url.includes('/metrika/tag.js')))
  })
  await check('offline trip creation stays usable without sending analytics or replaying private history',async()=>{
   await blocked.go('/trips/new');await b.getByLabel(/Название/).fill('Offline fixture trip');await blocked.context.setOffline(true);const before=blocked.packets.length;await b.getByRole('button',{name:'Создать поездку',exact:true}).click();await b.waitForURL(/#\/trips\/[a-f0-9-]+$/);assert.equal(blocked.packets.length,before);await blocked.context.setOffline(false)
  })
  if(process.env.YANDEX_REAL_TAG==='1'){
   const real=await setup({consent:'granted',real:true})
   await check('actual vendor SDK runs inside the sandbox and requests only sanitised page data',async()=>{
    if(!real.packets.some(p=>!p.url.includes('/metrika/tag.js')))await real.page.waitForRequest(r=>r.url().includes('yandex.')&&!r.url().includes('/metrika/tag.js'),{timeout:30000})
    await real.go('/trips/new');await real.page.getByLabel(/Название/).fill('PRIVATE_REAL_SDK_TRIP');await real.page.getByRole('button',{name:'Создать поездку',exact:true}).click();await real.page.waitForURL(/#\/trips\/[a-f0-9-]+$/)
    const deadline=Date.now()+10000
    const goalPacket=()=>real.packets.some(p=>{try{return decodeURIComponent(p.url+p.body).includes('trip_created')}catch{return false}})
    while(!goalPacket()&&Date.now()<deadline)await real.page.waitForTimeout(100)
    await fs.writeFile('/workspace/work/yandex-real-packets.json',JSON.stringify({packets:real.packets,errors:real.errors},null,2))
    assert.ok(goalPacket(),'real SDK did not issue the reachGoal request')
    // Exercise the SDK's automatic accurateTrackBounce timer as well.
    await real.page.waitForTimeout(17000)
    await fs.writeFile('/workspace/work/yandex-real-packets.json',JSON.stringify(real.packets,null,2))
    for(const packet of real.packets){let text=JSON.stringify(packet);try{text+=' '+decodeURIComponent(text)}catch{};for(const value of ['PRIVATE_EMAIL','PRIVATE_TOKEN','PRIVATE_CAMPAIGN','PRIVATE_REAL_SDK_TRIP',uid])assert.ok(!text.includes(value),'real SDK leaked '+value)}
    assert.equal(await real.frame().evaluate(()=>document.referrer),'');assert.equal(await real.page.evaluate(()=>typeof window.ym),'undefined')
   })
  }
  for(const item of [main,declined,unsafe,signup,pending,blocked])assert.deepEqual(item.errors,[])
  console.log(`RESULT: ${passed} analytics browser scenarios passed (${engine})`)
 }catch(error){for(const context of contexts)for(const page of context.pages()){console.error('ANALYTICS STATE',await page.evaluate(()=>({consent:localStorage.getItem('analytics:consent:v1'),ledger:localStorage.getItem('analytics:goals:v1'),secure:isSecureContext,crypto:!!crypto.subtle,locks:!!navigator.locks})).catch(()=>null));for(const f of page.frames())if(f.url().includes('analytics-frame'))console.error('COMMANDS',await f.evaluate(()=>window.__metrikaCalls));console.error('PAGE',page.url(),(await page.locator('body').innerText().catch(()=>'' )).slice(0,1200));}throw error}
 finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)})
