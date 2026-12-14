/* All rows/users are artificial; every Supabase request is intercepted. No real data is changed. */
const {chromium,webkit,devices}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const base=process.env.CABINET_URL||'http://127.0.0.1:4181'
const screenshots=process.env.CABINET_SCREENSHOTS||'/workspace/work/route2-stage2-screenshots'
const owner='80000000-0000-0000-0000-000000000001',viewer='80000000-0000-0000-0000-000000000002'
const trip=(id,title,destination,startDate,endDate,extra={})=>({id,title,destination,startDate,endDate,notes:'Проверить время выезда перед поездкой.',timeZone:'Europe/Moscow',createdAt:1,updatedAt:1,...extra})
const trips=[trip('moscow','Москва на выходные','Москва','2026-12-12','2026-12-14'),trip('paris','Неделя в Париже','Париж','2027-06-12','2027-06-18'),trip('istanbul','Осенний Стамбул','Стамбул','2026-11-01','2026-11-07'),trip('petersburg','Петербург без спешки','Санкт-Петербург','',''),trip('trash','Удалённая поездка','Москва','','',{trashedAt:1})]
const items=[{id:'walk',tripId:'moscow',category:'voucher',eventType:'tour',title:'Прогулка по Замоскворечью',place:'Пятницкая улица, Москва',placeTo:'',startDate:'2026-12-12',startTime:'14:30',endDate:'',endTime:'16:00',bookingRef:'',link:'',notes:'',createdAt:1,updatedAt:1},{id:'museum',tripId:'moscow',category:'voucher',eventType:'museum',title:'Утро в музее',place:'Москва',placeTo:'',startDate:'2026-12-12',startTime:'09:00',endDate:'',endTime:'10:00',bookingRef:'',link:'',notes:'',createdAt:1,updatedAt:1}]
let passed=0
;(async()=>{
 const engine=process.env.CABINET_ENGINE||'chromium'
 const browser=await(engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{executablePath:process.env.WEBKIT_EXECUTABLE_PATH}:{executablePath:'/usr/bin/chromium',args:['--no-sandbox']})
 await fs.mkdir(screenshots,{recursive:true})
 async function setup(width,role='owner',empty=false){
  const c=await browser.newContext({...(engine==='webkit'?devices['iPhone 13']:{}),viewport:{width,height:900},locale:'ru-RU',timezoneId:'Europe/Moscow'})
  const uid=role==='owner'?owner:viewer
  const user={id:uid,email:'private-cabinet@example.test',aud:'authenticated',role:'authenticated',user_metadata:{name:role==='owner'?'Ирина':'Олег'},created_at:'2026-01-01T00:00:00Z'}
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
  const session={access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:uid,exp:4102444800,role:'authenticated'})+'.fixture',refresh_token:'fixture',expires_at:4102444800,expires_in:3600,token_type:'bearer',user}
  await c.addInitScript(({uid,owner,role,session})=>{if(window!==top)return;localStorage.setItem('analytics:consent:v1','denied');localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token',JSON.stringify(session));localStorage.setItem('sync:seeded:'+uid,'1');if(role==='viewer')localStorage.setItem('sync:shared:'+uid,JSON.stringify({moscow:{owner,role:'viewer'}}));if('serviceWorker'in navigator)Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>undefined})},{uid,owner,role,session})
  let rosterFails=false
  const requests=[],external=[],errors=[]
  await c.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**',r=>{
   const path=new URL(r.request().url()).pathname;requests.push(path);let data=[]
   if(path.endsWith('/user'))data=user
   if(path.endsWith('/profiles'))data=[{user_id:uid,name:user.user_metadata.name}]
   if(path.endsWith('/trip_members')&&role==='viewer')data=[{owner_id:owner,trip_id:'moscow',role:'viewer'}]
   if(path.endsWith('/rpc/is_admin'))data=false
   if(path.endsWith('/rpc/trip_people')){if(rosterFails)return r.fulfill({status:500,contentType:'application/json',body:JSON.stringify({message:'fixture denied'})});data=[{user_id:owner,name:'Ирина',role:'owner'},{user_id:viewer,name:'Олег',role:'viewer'}]}
   return r.fulfill({contentType:'application/json',body:JSON.stringify(data)})
  })
  await c.route(/https:\/\/[^/]*yandex\.(ru|com|net)\//,r=>r.abort())
  const p=await c.newPage();p.on('pageerror',e=>errors.push(String(e)));p.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().includes('supabase.co')&&!r.url().includes('yandex.')&&!r.url().startsWith('data:'))external.push(r.url())})
  await p.clock.install({time:new Date('2026-12-12T11:00:00Z')})
  await p.goto(base+'/#/trips');await p.getByRole('heading',{name:'Мои путешествия',exact:true}).waitFor()
  if(!empty)await p.evaluate(async ({trips,items})=>new Promise((resolve,reject)=>{const r=indexedDB.open('travel');r.onsuccess=()=>{const db=r.result,tx=db.transaction(['trips','items'],'readwrite');trips.forEach(t=>tx.objectStore('trips').put(t));items.forEach(i=>tx.objectStore('items').put(i));tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)}}),{trips:role==='viewer'?[trips[0]]:trips,items})
  await p.reload();await p.getByRole('heading',{name:'Мои путешествия',exact:true}).waitFor()
  return {c,p,errors,external,requests,failRoster:v=>{rosterFails=v}}
 }
 async function capture(p,name,width){
  await p.evaluate(()=>document.fonts.ready)
  await p.locator('.cabinet-photo').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode().catch(()=>{}))))
  await p.locator('h1').click();await p.clock.runFor(150);
  await p.screenshot({path:screenshots+'/'+engine+'-'+name+'-'+width+'-viewport.png'})
  const height=await p.evaluate(()=>document.documentElement.scrollHeight);await p.setViewportSize({width,height})
  await p.clock.runFor(150);await p.screenshot({path:screenshots+'/'+engine+'-'+name+'-'+width+'-full.png',fullPage:true});await p.setViewportSize({width,height:900})
 }
 try{
  for(const width of [320,375,390,768,1024,1440]){
   const s=await setup(width);const p=s.p
   await p.locator('.cabinet-trip-card').nth(3).waitFor();assert.equal(await p.locator('.cabinet-trip-card').count(),4);assert.equal(await p.getByText('Удалённая поездка',{exact:true}).count(),0);assert.equal(await p.locator('.route-trip-example').count(),0)
   if(width<=430){const filters=p.locator('.cabinet-filters');assert.equal(await filters.evaluate(e=>getComputedStyle(e).flexWrap),'nowrap');assert.ok(await filters.evaluate(e=>e.scrollWidth>e.clientWidth));const ys=await filters.locator('button').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().y));assert.ok(ys.every(y=>y===ys[0]))}
   await p.getByRole('button',{name:/Завершённые/}).click();assert.equal(await p.locator('.cabinet-trip-card').count(),1);await p.locator('.cabinet-trip-card').getByText('Осенний Стамбул',{exact:true}).waitFor()
   await p.getByRole('button',{name:/Предстоящие/}).click();assert.equal(await p.locator('.cabinet-trip-card').count(),1);await p.locator('.cabinet-trip-card').getByText('Неделя в Париже',{exact:true}).waitFor()
   await p.getByRole('button',{name:/^Все/}).click();assert.equal(await p.locator('.cabinet-trip-card').count(),4)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   if(width>=1024){const heights=await p.locator('.cabinet-trip-card').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().height));assert.ok(heights.every(h=>h===heights[0]))}
   assert.equal(await p.getByRole('link',{name:'Новое путешествие',exact:true}).getAttribute('href'),'#/trips/new')
   assert.equal(await p.getByRole('link',{name:'Корзина',exact:true}).getAttribute('href'),'#/settings/trash')
   if(width===390||width===1440){
    if(process.env.CABINET_AXE_FILE){await p.addScriptTag({path:process.env.CABINET_AXE_FILE});const audit=await p.evaluate(()=>axe.run('.route-cabinet',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(audit.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[])}
    await capture(p,'trips',width)
   }
   await p.goto(base+'/#/trips/moscow');await p.getByRole('heading',{name:'Москва на выходные',exact:true}).waitFor();await p.locator('.cabinet-people').getByText('Ирина',{exact:true}).waitFor();await p.locator('.cabinet-people').getByText('Олег',{exact:true}).waitFor()
   assert.equal(await p.locator('.cabinet-next-title').innerText(),'Прогулка по Замоскворечью')
   assert.equal(await p.locator('.cabinet-people').getByText('Организатор',{exact:true}).count(),1)
   assert.equal(await p.getByText('private-cabinet@example.test',{exact:true}).count(),0)
   assert.equal(await p.locator('.cabinet-trip .folder').count(),9);assert.equal(await p.locator('.cabinet-shortcuts a').count(),5);assert.equal(await p.locator('.cabinet-shortcuts button').innerText(),'Попутчики');assert.equal(await p.locator('.cabinet-trip-header .cabinet-people').count(),1);assert.equal(await p.locator('.trip-tabs').count(),0);assert.ok(await p.locator('.cabinet-next-time').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))>=32)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   assert.equal(await p.locator('.cabinet-shortcuts a').nth(0).locator('[data-icon]').getAttribute('data-icon'),'sun');assert.equal(await p.locator('.cabinet-shortcuts a').nth(2).locator('[data-icon]').getAttribute('data-icon'),'calendar');assert.equal(await p.locator('.fab').count(),0);assert.ok(await p.locator('.cabinet-icon').evaluateAll(es=>es.every(e=>getComputedStyle(e).maskImage!=='none')))
   assert.deepEqual(await p.locator('.cabinet-trip .folder [data-icon]').evaluateAll(es=>es.map(e=>e.dataset.icon)),['plane','train','bed','car','ticket','file-text','shield','route','file-text'])
   const more=p.locator('.cabinet-actions summary');await p.getByRole('link',{name:'Изменить',exact:true}).waitFor();assert.equal(await p.locator('.cabinet-actions a[href$="/edit"]').count(),0);await more.focus();await p.keyboard.press('Enter');await p.keyboard.press('Escape');assert.equal(await p.locator('.cabinet-actions').getAttribute('open'),null);assert.ok(await more.evaluate(e=>e===document.activeElement));await more.click();p.once('dialog',d=>d.dismiss());await p.getByRole('button',{name:'В корзину',exact:true}).click();assert.ok(p.url().endsWith('/trips/moscow'));await p.keyboard.press('Escape')
   if(width===390||width===1440){
    if(process.env.CABINET_AXE_FILE){await p.addScriptTag({path:process.env.CABINET_AXE_FILE});const audit=await p.evaluate(()=>axe.run('.route-cabinet',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(audit.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[])}
    await capture(p,'trip',width)
   }
   assert.deepEqual(s.errors,[]);assert.deepEqual(s.external,[])
   await s.c.close();console.log('PASS '+(++passed)+': '+engine+' '+width+'px actual rows, date filters, local photos, root overview/participants/next event/navigation, no overflow')
  }
  const viewerSetup=await setup(390,'viewer');await viewerSetup.p.goto(base+'/#/trips/moscow');await viewerSetup.p.getByText('только просмотр',{exact:false}).waitFor();assert.equal(await viewerSetup.p.getByRole('link',{name:'Изменить',exact:true}).count(),0);assert.equal(await viewerSetup.p.getByRole('button',{name:'В корзину',exact:true}).count(),0);assert.equal(await viewerSetup.p.getByRole('button',{name:'Поделиться',exact:true}).count(),0);await viewerSetup.p.getByRole('button',{name:'Попутчики',exact:true}).click();await viewerSetup.p.getByRole('dialog',{name:'Участники поездки'}).waitFor();assert.equal(await viewerSetup.p.getByRole('button',{name:'Отправить приглашение',exact:true}).count(),0);await viewerSetup.c.close();console.log('PASS '+(++passed)+': shared viewer keeps read-only rights and cannot invite/delete/edit')
  const failure=await setup(390);failure.failRoster(true);await failure.p.goto(base+'/#/trips/moscow');await failure.p.getByText('Не удалось загрузить попутчиков.',{exact:false}).waitFor();failure.failRoster(false);await failure.p.getByRole('button',{name:'Повторить',exact:true}).click();await failure.p.locator('.cabinet-people').getByText('Олег',{exact:true}).waitFor();await failure.c.setOffline(true);await failure.p.goto(base+'/#/trips');await failure.p.locator('.cabinet-trip-card').nth(3).waitFor();await failure.c.close();console.log('PASS '+(++passed)+': participant errors are recoverable; local trips stay available offline')
  const empty=await setup(390,'owner',true);await empty.p.getByRole('heading',{name:'Пока нет путешествий',exact:true}).waitFor();assert.equal(await empty.p.locator('.cabinet-trip-card').count(),0);await empty.c.close();console.log('PASS '+(++passed)+': empty authenticated account gets no fake trips')
  console.log('RESULT: '+passed+' cabinet browser checks passed ('+engine+')')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)})
