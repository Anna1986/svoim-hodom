/* Run against a local vite.live.config.ts build. No request goes to the real origin. */
const assert = require('node:assert/strict')
const { chromium, webkit } = require('playwright')
const { mkdir } = require('node:fs/promises')
const { join } = require('node:path')
const site = 'https://svoimhodom.online'
const dist = process.env.HOME_BUILD || 'dist-yandex-live'
const output = process.env.HOME_SCREENSHOTS
const expected = [['Шанхай', 5], ['Санкт-Петербург', 3], ['Стамбул', 3], ['Казань', 2]]
const heading = 'Билеты, отели и маршрут. Всё путешествие в одном месте.'
const plain = text => text.replace(/\s+/g,' ').trim()

async function check(browser, engine, width) {
  const unexpected = []
  let maps = 0
  const context = await browser.newContext({
    serviceWorkers: 'block', viewport: {width, height: width < 600 ? 844 : 960},
    locale: 'ru-RU', hasTouch: width < 768, isMobile: width < 768,
  })
  try {
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url())
      if (url.origin !== site || req.method() !== 'GET' || url.search || url.pathname.startsWith('/v1/')) {
        unexpected.push(req.resourceType())
        return route.abort()
      }
      if (url.pathname.includes('/ExampleMap-')) maps++
      try {
        await route.fulfill({ path: join(dist, url.pathname === '/' ? 'index.html' : url.pathname) })
      } catch {
        unexpected.push('missing asset ' + url.pathname)
        await route.abort()
      }
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => unexpected.push(e.name))
    await page.goto(site)
    await page.locator('[data-prerender]').waitFor({state:'detached'})
    await page.evaluate(() => document.fonts.ready)
    const dialog = page.getByRole('dialog')
    const screenshot = async name => {
      if (!output || ![390,1440].includes(width)) return
      await page.mouse.move(0,0)
      await page.screenshot({path:join(output,engine+'-'+width+'-'+name+'.jpg'),quality:94,fullPage:name==='home'})
    }
    const fits = async () => assert.equal(await page.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('dialog[open],dialog button,.home-pass button')].every(e=>e.scrollWidth<=e.clientWidth+1)
    ),true)
    const storage = () => page.evaluate(async () => [
      JSON.stringify(localStorage),JSON.stringify(sessionStorage),await caches.keys(),
      indexedDB.databases ? (await indexedDB.databases()).map(x=>x.name).sort() : [],
    ])
    const before = await storage()
    assert.equal(plain(await page.locator('h1').innerText()),heading)
    assert.equal(await page.locator('h1 span').evaluate(e=>getComputedStyle(e).color),'rgb(33, 75, 196)')
    assert.doesNotMatch(await page.locator('body').innerText(),/заказать план|с ИИ|ИИ-планировщик|партнёр/i)
    assert.deepEqual(await page.locator('a').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.getAttribute('href')))].sort()),
      ['#/explore','#/settings','#/trips','#/trips/new','./images/ATTRIBUTION.txt'])
    assert.equal(await page.locator('a[href="#/trips/new"]').count(),2)
    assert.equal(await page.locator('iframe,.route-nav,.analytics-consent').count(),0)
    assert.equal(await page.locator('.home-navigation').evaluate(n=>n.offsetHeight<=88),true)
    await fits()
    await screenshot('home')
    const hat = () => page.locator('.home-mark').evaluate(e=>getComputedStyle(e,'::after').content)
    assert.notEqual(await hat(),'none')
    await page.locator('.public-home').evaluate(n=>n.removeAttribute('data-winter'))
    assert.equal(await hat(),'none')
    await page.locator('.public-home').evaluate(n=>n.setAttribute('data-winter','true'))
    for (const [label,id] of [['Возможности','benefits'],['Примеры маршрутов','examples']]) {
      if (width<768) await page.locator('.home-menu-button').click()
      await page.getByRole('button',{name:label,exact:true}).click()
      await page.waitForFunction(id=>document.activeElement.id===id && document.getElementById(id).getBoundingClientRect().top<innerHeight,id)
      assert.equal(page.url(),site+'/')
      await page.locator('.home-brand').click()
    }

    for (const [index,[city,count]] of expected.entries()) {
      const opener = index===0 ? page.locator('.home-actions button') : page.locator('.home-cards button').nth(index-1)
      await opener.click()
      await dialog.waitFor()
      assert.equal(await dialog.locator('h2').innerText(),city)
      await screenshot(['shanghai','petersburg','istanbul','kazan'][index])
      const days = dialog.locator('.example-days button')
      assert.equal(await days.count(),count)
      const titles = new Set()
      for(let d=0; d<count; d++){
        await days.nth(d).click()
        titles.add(await dialog.locator('h3').innerText())
        assert.ok(await dialog.locator('li time').count()>=3)
        await fits()
      }
      assert.equal(titles.size,count)
      if (index === 0) assert.equal(maps,0)
      await dialog.getByRole('button',{name:'Карта',exact:true}).click()
      await dialog.locator('.example-map').waitFor()
      assert.equal(maps,1)
      assert.equal(await dialog.locator('.example-sections button').count(),index===0?6:2)
      for(let d=0;d<count;d++){
        await days.nth(d).click()
        const pins=dialog.locator('.example-map button')
        const events=dialog.locator('.map-events button')
        const n=await events.count()
        assert.equal(await pins.count(),n)
        assert.ok(n>=3)
        assert.equal(await dialog.locator('h3').innerText(),'День '+(d+1)+'. '+[...titles][d])
        await fits()
        assert.ok(await pins.evaluateAll(nodes=>nodes.every((el,i)=>{
          const a=el.getBoundingClientRect()
          const box=el.parentElement.getBoundingClientRect()
          return a.left>=box.left&&a.right<=box.right&&a.top>=box.top&&a.bottom<=box.bottom&&
            nodes.slice(i+1).every(other=>{
              const b=other.getBoundingClientRect()
              return Math.hypot(a.left-b.left,a.top-b.top)>=a.width
            })
        })),city+' day '+(d+1))
        if(d===[2,1,1,0][index])await screenshot(['Shanghai','Petersburg','Istanbul','Kazan'][index]+'-map')
        for(let i=0;i<n;i++){
          await pins.nth(i).click()
          assert.equal(await events.nth(i).getAttribute('aria-pressed'),'true')
        }
        if(!index&&(d===0||d===4)){
          await dialog.getByText('Приблизить центр').click()
          assert.equal(await pins.count(),n-1)
          await events.nth(d===0?0:n-1).click()
          assert.equal(await pins.count(),n)
        }
      }
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'detached'})
    }
    for(const [label,pattern] of [['Билеты',/Шанхай → Москва/],['Проживание',/4 ночи/],['Маршрут по дням',/Первый вечер/],['Бюджет',/101 000/],['Список вещей',/2 из 6/]]){
      await page.locator('.home-pass').getByRole('button',{name:label,exact:true}).click()
      assert.match(plain(await dialog.innerText()),pattern)
      if(label==='Список вещей'){
        await dialog.getByRole('checkbox').last().check()
        assert.match(await dialog.innerText(),/3 из 6/)
      }
      await fits()
      await dialog.locator('.example-close').click()
      await dialog.waitFor({state:'detached'})
    }
    assert.deepEqual(await storage(),before)
    assert.deepEqual(unexpected,[])
    console.log('PASS',engine,width,'navigation, 4 previews, 13 days, all sections, no overflow, external traffic or storage changes')
  } finally { await context.close() }
}

;(async () => {
  if(output)await mkdir(output,{recursive:true})
  for(const [engine,browserType,executablePath] of [['chromium',chromium,process.env.CHROMIUM_PATH],['webkit',webkit,process.env.WEBKIT_EXECUTABLE_PATH]]){
    const browser = await browserType.launch({executablePath})
    try { for(const width of [320,375,390,768,1024,1440])await check(browser,engine,width) }
    finally { await browser.close() }
  }
})().catch(err=>{console.error(err);process.exitCode=1})
