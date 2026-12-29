/* Public-content and responsive checks. All backend and analytics requests intercepted. */
const {chromium,webkit,devices}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const base=process.env.SEO_URL||'http://127.0.0.1:4181'
const out=process.env.SEO_SCREENSHOTS||'/workspace/work/home-seo-screenshots'
const heading='Билеты, отели и маршрут. Всё путешествие в одном месте.'
const subtitle='Планируй легко, путешествуй свободно.'
const norm=s=>s.replace(/\s+/g,' ').trim()
let passed=0
;(async()=>{
 const engine=process.env.SEO_ENGINE||'chromium'
 const browser=await(engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{executablePath:process.env.WEBKIT_EXECUTABLE_PATH}:{executablePath:'/usr/bin/chromium',args:['--no-sandbox','--ignore-certificate-errors']})
 await fs.mkdir(out,{recursive:true})
 async function context(width,javaScriptEnabled=true,consent=null){
  const ctx=await browser.newContext({...(engine==='webkit'?devices['iPhone 13']:{}),viewport:{width,height:844},javaScriptEnabled,ignoreHTTPSErrors:true})
  await ctx.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}))
  const packets=[]
  await ctx.route(/https:\/\/[^/]*yandex\.(ru|com|net)\//,r=>{packets.push(r.request().url());return r.abort()})
  if(javaScriptEnabled)await ctx.addInitScript(consent=>{
   if(window!==window.top)return
   if(consent)localStorage.setItem('analytics:consent:v1',consent)
   if('serviceWorker' in navigator)Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>undefined})
   window.__seoErrors=[];addEventListener('error',e=>window.__seoErrors.push(e.message))
   window.__seoShifts=[]
   try{new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.__seoShifts.push(e.value)}).observe({type:'layout-shift',buffered:true})}catch{}
  },consent)
  const page=await ctx.newPage();return {ctx,page,packets}
 }
 try{
  for(const width of [320,375,390,430,1440]){
   const before=await context(width,false)
   const response=await before.page.goto(base+'/');assert.equal(response.status(),200)
   assert.equal(await before.page.locator('h1').count(),1);assert.equal(norm(await before.page.locator('h1').innerText()),heading)
   assert.equal(await before.page.locator('.welcome-sub').innerText(),subtitle)
   const text=norm(await before.page.locator('.welcome').innerText())
   for(const word of ['План по дням','бронирования','карта и календарь','попутчиков','контроль расходов','Список вещей','Доступ офлайн','Шанхай','Санкт-Петербург','Стамбул','Казань'])assert.ok(text.includes(word),word)
   assert.doesNotMatch(text,/Заказать план|Помощь в планировании/)
   const links=await before.page.locator('.welcome a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')))
   const box=await before.page.locator('h1').boundingBox()
   assert.equal(await before.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await before.page.screenshot({path:out+'/'+engine+'-'+width+'-before.png',fullPage:true})
   const after=await context(width);const errors=[];after.page.on('pageerror',e=>errors.push(String(e)))
   await after.page.goto(base+'/');await after.page.locator('[data-prerender]').waitFor({state:'detached'})
   await after.page.waitForTimeout(500)
   assert.equal(await after.page.locator('h1').count(),1);assert.equal(norm(await after.page.locator('.welcome').innerText()),text)
   assert.deepEqual(await after.page.locator('.welcome a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),links)
   const current=await after.page.locator('h1').boundingBox()
   for(const key of ['x','y','width','height'])assert.ok(Math.abs(current[key]-box[key])<1.5,`layout mismatch ${width}: ${key}: ${box[key]} -> ${current[key]}`)
   assert.equal(await after.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   assert.equal(await after.page.locator('meta[name=robots]').getAttribute('content'),'index, follow')
   assert.equal(after.packets.length,0);assert.deepEqual(errors,[])
   const shifts=await after.page.evaluate(()=>window.__seoShifts.reduce((a,b)=>a+b,0));assert.ok(shifts<0.05,'layout shift '+shifts)
   await after.page.screenshot({path:out+'/'+engine+'-'+width+'-after.png',fullPage:true})
   console.log('PASS '+(++passed)+': '+engine+' '+width+'px public HTML = React, no duplication/overflow/errors/analytics, CLS '+shifts)
   await before.ctx.close();await after.ctx.close()
  }
  const deep=await context(390);await deep.page.goto(base+'/#/settings');await deep.page.locator('[data-prerender]').waitFor({state:'detached'});assert.equal(await deep.page.locator('meta[name=robots]').getAttribute('content'),'noindex, nofollow');assert.equal(await deep.page.locator('.welcome').count(),0)
  await deep.page.goto(base+'/#/trips');await deep.page.locator('.welcome').waitFor();await deep.page.waitForTimeout(200);assert.equal(await deep.page.locator('meta[name=robots]').getAttribute('content'),'index, follow');await deep.ctx.close()
  console.log('PASS '+(++passed)+': private SPA route noindex, returning home restores indexing')
  const saved=await context(390,true,'denied');await saved.page.goto(base+'/');await saved.page.locator('[data-prerender]').waitFor({state:'detached'});assert.equal(await saved.page.locator('.analytics-consent').count(),0);assert.equal(saved.packets.length,0);await saved.ctx.close()
  console.log('PASS '+(++passed)+': saved refusal preserved without analytics')
  const blocked=await context(390);await blocked.ctx.route('**/assets/*.js',r=>r.abort());await blocked.page.goto(base+'/');assert.equal(norm(await blocked.page.locator('h1').innerText()),heading);assert.equal(await blocked.page.locator('[data-prerender]').count(),1);await blocked.ctx.close()
  console.log('PASS '+(++passed)+': public content remains visible when app JS cannot load')
  console.log('RESULT: '+passed+' SEO browser checks passed ('+engine+')')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)})
