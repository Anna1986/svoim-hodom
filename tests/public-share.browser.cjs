// Isolated UI contract tests. ALL Supabase/collector calls intercepted.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const base=process.env.PUBLIC_SHARE_URL||'http://127.0.0.1:4182'
const uid='72000000-0000-0000-0000-000000000001'
const trip={id:'synthetic-trip',title:'Тестовая поездка',destination:'Самара',startDate:'2030-06-01',endDate:'2030-06-03',notes:'',createdAt:1,updatedAt:1}
const dto={version:2,title:'Программа путешествия',startDate:'2030-06-01',endDate:'2030-06-03',days:[{date:'2030-06-01',events:[{ordinal:1,category:'flight',label:'Перелёт',startTime:'10:00',endTime:'12:00'},{ordinal:2,category:'checkin',label:'Заселение',startTime:'14:00',endTime:null}]},{date:'2030-06-03',events:[{ordinal:3,category:'checkout',label:'Выезд',startTime:'11:00',endTime:null}]}],undated:[]}
const publicToken='v2.qa.'+'a'.repeat(43)+'.'+'b'.repeat(43)
const user={id:uid,email:'PRIVATE_EMAIL@example.test',aud:'authenticated',role:'authenticated',user_metadata:{name:'PRIVATE_OWNER'},created_at:'2026-01-01T00:00:00Z'}
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
const session={access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:uid,exp:4102444800,role:'authenticated'})+'.fixture',refresh_token:'fixture-only',token_type:'bearer',expires_at:4102444800,expires_in:3600,user}
let pass=0
;(async()=>{
 const engine=process.env.PUBLIC_SHARE_ENGINE||'chromium'
 const browser=await(engine==='webkit'?webkit.launch({executablePath:process.env.WEBKIT_EXECUTABLE_PATH||undefined}):chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox']}))
 const contexts=[]
 const check=async(label,work)=>{await work();console.log('PASS '+(++pass)+': '+label)}
 async function setup(owner=false){
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});contexts.push(context)
  await context.addInitScript(({owner,session,uid})=>{
   if('serviceWorker'in navigator)Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>undefined})
   if(owner){localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token',JSON.stringify(session));localStorage.setItem('sync:seeded:'+uid,'1')}
   localStorage.setItem('analytics:consent:v1','denied');window.__sent=[];Object.defineProperty(navigator,'share',{value:async value=>window.__sent.push(value)})
  },{owner,session,uid})
  const calls=[],errors=[],logs=[];let links=[],confirmCount=0
  await context.route('https://mc.yandex.ru/**',r=>r.abort())
  await context.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;const body=req.postData()?(()=>{try{return req.postDataJSON()}catch{return {}}})():{}
   const headers={'access-control-allow-origin':new URL(base).origin,'access-control-allow-methods':'GET,POST,PATCH,OPTIONS,HEAD','access-control-allow-headers':'*','content-range':'0-0/2'}
   calls.push({path,body,method:req.method()})
   let data=[]
   if(path.endsWith('/auth/v1/user'))data=user
   if(path.endsWith('/profiles'))data={name:'PRIVATE_OWNER'}
   if(path.endsWith('/records')&&req.method()==='GET')data=[{user_id:uid,id:trip.id,kind:'trip',trip_id:trip.id,data:trip,deleted:false,updated_at:1,server_updated_at:'2030-01-01T00:00:00Z'}]
   if(path.endsWith('/rpc/invite_info'))data={type:'trip',scope:'trip',role:'viewer'}
   if(path.endsWith('/rpc/event_invite_info'))data={type:'event',scope:'event',role:'viewer'}
   if(path.endsWith('/rpc/join_trip'))data=trip.id
   if(path.endsWith('/functions/v1/share')){
    if(body.action==='list')data={links}
    if(body.action==='preview')data={dto,receipt:'v2p.qa.'+'c'.repeat(43)+'.'+'d'.repeat(43),expiresAt:'2030-01-01T00:10:00Z'}
    if(body.action==='confirm'){confirmCount++;const l={id:'73000000-0000-0000-0000-000000000001',token:publicToken,createdAt:'2030-01-01T00:00:00Z',expiresAt:'2030-01-08T00:00:00Z',invalid:false};links=[l];data=l}
    if(body.action==='fetch')data=dto
    if(body.action==='revoke'){links=links.map(x=>({...x,invalid:true,token:null}));data={ok:true}}
   }
   await route.fulfill({contentType:'application/json',headers,body:req.method()==='OPTIONS'||req.method()==='HEAD'?'':JSON.stringify(data)})
  })
  const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>logs.push(m.text()))
  return {context,page,calls,errors,logs,get confirms(){return confirmCount}}
 }
 try{
  const anon=await setup(),p=anon.page
  await check('public page renders only DTO, no private components, files or API calls',async()=>{
   await p.goto(base+'/#/s/'+publicToken);await p.getByText('Перелёт',{exact:true}).waitFor();assert.doesNotMatch(await p.locator('body').innerText(),/PRIVATE_|bookingRef|Бронь|Файлы/)
   assert.equal(await p.locator('.public-program a,.public-program img').count(),0)
   assert.equal(anon.calls.some(x=>x.path.includes('/storage/')),false)
  })
  await check('public DTO never enters persistent browser storage',async()=>{
   const data=await p.evaluate(async()=>({local:JSON.stringify(localStorage),session:JSON.stringify(sessionStorage),caches:await caches.keys(),dbs:await indexedDB.databases()}))
   assert.doesNotMatch(data.local+data.session,/2030-06-01|Программа путешествия|Перелёт|PRIVATE_|v2\.qa/)
   assert.equal(data.caches.length,0)
   for(const db of data.dbs)assert.ok(db.name!=='public-program')
   const stored=await p.evaluate(async()=>{
    const values=[]
    for(const entry of await indexedDB.databases()){
     const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(entry.name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
     for(const name of db.objectStoreNames)values.push(await new Promise((resolve,reject)=>{const r=db.transaction(name).objectStore(name).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)}))
     db.close()
    }
    return JSON.stringify(values)
   })
   assert.doesNotMatch(stored,/2030-06-01|Программа путешествия|Перелёт|PRIVATE_|v2\.qa/)
  })
  const screenshots=engine==='webkit'?'/workspace/work/public-share-webkit':'docs/images/public-share-v2'
  await fs.mkdir(screenshots,{recursive:true})
  for(const width of [320,375,390,768,1024,1440])await check('public program fits '+width,async()=>{
   await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   if([390,1440].includes(width))await p.screenshot({path:`${screenshots}/public-${width}.png`,fullPage:true})
  })
  await check('legacy link shows neutral expiry without calling share API',async()=>{
   const n=anon.calls.filter(x=>x.path.endsWith('/functions/v1/share')).length
   await p.goto(base+'/#/s/synthetic-legacy-0123456789');await p.getByText(/Срок действия ссылки завершён/).waitFor()
   assert.equal(anon.calls.filter(x=>x.path.endsWith('/functions/v1/share')).length,n)
  })
  await check('anonymous invitations show only neutral text and never private title/name',async()=>{
   for(const route of ['/join/synthetic-invite-0123456789','/event-join/synthetic-invite-0123456789']){
    await p.goto(base+'/#'+route)
    await p.getByText(route.includes('event-join')?/Вас пригласили на событие/:/Вас пригласили присоединиться/).waitFor();assert.doesNotMatch(await p.locator('.invite-card').innerText(),/PRIVATE_/)
   }
  })
  const owner=await setup(true),q=owner.page
  await q.goto(base+'/#/trips/'+trip.id);await q.getByRole('heading',{name:trip.title,exact:true}).waitFor();await q.getByRole('button',{name:'⤴︎ Поделиться',exact:true}).click()
  const dialog=q.getByRole('dialog',{name:'Поделиться программой'})
  await check('explicit preview and cancel create no link; all legacy modes removed',async()=>{
   await dialog.getByRole('button',{name:'Посмотреть программу перед отправкой'}).click();await dialog.getByText('Перелёт',{exact:true}).waitFor();assert.equal(owner.confirms,0);assert.doesNotMatch(await dialog.innerText(),/PRIVATE_|План, номера броней/)
   await dialog.getByRole('button',{name:'Отмена',exact:true}).click();assert.equal(owner.confirms,0)
  })
  await check('confirmation creates one link; no automatic sending; expiry visible',async()=>{
   await dialog.getByRole('button',{name:'Посмотреть программу перед отправкой'}).click();await dialog.getByText('Перелёт',{exact:true}).waitFor()
   await dialog.getByRole('button',{name:'Подтверждаю программу — создать ссылку'}).dblclick();await dialog.getByText(/Ссылка создана/).waitFor();assert.equal(owner.confirms,1);assert.deepEqual(await q.evaluate(()=>window.__sent),[])
   await dialog.getByRole('button',{name:'Отправить',exact:true}).click();const sent=await q.evaluate(()=>window.__sent);assert.equal(sent[0].title,'Программа путешествия');assert.equal(sent[0].text,'Программа путешествия');assert.doesNotMatch(JSON.stringify(sent),/PRIVATE_|Тестовая поездка/)
  })
  await check('owner mobile/desktop preview fits and exposes companion invitation separately',async()=>{
   await dialog.getByRole('button',{name:'Посмотреть программу перед отправкой'}).click();await dialog.getByText('Перелёт',{exact:true}).waitFor()
   for(const width of [320,375,390,768,1024,1440]){
    await q.setViewportSize({width,height:1000});assert.ok(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
    if([390,1440].includes(width)){await q.setViewportSize({width,height:Math.max(1000,Math.ceil(await dialog.evaluate(el=>el.scrollHeight)/0.85)+80)});await q.screenshot({path:`${screenshots}/preview-${width}.png`,fullPage:true})}
   }
   await dialog.getByRole('button',{name:'Закрыть',exact:true}).focus();await q.keyboard.press('Shift+Tab');assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
   await dialog.getByRole('button',{name:'Пригласить попутчика',exact:true}).click();await q.getByRole('dialog',{name:'Участники поездки'}).waitFor()
  })
  await check('offline preview is blocked; Escape closes dialog and restores focus',async()=>{
   await q.getByRole('dialog',{name:'Участники поездки'}).getByRole('button',{name:'Закрыть',exact:true}).click();await q.getByRole('button',{name:'⤴︎ Поделиться',exact:true}).click();
   await owner.context.setOffline(true);const before=owner.calls.filter(c=>c.body.action==='preview').length;await dialog.getByRole('button',{name:'Посмотреть программу перед отправкой'}).click();await dialog.getByRole('alert').waitFor();assert.equal(owner.calls.filter(c=>c.body.action==='preview').length,before);await owner.context.setOffline(false);
   await q.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.match(await q.evaluate(()=>document.activeElement.textContent),/Поделиться/);
  })
  assert.deepEqual(anon.errors,[]);assert.deepEqual(owner.errors,[]);assert.doesNotMatch(anon.logs.join('\n')+owner.logs.join('\n'),/PRIVATE_|v2p\.qa\.|v2\.qa\./)
  console.log('RESULT: '+pass+' public-share browser checks ('+engine+')')
 }finally{for(const context of contexts)await context.close();await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)})
