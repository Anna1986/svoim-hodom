/* Only synthetic local data. Every backend and analytics request is intercepted. */
const {chromium,webkit,devices}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const base=process.env.ROUTE_URL||'http://127.0.0.1:4181'
const screenshots=process.env.ROUTE_SCREENSHOTS||'/workspace/work/route2-screenshots'
const labels=['Мои поездки','Куда поехать','Календарь','Профиль']
const widths=[320,375,390,768,1024,1440]
let passed=0
;(async()=>{
 const engine=process.env.ROUTE_ENGINE||'chromium'
 const browser=await(engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{executablePath:process.env.WEBKIT_EXECUTABLE_PATH}:{executablePath:'/usr/bin/chromium',args:['--no-sandbox']})
 await fs.mkdir(screenshots,{recursive:true})
 async function setup(width,consent='denied'){
  const context=await browser.newContext({...(engine==='webkit'?devices['iPhone 13']:{}),viewport:{width,height:900}})
  const packets=[],errors=[]
  await context.addInitScript(consent=>{if(window!==top)return;if(consent)localStorage.setItem('analytics:consent:v1',consent);if('serviceWorker' in navigator)Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>undefined})},consent)
  await context.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**',r=>r.fulfill({contentType:'application/json',body:'[]'}))
  await context.route(/https:\/\/[^/]*yandex\.(ru|com|net)\//,r=>{packets.push(r.request().url());return r.abort()})
  const page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)))
  await page.goto(base+'/');await page.locator('[data-prerender]').waitFor({state:'detached'});await page.locator('.welcome').waitFor();await page.evaluate(()=>document.fonts.ready)
  return {context,page,packets,errors}
 }
 try{
  for(const width of widths){
   const s=await setup(width);const p=s.page
   assert.equal((await p.locator('h1').innerText()).replace(/\s+/g,' '),'Билеты, отели и маршрут. Всё путешествие в одном месте.')
   const photo=p.locator('.home-panorama');await photo.evaluate(img=>img.decode())
   assert.equal(await photo.getAttribute('src'),'./images/shanghai-pencil.webp')
   assert.equal(await p.getByRole('heading',{name:'Шанхай',exact:true}).count(),1)
   assert.equal(await p.locator('.home-pass header p').innerText(),'5 дней')
   assert.equal(await p.locator('.route-nav').count(),0)
   assert.equal(await p.locator('.home-menu-button').isVisible(),width<768)
   if(width<768)await p.locator('.home-menu-button').click()
   assert.deepEqual(await p.locator('.home-links > *').allInnerTexts(),['Возможности','Примеры маршрутов','Куда поехать'])
   if(width<768)await p.locator('.home-menu-button').click()
   assert.equal(/\p{Extended_Pictographic}/u.test(await p.locator('.welcome').innerText()),false)
   assert.equal(await p.locator('img[src*=route-day]').count(),0)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   assert.equal(await p.evaluate(()=>document.fonts.check('16px Onest','Путешествие')),true)
   for(const selector of ['.welcome-cta','.home-actions .btn-soft']){
    const css=await p.locator(selector).evaluate(n=>{const s=getComputedStyle(n);return{bg:s.backgroundImage,border:s.borderTopWidth,shadow:s.boxShadow}})
    assert.equal(css.bg,'none');assert.equal(css.shadow,'none');assert.ok(parseFloat(css.border)<=1)
   }
   assert.equal(await p.locator('.welcome .btn-primary').count(),2)
   const primary=await p.locator('.welcome-cta').evaluate(n=>getComputedStyle(n).backgroundColor);assert.equal(primary,'rgb(33, 75, 196)')
   await p.screenshot({path:screenshots+'/'+engine+'-'+width+'.png',fullPage:true})
   if(width===390||width===1440){
    await p.screenshot({path:screenshots+'/'+engine+'-'+width+'-viewport.png'})
   }
   await p.locator('.home-login').click();await p.locator('.route-nav').waitFor()
   assert.deepEqual(await p.locator('.route-nav-label').allTextContents(),labels)
   assert.equal(await p.locator('.route-nav-item[aria-current=page]').count(),1)
   if(width<768){
    const geometry=await p.locator('.route-nav-item').evaluateAll(nodes=>nodes.map(n=>{const box=n.getBoundingClientRect(),icon=n.querySelector('.route-nav-icon').getBoundingClientRect(),label=n.querySelector('.route-nav-label').getBoundingClientRect();return {width:box.width,height:box.height,delta:Math.abs(icon.x+icon.width/2-label.x-label.width/2),y:label.y,iconWidth:icon.width,iconHeight:icon.height}}))
    for(const g of geometry){assert.ok(Math.abs(g.width-width/4)<1);assert.ok(g.height>=44);assert.ok(g.delta<.6);assert.equal(g.iconWidth,24);assert.equal(g.iconHeight,24);assert.ok(Math.abs(g.y-geometry[0].y)<.6)}
   }else{assert.equal(await p.locator('.route-nav').evaluate(n=>getComputedStyle(n).position),'sticky');assert.ok(await p.locator('.route-nav-label').first().evaluate(n=>parseFloat(getComputedStyle(n).fontSize)>=16))}
   if(width===390||width===1440){
    await p.locator('.route-nav').screenshot({path:screenshots+'/'+engine+'-'+width+(width<768?'-mobile-navigation.png':'-sidebar.png')})
   }
   await p.locator('[data-nav=calendar]').click();await p.getByRole('heading',{name:'Календарь',exact:true}).waitFor();await p.getByRole('heading',{name:'Пока нет поездок',exact:true}).waitFor();assert.equal(await p.locator('[data-nav=calendar]').getAttribute('aria-current'),'page')
   assert.equal(await p.locator('meta[name=robots]').getAttribute('content'),'noindex, nofollow')
   await p.locator('[data-nav=profile]').click();await p.getByRole('button',{name:'Регистрация',exact:true}).waitFor()
   assert.equal(await p.locator('[data-nav=profile]').getAttribute('aria-current'),'page')
   assert.equal(s.packets.length,0);assert.deepEqual(s.errors,[])
   await s.context.close();console.log('PASS '+(++passed)+': '+engine+' '+width+'px typography, nav alignment, calendar/profile, no overflow/errors/analytics')
  }
  const s=await setup(390);const p=s.page
  await p.keyboard.press('Tab');assert.equal(await p.locator('.route-skip').evaluate(n=>n===document.activeElement),true)
  const outline=await p.locator('.route-skip').evaluate(n=>getComputedStyle(n).outlineWidth);assert.ok(parseFloat(outline)>=2)
  await p.keyboard.press('Enter');assert.equal(await p.locator('#main-content').evaluate(n=>n===document.activeElement),true)
  await p.emulateMedia({reducedMotion:'reduce'});assert.ok((await p.locator('.welcome-cta').evaluate(n=>getComputedStyle(n).transitionDuration)).split(',').every(t=>parseFloat(t)===0))
  console.log('PASS '+(++passed)+': visible keyboard focus, skip-to-content and reduced motion')
  await p.locator('.welcome-cta').click();await p.getByLabel('Название').fill('Тест Маршрут 2.0');await p.getByRole('button',{name:'Создать поездку',exact:true}).click();await p.waitForURL(u=>/^#\/trips\/[^/]+$/.test(u.hash)&&u.hash!=='#/trips/new');const tripHash=new URL(p.url()).hash
  await p.goto(base+'/'+tripHash+'/edit');await p.getByLabel('Название').fill('Маршрут 2.0 — изменён');await p.getByRole('button',{name:'Сохранить',exact:true}).click();await p.getByRole('heading',{name:'Маршрут 2.0 — изменён',exact:true}).waitFor()
  await p.getByRole('link',{name:'Взять с собой',exact:true}).click();await p.getByLabel('Название вещи').fill('Дождевик');await p.getByRole('button',{name:'Добавить',exact:true}).click();await p.getByRole('checkbox',{name:'Дождевик',exact:true}).click();await p.getByText('Собрано 1 из 1',{exact:true}).waitFor()
  await p.locator('[data-nav=calendar]').click();await p.getByRole('heading',{name:'Пока нет дат для календаря',exact:true}).waitFor();assert.ok(p.url().includes('view=calendar'))
  console.log('PASS '+(++passed)+': create/edit trip, packing list, contextual existing calendar')
  await p.goto(base+'/'+tripHash);await p.locator('.cabinet-actions summary').click();p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'В корзину',exact:true}).click();await p.waitForURL(u=>u.hash==='#/trips');await p.goto(base+'/#/settings/trash');await p.getByRole('button',{name:'Восстановить',exact:true}).click();await p.getByText('Корзина пуста.',{exact:true}).waitFor()
  await p.locator('[data-nav=calendar]').click();await p.getByRole('link',{name:/Маршрут 2.0 — изменён/}).click();assert.ok(p.url().includes('view=calendar'))
  assert.deepEqual(s.errors,[]);await s.context.close()
  console.log('PASS '+(++passed)+': reversible trash/restore and choosing the restored trip calendar')
  console.log('RESULT: '+passed+' Route 2.0 browser checks passed ('+engine+')')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)})
