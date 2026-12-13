/* Isolated fixtures: every Supabase request is intercepted. SQL tests separately
 * verify real RLS and the atomic handoff. No real account or trip is changed. */
const {chromium,webkit}=require('playwright')
const engine=process.env.PLANNING_ENGINE||'chromium'
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const base=process.env.PLANNING_URL||'http://127.0.0.1:5173'
const screenshots=process.env.PLANNING_SCREENSHOTS||'/workspace/work/planning-screenshots'
const ids={admin:'40000000-0000-0000-0000-000000000001',customer:'40000000-0000-0000-0000-000000000002',stranger:'40000000-0000-0000-0000-000000000004'}
const tripId='42000000-0000-0000-0000-000000000001'
const server={orders:[],comments:[],notifications:[],records:[],members:[],calls:[],clock:Date.now(),offlineSync:false}
const stamp=()=>new Date(++server.clock).toISOString()
const user=role=>({id:ids[role],email:role+'@example.test',aud:'authenticated',role:'authenticated',user_metadata:{name:role==='admin'?'Администратор':'Анна'},created_at:'2026-01-01T00:00:00Z'})
function token(role){const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return {access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:ids[role],role:'authenticated',exp:4102444800})+'.fixture',refresh_token:'fixture',expires_at:4102444800,expires_in:3600,token_type:'bearer',user:user(role)}}
function matches(row,params){for(const [k,v]of params){if(v.startsWith('eq.')&&String(row[k])!==v.slice(3))return false;if(v.startsWith('gt.')&&String(row[k])<=v.slice(3))return false;if(v==='is.null'&&row[k]!=null)return false}return true}
let passed=0
const check=async(label,fn)=>{await fn();console.log(`PASS ${++passed}: ${label}`)}
;(async()=>{
 await fs.mkdir(screenshots,{recursive:true})
 const browser=await(engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{executablePath:process.env.WEBKIT_EXECUTABLE_PATH}:{executablePath:'/usr/bin/chromium',args:['--no-sandbox',...(base.startsWith('https:')?['--ignore-certificate-errors']:[])]})
 const contexts=[]
 try{
  async function setup(initialRole=null){
   let role=initialRole
   const context=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',timezoneId:'Europe/Moscow',serviceWorkers:'block'});contexts.push(context)
   await context.addInitScript(()=>localStorage.setItem('analytics:consent:v1','denied'))
   if(role)await context.addInitScript(({token,uid})=>{localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token',JSON.stringify(token));localStorage.setItem('sync:seeded:'+uid,'1')},{token:token(role),uid:ids[role]})
   await context.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();let data=[],status=200
    const body=req.postData()?req.postDataJSON():null
    server.calls.push({role,path,method,body})
    const uid=role?ids[role]:null,isAdmin=role==='admin'
    const allowedOrders=()=>server.orders.filter(o=>isAdmin||o.customer_id===uid)
    const allowedRecords=()=>server.records.filter(r=>r.user_id===uid||server.members.some(m=>m.user_id===uid&&m.owner_id===r.user_id&&m.trip_id===r.trip_id))
    if(path.endsWith('/auth/v1/token')){role=body.email.startsWith('admin')?'admin':body.email.startsWith('stranger')?'stranger':'customer';data=token(role)}
    else if(path.endsWith('/auth/v1/user'))data=user(role||'customer')
    else if(path.endsWith('/rpc/is_admin'))data=isAdmin
    else if(path.endsWith('/profiles'))data={name:user(role||'customer').user_metadata.name}
    else if(path.endsWith('/planning_orders')){
     if(method==='POST'){
      if(!uid){status=401;data={message:'not signed in'}}
      else if(server.orders.some(o=>o.id===body.id)){status=409;data={code:'23505',message:'duplicate'}}
      else {const o={id:body.id,details:body.details,customer_id:uid,status:'new',planner_id:null,trip_id:null,delivered_at:null,created_at:stamp(),updated_at:stamp()};server.orders.push(o);server.notifications.push({id:'new-'+o.id,recipient_id:ids.admin,order_id:o.id,kind:'new_order',read_at:null,created_at:stamp()});data=[]}
     }else if(method==='PATCH'){
      const rows=allowedOrders().filter(o=>matches(o,url.searchParams));if(!isAdmin)data=[];else{rows.forEach(o=>Object.assign(o,body,{updated_at:stamp()}));data=rows}
     }else{const rows=allowedOrders().filter(o=>matches(o,url.searchParams));data=url.searchParams.has('id')?(rows[0]||null):rows}
    }
    else if(path.endsWith('/planning_comments')){
     if(!isAdmin){data=[];if(method!=='GET')status=403}
     else if(method==='POST'){server.comments.push({id:crypto.randomUUID(),...body,admin_id:uid,created_at:stamp()});data=[]}
     else data=server.comments.filter(o=>matches(o,url.searchParams))
    }
    else if(path.endsWith('/planning_notifications')){
     const rows=server.notifications.filter(n=>n.recipient_id===uid&&matches(n,url.searchParams));if(method==='PATCH')rows.forEach(n=>Object.assign(n,body));data=rows
    }
    else if(path.endsWith('/rpc/planning_customers')){if(!isAdmin){status=403;data={message:'forbidden'}}else data=[{user_id:ids.customer,name:'Анна',email:'customer@example.test'}]}
    else if(path.endsWith('/rpc/compose_planning_order')){
     const o=server.orders.find(o=>o.id===body.p_id)
     if(!isAdmin||!o){status=403;data={message:'forbidden'}}else{
      if(!o.trip_id){o.trip_id=tripId;o.planner_id=uid;o.status='working';const now=++server.clock;server.records.push({user_id:uid,id:tripId,trip_id:tripId,kind:'trip',deleted:false,updated_at:now,server_updated_at:stamp(),data:{id:tripId,title:o.details.destination,destination:o.details.destination,startDate:o.details.startDate,endDate:o.details.endDate,notes:'',createdAt:now,updatedAt:now,planningOrderId:o.id,planningDraft:true}})}data=o.trip_id
     }
    }
    else if(path.endsWith('/rpc/deliver_planning_order')){
     const o=server.orders.find(o=>o.id===body.p_id)
     if(!isAdmin||!o){status=403;data={message:'forbidden'}}else{
      if(!o.delivered_at){o.delivered_at=stamp();o.status='ready';server.members.push({owner_id:uid,trip_id:o.trip_id,user_id:o.customer_id,role:'editor'});server.notifications.push({id:'ready-'+o.id,recipient_id:o.customer_id,order_id:o.id,kind:'delivered',read_at:null,created_at:stamp()});const row=server.records.find(r=>r.id===o.trip_id);row.data.planningDraft=false;row.updated_at=++server.clock;row.data.updatedAt=row.updated_at;row.server_updated_at=stamp()}
      data=o.trip_id
     }
    }
    else if(path.endsWith('/trip_members'))data=server.members.filter(o=>matches(o,url.searchParams)&&(o.user_id===uid||o.owner_id===uid))
    else if(path.endsWith('/records')){
     if(server.offlineSync&&role==='admin'){status=500;data={message:'synthetic sync failure'}}
     else if(method==='POST'){
      for(const row of Array.isArray(body)?body:[body]){const existing=server.records.find(r=>r.id===row.id&&r.user_id===row.user_id);const next={...existing,...row,server_updated_at:stamp()};if(existing)Object.assign(existing,next);else server.records.push(next)}data=[]
     }else if(method==='PATCH'){const rows=allowedRecords().filter(o=>matches(o,url.searchParams));rows.forEach(r=>Object.assign(r,body,{server_updated_at:stamp()}));data=rows}
     else data=allowedRecords().filter(o=>matches(o,url.searchParams)).sort((a,b)=>a.server_updated_at.localeCompare(b.server_updated_at))
    }
    else if(path.endsWith('/rpc/trip_people'))data=[{user_id:ids.admin,name:'Администратор',role:'owner'},...(server.members.some(m=>m.trip_id===tripId)?[{user_id:ids.customer,name:'Анна',role:'editor'}]:[])]
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)})
   })
   const page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message))
   await page.goto(base+'/#/trips');await page.getByRole('heading').first().waitFor()
   return {page,context,errors}
  }
  async function capture(page,name,width){
   await page.setViewportSize({width,height:900});await page.locator('h1').click();await page.evaluate(()=>document.fonts.ready)
   if(process.env.PLANNING_AXE_FILE){await page.addScriptTag({path:process.env.PLANNING_AXE_FILE});const audit=await page.evaluate(()=>axe.run('.planner-page',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(audit.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[])}
   const height=await page.evaluate(()=>document.documentElement.scrollHeight);await page.setViewportSize({width,height});await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode().catch(()=>{}))));await page.screenshot({path:`${screenshots}/${engine}-${name}-${width}-full.png`,fullPage:true});await page.setViewportSize({width,height:900})
  }
  async function responsive(page){for(const width of [320,375,390,430,768,1024,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow ${width}`);assert.equal(await page.locator('.fab').count(),0)}}
  const explorer=await setup();const e=explorer.page
  await check('catalogue is grouped and searchable before choosing a departure airport',async()=>{
   await e.goto(base+'/#/explore');await e.getByRole('heading',{name:'Европа',exact:true}).waitFor();await e.getByRole('heading',{name:'Южная Америка',exact:true}).waitFor()
   await e.getByLabel('Поиск направления',{exact:true}).fill('Франция');assert.equal(await e.locator('.deal').count(),2);await responsive(e);await capture(e,'explore',390);await capture(e,'explore',1440);assert.equal(await e.getByRole('link',{name:'Заказать план путешествия',exact:true}).count(),1);assert.equal(await e.locator('.destination-photo img').count(),2);assert.equal(new URL(await e.locator('.destination-photo img').first().getAttribute('src'),e.url()).origin,new URL(base).origin)
   await e.getByLabel('Поиск направления',{exact:true}).fill('ПАРИЖ');await e.locator('.deal-city').getByText('Париж',{exact:true}).waitFor();assert.equal(await e.locator('.deal').count(),1)
   await e.getByLabel('Откуда',{exact:true}).selectOption('KUF');assert.ok((await e.locator('.deal-actions a').getAttribute('href')).includes('KUF'))
  })
  await check('custom destination persists on reload and creates a usable trip without fake IATA links',async()=>{
   await e.getByLabel('Страна',{exact:true}).fill('Россия');await e.getByLabel('Город',{exact:true}).fill('Суздаль');await e.getByRole('button',{name:'Сохранить направление',exact:true}).click()
   await e.locator('.deal-city').getByText('Суздаль',{exact:true}).waitFor();assert.equal(await e.locator('.deal-actions a').count(),0)
   await e.reload();await e.getByLabel('Поиск направления',{exact:true}).fill('Суздаль');await e.locator('.deal-city').getByText('Суздаль',{exact:true}).waitFor()
   for(const width of [320,390,430]){await e.setViewportSize({width,height:844});assert.ok(await e.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await e.screenshot({path:`${screenshots}/custom-direction-${width}.png`,fullPage:true})}
   await e.getByRole('button',{name:'Запланировать',exact:true}).click();await e.waitForURL('**/#/trips/*');await e.getByRole('heading',{name:'Суздаль',exact:true}).waitFor()
  })
  await check('saved custom direction remains available after account login',async()=>{
   await e.goto(base+'/#/settings');await e.getByLabel('Почта',{exact:true}).fill('customer@example.test');await e.getByLabel('Пароль',{exact:true}).fill('TravelSafe12345');await e.getByRole('button',{name:'Войти',exact:true}).click();await e.getByRole('button',{name:'Выйти',exact:true}).waitFor();await e.goto(base+'/#/explore');await e.getByLabel('Поиск направления',{exact:true}).fill('Суздаль');await e.locator('.deal-city').getByText('Суздаль',{exact:true}).waitFor()
  })
  await explorer.context.close()
  const customer=await setup();const c=customer.page
  await c.getByRole('link',{name:'Заказать план путешествия',exact:true}).click()
  await check('anonymous planning draft includes dates, ages, budget and preferences and survives refresh',async()=>{
   await c.getByLabel('Желаемое направление',{exact:true}).fill('Париж');await c.getByLabel('Город отправления',{exact:true}).fill('Самара')
   await c.getByLabel('Дата начала',{exact:true}).fill('2027-05-01');await c.getByLabel('Дата окончания',{exact:true}).fill('2027-05-07')
   assert.equal(await c.getByLabel('Продолжительность, дней',{exact:true}).inputValue(),'7')
   await c.getByLabel('Взрослых',{exact:true}).fill('2');await c.getByLabel('Детей',{exact:true}).fill('1');await c.getByLabel('Возраст ребёнка 1, лет',{exact:true}).fill('5')
   await c.getByLabel('Ориентировочный бюджет на всех',{exact:true}).fill('200000,50');await c.getByLabel('Культура и музеи',{exact:true}).check();await c.getByLabel('Дополнительные пожелания',{exact:true}).fill('Без ранних подъёмов')
   await c.reload();assert.equal(await c.getByLabel('Желаемое направление',{exact:true}).inputValue(),'Париж');assert.equal(await c.getByLabel('Возраст ребёнка 1, лет',{exact:true}).inputValue(),'5')
  })
  await check('login preserves anonymous draft and authenticated refresh does not overwrite it',async()=>{
   await c.getByLabel('Почта',{exact:true}).fill('customer@example.test');await c.getByLabel('Пароль',{exact:true}).fill('TravelSafe12345');await c.getByRole('button',{name:'Войти',exact:true}).click()
   await c.getByRole('button',{name:'Войти',exact:true}).waitFor({state:'detached'})
   assert.equal(await c.getByLabel('Желаемое направление',{exact:true}).inputValue(),'Париж')
   await c.reload();assert.equal(await c.getByLabel('Город отправления',{exact:true}).inputValue(),'Самара')
   assert.equal(await c.getByLabel('Дополнительные пожелания',{exact:true}).inputValue(),'Без ранних подъёмов')
  })
  await check('Route 2.0 groups all existing form fields and remains accessible at seven widths',async()=>{
   assert.equal(await c.locator('.planning-form-block').count(),5);assert.equal(await c.locator('.planning-form [required]').count(),2);await responsive(c);await capture(c,'form',390);await capture(c,'form',1440)
  })
  for(const width of [320,390,430])await check(`planning form fits ${width}px mobile viewport`,async()=>{
   await c.setViewportSize({width,height:844});assert.ok(await c.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await c.screenshot({path:`${screenshots}/form-${width}.png`,fullPage:true})
  })
  await check('offline submission keeps the draft and explains how to retry',async()=>{
   await customer.context.setOffline(true);await c.getByRole('button',{name:'Отправить заявку',exact:true}).click();await c.getByText('Для отправки нужен интернет. Черновик формы сохранён.',{exact:true}).waitFor();assert.equal(server.orders.length,0);await customer.context.setOffline(false)
  })
  await check('registered user submits one request and sees confirmation and status',async()=>{
   await c.getByRole('button',{name:'Отправить заявку',exact:true}).click();await c.getByText(/Заявка отправлена!/).waitFor();assert.equal(server.orders.length,1);assert.equal(server.orders[0].details.budget,'200000.50')
   await c.goto(base+'/#/planning');await c.getByRole('link',{name:/Париж Новая/}).waitFor()
  })
  await check('Route 2.0 order cards expose dates, party, budget and all existing status filters',async()=>{
   for(const [index,destination,status]of [[1,'Рим','working'],[2,'Стамбул','clarify'],[3,'Лиссабон','cancelled']])server.orders.push({...server.orders[0],id:'43000000-0000-0000-0000-00000000000'+index,status,details:{...server.orders[0].details,destination}})
   await c.reload();await c.locator('.planning-order-card').nth(3).waitFor();await responsive(c);await capture(c,'orders',390);await capture(c,'orders',1440);assert.ok((await c.locator('.planning-order-card').first().innerText()).includes('RUB'));assert.ok((await c.locator('.planning-order-card').first().innerText()).includes('взрослых'))
   for(const status of ['new','working','clarify','cancelled','ready']){await c.getByLabel('Статус',{exact:true}).selectOption(status);if(status==='ready')await c.getByText('Заявок не найдено.',{exact:true}).waitFor();else assert.equal(await c.locator('.planning-order-card').count(),1)}
   await c.getByLabel('Статус',{exact:true}).selectOption('')
  })
  const orderId=server.orders[0].id
  const admin=await setup('admin');const a=admin.page
  await check('administrator receives a new-order notification and can search and filter requests',async()=>{
   await a.getByRole('link',{name:'Новая заявка на план путешествия',exact:true}).waitFor()
   await a.getByRole('link',{name:/Заказы на составление путешествий/}).click();await a.locator('.planning-order-card').nth(3).waitFor();await responsive(a);await capture(a,'admin-list',390);await capture(a,'admin-list',1440);await a.getByLabel('Поиск заявок',{exact:true}).fill('customer@example.test');await a.getByRole('link',{name:/Париж Новая/}).waitFor()
   await a.getByLabel('Статус',{exact:true}).selectOption('working');await a.getByRole('link',{name:/Рим В работе/}).waitFor();await a.getByLabel('Статус',{exact:true}).selectOption('new');await a.getByRole('link',{name:/Париж Новая/}).click()
   await a.getByText('Анна · customer@example.test',{exact:false}).waitFor()
  })
  await check('administrator can change status and add an internal comment hidden from customer',async()=>{
   await a.getByLabel('Статус заявки',{exact:true}).selectOption('clarify');await a.getByText('Статус обновлён',{exact:true}).waitFor()
   await a.getByLabel('Комментарий администратора',{exact:true}).fill('Внутренняя заметка: проверить отель');await a.getByRole('button',{name:'Добавить комментарий',exact:true}).click();await a.getByText('Внутренняя заметка: проверить отель',{exact:true}).waitFor()
   await c.goto(base+'/#/planning/'+orderId);await c.getByRole('heading',{name:'Требуется уточнение',exact:true}).waitFor();assert.equal(await c.getByText(/Внутренняя заметка/).count(),0)
  })
  await check('Route 2.0 admin detail preserves wishes, comments and work controls without horizontal overflow',async()=>{
   await responsive(a);await capture(a,'admin-detail',390);await capture(a,'admin-detail',1440);await a.getByText('Без ранних подъёмов',{exact:true}).waitFor();assert.equal(await a.getByRole('button',{name:'Создать путешествие',exact:true}).isEnabled(),true)
  })
  await check('compose uses the existing trip editor and keeps draft sharing unavailable',async()=>{
   await a.getByRole('button',{name:'Создать путешествие',exact:true}).click();await a.waitForURL('**/#/trips/'+tripId);await a.getByRole('heading',{name:'Париж',exact:true}).waitFor()
   assert.equal(await a.getByRole('button',{name:/Поделиться|Участники/}).count(),0)
   await a.goto(base+'/#/trips/'+tripId+'/items/new?category=hotel')
   await a.getByLabel(/Название/).fill('Тестовый отель');await a.getByRole('button',{name:'Сохранить',exact:true}).click();await a.waitForURL(/#\/items\//)
   await a.goto(base+'/#/admin/orders/'+orderId);await a.getByRole('button',{name:'Передать путешествие заказчику',exact:true}).waitFor()
   assert.equal(server.records.filter(r=>r.kind==='trip'&&r.data.planningOrderId===orderId).length,1)
  })
  await check('handoff is blocked while trip changes cannot synchronise',async()=>{
   server.offlineSync=true
   const calls=server.calls.filter(x=>x.path.endsWith('/rpc/deliver_planning_order')).length
   await a.getByRole('button',{name:'Передать путешествие заказчику',exact:true}).click();await a.getByText(/Сначала завершите синхронизацию/).waitFor();assert.equal(server.calls.filter(x=>x.path.endsWith('/rpc/deliver_planning_order')).length,calls);assert.equal(server.orders[0].delivered_at,null);server.offlineSync=false
  })
  await check('handoff sends the original trip with all edits and a customer notification',async()=>{
   await a.getByRole('button',{name:'Передать путешествие заказчику',exact:true}).click();await a.getByText(/Путешествие передано заказчику/).waitFor();assert.equal(server.orders[0].status,'ready');assert.equal(server.members.length,1)
   assert.equal(server.records.filter(r=>r.kind==='trip'&&r.data.planningOrderId===orderId).length,1)
   assert.ok(server.records.some(r=>r.kind==='item'&&r.trip_id===tripId&&r.data.title==='Тестовый отель'))
   await c.goto(base+'/#/trips');await c.getByRole('link',{name:'Ваше путешествие готово — открыть',exact:true}).waitFor();await c.getByRole('link',{name:'Ваше путешествие готово — открыть',exact:true}).click();await c.getByRole('button',{name:'Открыть готовое путешествие',exact:true}).waitFor();await capture(c,'result',390);await capture(c,'result',1440);await c.getByRole('button',{name:'Открыть готовое путешествие',exact:true}).click();await c.getByRole('heading',{name:'Париж',exact:true}).waitFor()
  })
  await check('customer can edit delivered trip and administrator sees same entity',async()=>{
   await c.goto(base+'/#/trips/'+tripId+'/edit');await c.getByLabel(/Название/).fill('Париж · мой маршрут');await c.getByRole('button',{name:'Сохранить',exact:true}).click();await c.waitForURL('**/#/trips/'+tripId)
   await c.goto(base+'/#/settings');await c.getByRole('button',{name:'Синхронизировать',exact:true}).click();await c.locator('.profile-sync .sync-line.sync-ok').waitFor()
   await a.goto(base+'/#/settings');await a.getByRole('button',{name:'Синхронизировать',exact:true}).click();await a.locator('.profile-sync .sync-line.sync-ok').waitFor();await a.goto(base+'/#/trips/'+tripId);await a.getByRole('heading',{name:'Париж · мой маршрут',exact:true}).waitFor()
  })
  const stranger=await setup('stranger');const s=stranger.page
  await check('non-administrator is denied admin UI and cannot open another customer order',async()=>{
   await s.goto(base+'/#/admin/orders');await s.getByText('Раздел доступен только авторизованным администраторам.',{exact:true}).waitFor();await s.goto(base+'/#/planning/'+orderId);await s.getByText('Заявка не найдена или недоступна.',{exact:true}).waitFor();assert.equal(await s.getByText('customer@example.test',{exact:false}).count(),0)
  })
  for(const width of [320,390,430])await check(`administrator order screen fits ${width}px`,async()=>{
   await a.goto(base+'/#/admin/orders/'+orderId);await a.getByRole('heading',{name:'Работа над заказом',exact:true}).waitFor();await a.setViewportSize({width,height:844});assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await a.screenshot({path:`${screenshots}/admin-order-${width}.png`,fullPage:true})
  })
  for(const ctx of [customer,admin,stranger])assert.deepEqual(ctx.errors,[])
  console.log(`RESULT: ${passed} planning browser scenarios passed (${engine})`)
 }catch(error){for(const context of contexts){for(const page of context.pages()){await page.screenshot({path:screenshots+'/failure-'+contexts.indexOf(context)+'.png',fullPage:true}).catch(()=>{});console.error('PAGE',page.url(),(await page.locator('body').innerText().catch(()=>'' )).slice(0,2000))}}throw error}
 finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)})
