/* Synthetic, isolated browser checks. Run against npm run preview or npm run dev.
 * Uses an environment-provided Playwright; no runtime app dependency is added.
 */
const { chromium,webkit,devices } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const base = process.env.MY_DAY_URL || 'http://127.0.0.1:4173'
const screenshots = process.env.SCREENSHOT_DIR || path.resolve('work/my-day-v2')
const owner = '10000000-0000-0000-0000-000000000001'
const viewer = '10000000-0000-0000-0000-000000000002'
const today = '2026-12-02'
const trip = { id: 'day-v2', title: 'Зимняя Самара · тестовая поездка', destination: 'Самара', startDate: '2026-12-01', endDate: '2026-12-07', timeZone: 'Europe/Moscow', notes: '', createdAt: 1, updatedAt: 1 }
const item = (id, fields = {}) => ({ id, tripId: trip.id, category: 'voucher', eventType: 'tour', title: id, place: 'ул. Фрунзе, 155, Самара', placeTo: '', placeLL: [53.2, 50.1], startDate: today, startTime: '10:30', endDate: '', endTime: '11:30', bookingRef: '', link: '', notes: '', createdAt: 1, updatedAt: 1, ...fields })
const items = [
 item('flight', { category: 'flight', title: 'Утренний перелёт', startTime: '08:00', endTime: '09:00', timeZone: 'Europe/Moscow', endTimeZone: 'Europe/Moscow' }),
 item('tour', { title: 'Прогулка по старой Самаре' }),
 item('museum', { title: 'Художественный музей', eventType: 'museum', startTime: '11:00', endTime: '12:00' }),
 item('hotel', { category: 'hotel', title: 'Гостиница у набережной', startDate: '2026-12-01', endDate: '2026-12-03', startTime: '14:00', endTime: '12:00' }),
 item('car', { category: 'car', title: 'Арендованный автомобиль', startTime: '09:15', endDate: '2026-12-04', endTime: '10:00', placeTo: 'Пункт возврата', placeToLL: [53.3, 50.2] }),
 item('walk', { category: 'route', title: 'Прогулка по набережной', startTime: '', endTime: '' }),
 item('later', { title: 'Вечерний театр', eventType: 'theatre', startTime: '18:00', endTime: '20:00' }),
 item('undated', { title: 'Идея без даты', startDate: '', startTime: '', endTime: '' }),
]
let passed = 0
const check = async (label, fn) => { await fn(); passed++; console.log(`PASS ${passed}: ${label}`) }
async function seed(page, tripRows, itemRows, attachments = []) {
 await page.evaluate(async ({ tripRows, itemRows, attachments }) => {
  await new Promise((resolve, reject) => {
   const request = indexedDB.open('travel')
   request.onerror = () => reject(request.error)
   request.onsuccess = () => {
    const db = request.result, tx = db.transaction(['trips', 'items', 'attachments'], 'readwrite')
    tripRows.forEach(row => tx.objectStore('trips').put(row))
    itemRows.forEach(row => tx.objectStore('items').put(row))
    attachments.forEach(row => tx.objectStore('attachments').put({ ...row, blob: new Blob([row.body || ''], { type: row.mime }) }))
    tx.oncomplete = () => { db.close(); resolve() }; tx.onerror = () => reject(tx.error)
   }
  })
 }, { tripRows, itemRows, attachments })
}
async function snapshot(page) {
 return page.evaluate(async () => new Promise((resolve, reject) => {
  const r = indexedDB.open('travel'); r.onerror = () => reject(r.error)
  r.onsuccess = () => { const db = r.result, t = db.transaction(['trips', 'items'], 'readonly'), a = t.objectStore('trips').getAll(), b = t.objectStore('items').getAll(); t.oncomplete = () => { resolve(JSON.stringify([a.result, b.result])); db.close() } }
 }))
}
;(async () => {
 await fs.mkdir(screenshots, { recursive: true })
 const engine=process.env.MY_DAY_ENGINE||'chromium'
 const browser = await (engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{executablePath:process.env.WEBKIT_EXECUTABLE_PATH}:{ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] })
 let mainPage
 try {
  async function context(role = 'owner') {
   const c = await browser.newContext({ ...(engine==='webkit'?devices['iPhone 13']:{}),viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Moscow', locale: 'ru-RU', acceptDownloads: true })
   const uid = role === 'viewer' ? viewer : owner
   await c.addInitScript(({ uid, owner, role, engine }) => {
    if(engine==='webkit'&&'serviceWorker'in navigator)Object.defineProperty(navigator.serviceWorker,'register',{value:async()=>undefined})
    const encode = v => btoa(JSON.stringify(v))
    localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token', JSON.stringify({ access_token: encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: uid, exp: 4102444800, role: 'authenticated' }) + '.test-signature', refresh_token: 'fixture-only', expires_at: 4102444800, expires_in: 3600, token_type: 'bearer', user: { id: uid, email: 'fixture@example.test', aud: 'authenticated', role: 'authenticated', user_metadata: { name: 'Тестовый пользователь' }, created_at: '2026-01-01T00:00:00Z' } }))
    localStorage.setItem('analytics:consent:v1','denied');localStorage.setItem('sync:seeded:' + uid, '1')
    if (role === 'viewer') localStorage.setItem('sync:shared:' + uid, JSON.stringify({ 'day-v2': { owner, role: 'viewer' } }))
   }, { uid, owner, role, engine })
   const calls = []
   await c.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**', route => {
    const p = new URL(route.request().url()).pathname; calls.push(p)
    let data = []
    if(p.endsWith('/user'))data={id:uid,email:'fixture@example.test',aud:'authenticated',role:'authenticated',user_metadata:{name:'Тестовый пользователь'},created_at:'2026-01-01T00:00:00Z'}
    if(p.endsWith('/profiles'))data=[{user_id:uid,name:'Тестовый пользователь'}]
    if (p.endsWith('/trip_members') && role === 'viewer') data = [{ owner_id: owner, trip_id: trip.id, role: 'viewer' }]
    if (p.endsWith('/rpc/event_people')) data = [{ user_id: viewer, name: 'Гость 1', scope: 'event', role: 'viewer' }, { user_id: 'other', name: 'Гость 2', scope: 'event', role: 'viewer' }]
    return route.fulfill({headers:{'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS'},contentType:'application/json',body:JSON.stringify(data)})
   })
   const p = await c.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message))
   await p.clock.install({ time: new Date('2026-12-02T07:00:00Z') })
   await p.goto(base + '/#/trips'); await p.getByRole('heading').first().waitFor()
   return { c, p, calls, errors }
  }
  const main = await context(); const { c, p } = main; mainPage = p
  const stream = 'BT /F1 14 Tf 30 100 Td (Synthetic ticket) Tj ET\n'
  const objects = [
   '<</Type /Catalog /Pages 2 0 R>>',
   '<</Type /Pages /Kids [3 0 R] /Count 1>>',
   '<</Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources <</Font <</F1 5 0 R>>>>>>',
   `<</Length ${stream.length}>>\nstream\n${stream}endstream`,
   '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
  ]
  let pdf = '%PDF-1.4\n'; const offsets = [0]
  for (const [index, object] of objects.entries()) { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n` }
  const xref = pdf.length
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 6 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  await seed(p, [trip], items, engine==='webkit'?[]:[
   { id: 'tour-pdf', ownerType: 'item', ownerId: 'tour', name: 'Билет на прогулку.pdf', mime: 'application/pdf', size: pdf.length, body: pdf, createdAt: 1 },
   { id: 'museum-pdf', ownerType: 'item', ownerId: 'museum', name: 'Билет в музей.pdf', mime: 'application/pdf', size: pdf.length, body: pdf, createdAt: 1 },
   { id: 'museum-image', ownerType: 'item', ownerId: 'museum', name: 'Подтверждение.svg', mime: 'image/svg+xml', size: 60, body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', createdAt: 1 },
   { id: 'unavailable', ownerType: 'item', ownerId: 'later', name: 'Недоступный билет.pdf', mime: 'application/pdf', size: 100, body: '', createdAt: 1 },
  ])
  const before = await snapshot(p)
  await check('current day, trip name, weekday and day position', async () => {
   await p.goto(base + '/#/trips/day-v2/today')
   await p.getByRole('heading', { name: 'Мой день', exact: true }).waitFor()
   await p.getByRole('heading', { name: trip.title, exact: true }).waitFor()
   await p.getByText('День 2 из 7', { exact: true }).waitFor()
   await p.getByRole('button', { name: 'Среда, 2 декабря', exact: true }).waitFor()
  })
  const next = p.getByRole('region', { name: 'Ближайшее событие', exact: true })
  await check('next event, countdown, participants, route to saved coordinates', async () => {
   if(engine==='webkit')for(let attempt=0;attempt<24&&!await next.getByText(/Участников по приглашению: 2/).isVisible();attempt++)await p.clock.runFor(250)
   await next.getByRole('heading', { name: 'Прогулка по старой Самаре', exact: true }).waitFor()
   await next.getByText('Через 30 мин', { exact: true }).waitFor()
   await next.getByText(/Участников по приглашению: 2/).waitFor()
   const route = new URL(await next.getByRole('link', { name: 'Построить маршрут', exact: true }).getAttribute('href'))
   assert.equal(route.searchParams.get('rtext'), '~53.2,50.1')
  })
  await check('chronological events, separate no-time block, meaningful conflicts', async () => {
   const list = p.getByRole('region', { name: 'Хронологический план', exact: true })
   const titles = await list.locator('.event-title').allTextContents()
   assert.deepEqual(titles, ['Утренний перелёт', 'Арендованный автомобиль', 'Прогулка по старой Самаре', 'Художественный музей', 'Вечерний театр'])
   await p.getByRole('region', { name: 'События без времени', exact: true }).getByText('Прогулка по набережной').waitFor()
   await p.getByLabel('Пересечения событий', { exact: true }).getByText('События пересекаются по времени', { exact: true }).waitFor()
   assert.equal(await list.getByText('Гостиница у набережной', { exact: true }).count(), 0)
   assert.equal(await p.locator('.fab').count(), 0)
  })
  await check('mobile viewports 320–430px without horizontal page overflow', async () => {
   for (const width of [320, 360, 375, 390, 430]) {
    await p.setViewportSize({ width, height: 844 })
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`)
    if ([320, 390, 430].includes(width)) await p.screenshot({ path: path.join(screenshots, `my-day-v2-${width}.jpg`), type: 'jpeg', quality: 72, fullPage: false })
   }
   await p.setViewportSize({ width: 390, height: 844 })
   await p.getByRole('region', { name: 'Хронологический план', exact: true }).scrollIntoViewIfNeeded()
   await p.screenshot({ path: path.join(screenshots, 'my-day-v2-plan-390.jpg'), type: 'jpeg', quality: 72, fullPage: false })
   await p.evaluate(() => window.scrollTo(0, 0))
  })
  await check('Route 2.0 day design, share dialog, accessible filled/empty pages at six widths',async()=>{
   await p.evaluate(()=>{Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.__sharedDay=data}});Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copiedDay=text}}})})
   const sharesBefore=main.calls.filter(path=>path.endsWith('/shares')).length
   await p.getByRole('button',{name:'Поделиться программой дня',exact:true}).click();const program=p.getByRole('dialog',{name:'Поделиться программой дня'});await program.waitFor();const text=await program.getByLabel('Предварительный просмотр').inputValue();assert.ok(text.startsWith('Программа дня · 02.12.2026'));for(const privateText of [trip.title,'Прогулка по старой Самаре','Фрунзе',owner,trip.id,'http','Билет на прогулку.pdf'])assert.equal(text.includes(privateText),false)
   if(process.env.DAY_AXE_FILE){await p.addScriptTag({path:process.env.DAY_AXE_FILE});const audit=await p.evaluate(()=>axe.run('.day-program-sheet',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(audit.violations.map(v=>v.id),[])}
   await program.getByRole('button',{name:'Скопировать текст',exact:true}).click();assert.equal(await p.evaluate(()=>window.__copiedDay),text);await program.getByRole('button',{name:'Отправить текст',exact:true}).click();assert.deepEqual(await p.evaluate(()=>Object.keys(window.__sharedDay)),['text']);assert.equal(await p.evaluate(()=>window.__sharedDay.text),text);assert.equal(main.calls.filter(path=>path.endsWith('/shares')).length,sharesBefore)
   await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('fixture blocked')}});await program.getByRole('button',{name:'Скопировать текст',exact:true}).click();await program.getByRole('status').getByText(/Текст выделен/).waitFor();await p.keyboard.press('Escape');await program.waitFor({state:'detached'});assert.equal(await p.getByRole('button',{name:'Поделиться программой дня',exact:true}).evaluate(e=>e===document.activeElement),true)
   await p.locator('.day-access-tools summary').click();await p.getByRole('button',{name:'Пригласить попутчика',exact:true}).click();const dialog=p.getByRole('dialog',{name:'Участники поездки'});await dialog.waitFor();await dialog.getByRole('button',{name:'Закрыть',exact:true}).click();await p.locator('.day-access-tools summary').click()
   assert.equal(await p.locator('.day-calendar-picker summary').innerText(),'02.12.2026');await p.locator('.day-calendar-picker summary').click();const calendar=p.getByRole('group',{name:'Календарь дней путешествия'});await calendar.getByRole('button',{name:'Суббота, 5 декабря',exact:true}).click();await p.locator('.day-calendar-picker summary').filter({hasText:'05.12.2026'}).waitFor();await p.getByRole('button',{name:'К сегодняшнему дню',exact:true}).click()

   await p.locator('.day-calendar-picker summary').filter({hasText:'02.12.2026'}).waitFor()
   assert.equal(await p.getByRole('link',{name:'Добавить событие',exact:true}).getAttribute('href'),'#/trips/day-v2/add?date=2026-12-02')
   await next.getByText('Продолжительность: 1 ч',{exact:true}).waitFor()
   const visual=await context();{const p=visual.p;await seed(p,[trip],items,engine==='webkit'?[]:[{id:'visual-ticket',ownerType:'item',ownerId:'tour',name:'Билет на прогулку.pdf',mime:'application/pdf',size:pdf.length,body:pdf,createdAt:1}]);await p.goto(base+'/#/trips/day-v2/today');await p.getByRole('region',{name:'Ближайшее событие'}).getByText('Продолжительность: 1 ч',{exact:true}).waitFor();
   for(const width of [320,375,390,768,1024,1440]){
    await p.setViewportSize({width,height:900});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    assert.equal(await p.locator('.day-entry .day-actions').filter({visible:true}).count(),0)
    if(width===390)assert.ok(await p.locator('.day-entry').evaluateAll(es=>es.every(e=>e.getBoundingClientRect().height<200)))
    await p.locator('.day-calendar-picker summary').click();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await p.keyboard.press('Escape')
    assert.ok(await p.locator('.day-entry .event-time').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize))>=22)
    assert.equal(await p.locator('.day-ribbon [aria-current="date"]').count(),1);assert.equal(await p.locator('.day-ribbon [aria-pressed="true"]').count(),1)
    for(const state of ['filled','empty']){
     if(state==='empty')await p.getByRole('button',{name:'Воскресенье, 6 декабря',exact:true}).click()
     if(state==='empty')await p.getByText('На выбранный день ничего не запланировано.',{exact:true}).waitFor()
     if(width===390||width===1440){
      if(process.env.DAY_AXE_FILE){await p.addScriptTag({path:process.env.DAY_AXE_FILE});const audit=await p.evaluate(()=>axe.run('.my-day',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(audit.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[])}
      await p.evaluate(()=>document.fonts.ready);await p.locator('h1').click();await p.clock.runFor(150);const height=await p.evaluate(()=>document.documentElement.scrollHeight);await p.setViewportSize({width,height});await p.clock.runFor(150);await p.screenshot({path:path.join(screenshots,`route3-${state}-${width}-full.png`),fullPage:true});await p.setViewportSize({width,height:900})
     }
     if(state==='empty')await p.getByRole('button',{name:'Среда, 2 декабря',exact:true}).click()
    }
   }
   await p.setViewportSize({width:390,height:844})};assert.deepEqual(visual.errors,[]);await visual.c.close()
  })
  await check('calendar selects distant trip days across year boundary and closes with Escape',async()=>{
   const sample=await context(),q=sample.p;await seed(q,[{...trip,id:'calendar-long',endDate:'2027-03-05'}],[]);await q.goto(base+'/#/trips/calendar-long/today');const picker=q.locator('.day-calendar-picker summary');await picker.waitFor();await picker.click();const calendar=q.getByRole('group',{name:'Календарь дней путешествия'});assert.equal(await calendar.getByRole('button',{name:'Предыдущий месяц',exact:true}).isDisabled(),true);for(let n=0;n<3;n++)await calendar.getByRole('button',{name:'Следующий месяц',exact:true}).click();await calendar.getByRole('button',{name:'Пятница, 5 марта',exact:true}).click();await picker.filter({hasText:'05.03.2027'}).waitFor();assert.ok(q.url().includes('date=2027-03-05'));assert.equal(await q.locator('.day-calendar-picker').getAttribute('open'),null);await q.getByRole('button',{name:'К сегодняшнему дню',exact:true}).click();await picker.filter({hasText:'02.12.2026'}).waitFor();await picker.click();await q.keyboard.press('Escape');assert.equal(await q.locator('.day-calendar-picker').getAttribute('open'),null);assert.equal(await picker.evaluate(e=>document.activeElement===e),true);assert.deepEqual(sample.errors,[]);await sample.c.close()
  })
  if(engine==='webkit'){assert.deepEqual(main.errors,[]);console.log(`RESULT: ${passed} WebKit layout scenarios passed; Blob/IndexedDB file regression is covered in Chromium, not this WPE runtime`);return}

  await check('one local attachment opens directly as a Blob PDF', async () => {
   const link = next.getByRole('link', { name: 'Открыть билет', exact: true })
   await p.waitForFunction(() => document.querySelector('.day-next a[href^="blob:"]'))
   const [popup] = await Promise.all([p.waitForEvent('popup'), link.click()])
   await popup.waitForURL('blob:**'); await popup.close()
  })
  await check('multiple files use a readonly chooser with local PDF/image links', async () => {
   await p.locator('.day-entry').filter({hasText:'Художественный музей'}).locator('summary').click()
   await p.getByRole('button', { name: 'Открыть билет · 2', exact: true }).click()
   const sheet = p.getByRole('dialog', { name: 'Билеты и файлы события' })
   await sheet.getByText('Билет в музей.pdf', { exact: true }).waitFor()
   await sheet.getByText('Подтверждение.svg', { exact: true }).waitFor()
   await p.waitForFunction(() => [...document.querySelectorAll('.day-file-sheet .att-name')].every(a => a.href.startsWith('blob:')))
   assert.equal(await sheet.getByText('Прикрепить файл', { exact: false }).count(), 0)
   await p.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' })
  })
  await check('unavailable file shows a clear error', async () => {
   await p.locator('.day-entry').filter({hasText:'Вечерний театр'}).locator('summary').click()
   await p.getByRole('region', { name: 'Хронологический план', exact: true }).getByRole('alert').getByText(/Файл недоступен/).waitFor()
  })
  await check('day switching, hotel check-in/out and no countdown on another day', async () => {
   await p.getByRole('button', { name: 'Вторник, 1 декабря', exact: true }).click()
   await p.getByRole('region', { name: 'Хронологический план', exact: true }).getByText('Заселение', { exact: true }).waitFor()
   assert.equal(await p.getByText(/^Через \d/).count(), 0)
   await p.getByRole('button', { name: 'Четверг, 3 декабря', exact: true }).click()
   await p.getByRole('region', { name: 'Хронологический план', exact: true }).getByText('Выезд', { exact: true }).waitFor()
   await p.getByRole('region', { name: 'Ближайшее событие' }).getByText('Первое событие дня', { exact: true }).waitFor()
   assert.equal(await p.getByText(/^Через \d/).count(), 0)
   await p.getByRole('button', { name: 'К сегодняшнему дню', exact: true }).click()
   await next.getByText('Через 30 мин', { exact: true }).waitFor()
  })
  await check('live countdown and current event update without reload', async () => {
   await p.clock.fastForward(60000)
   await next.getByText('Через 29 мин', { exact: true }).waitFor()
   await p.clock.fastForward(30 * 60000)
   await next.getByText('Сейчас', { exact: true }).waitFor()
   assert.equal(await p.locator('.day-entry-current').count(), 1)
  })
  await check('end of day never marks events completed', async () => {
   await p.clock.fastForward(11 * 3600000)
   assert.equal(await p.locator('.day-entry-current,.day-entry-upcoming').count(), 0)
   assert.equal(await p.getByText('Время уже прошло — это не отметка о выполнении.', { exact: true }).count(), 5)
   assert.equal(await snapshot(p), before, 'day display must not mutate trip or item records')
  })
  await check('future/past/undated/missing/trashed trips', async () => {
   const future = { ...trip, id: 'future', title: 'Будущая поездка', startDate: '2026-12-10', endDate: '2026-12-12' }
   const past = { ...trip, id: 'past', title: 'Прошедшая поездка', startDate: '2026-11-24', endDate: '2026-11-26' }
   const undated = { ...trip, id: 'undated', title: 'Без дат', startDate: '', endDate: '', timeZone: '' }
   const trashed = { ...trip, id: 'trashed', title: 'В корзине', trashedAt: 1 }
   const finished = { ...trip, id: 'finished', title: 'День закончен' }
   await seed(p, [future, past, undated, trashed, finished], [item('finished-event', { tripId: 'finished', startTime: '08:00', endTime: '09:00' })])
   await p.goto(base + '/#/trips/finished/today'); await p.getByText(/Все события с известным временем на сегодня уже прошли/).waitFor(); assert.equal(await p.getByRole('region', { name: 'Ближайшее событие' }).count(), 0)
   await p.goto(base + '/#/trips/future/today'); await p.getByRole('button', { name: 'Четверг, 10 декабря', exact: true }).waitFor()
   assert.equal(await p.getByRole('button', { name: 'Четверг, 10 декабря' }).getAttribute('aria-pressed'), 'true')
   await p.getByText('Поездка ещё не началась.', { exact: true }).waitFor()
   await p.goto(base + '/#/trips/past/today'); await p.getByText('День 3 из 3', { exact: true }).waitFor(); await p.getByText('Поездка завершена.', { exact: true }).waitFor()
   await p.goto(base + '/#/trips/undated/today'); await p.getByText(/Даты поездки не указаны/).waitFor(); await p.getByText('На выбранный день ничего не запланировано.', { exact: true }).waitFor()
   await p.goto(base + '/#/trips/trashed/today'); await p.getByText('Поездка в корзине.', { exact: true }).waitFor(); assert.equal(await p.locator('.day-next,.day-events').count(), 0)
   await p.goto(base + '/#/trips/missing/today'); await p.getByText('Поездка не найдена.', { exact: true }).waitFor()
  })
  await check('unknown timezone is explicitly shown without countdown/current claims', async () => {
   const unknown = { ...trip, id: 'unknown', title: 'Местное время', timeZone: '' }
   await seed(p, [unknown], [item('unknown-time', { tripId: 'unknown' })])
   await p.goto(base + '/#/trips/unknown/today'); await p.getByText(/Для точного отсчёта нужны время/).waitFor()
   assert.equal(await p.locator('.day-entry-current').count(), 0)
   assert.equal(await p.getByText(/^Через \d/).count(), 0)
  })
  await check('offline cold reload and local ticket opening', async () => {
   await p.goto(base + '/#/trips/day-v2/today?date=2026-12-02')
   await p.getByRole('heading', { name: 'Мой день', exact: true }).waitFor()
   if (base.includes(':4173')) {
    await p.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })) })
    await c.setOffline(true); await p.reload()
   } else { await c.setOffline(true); await p.getByRole('button', { name: 'Четверг, 3 декабря',exact:true }).click(); await p.getByRole('button', { name: 'Среда, 2 декабря',exact:true }).click() }
   await p.getByText(/Нет интернета\. План и сохранённые файлы доступны/).waitFor()
   await p.locator('.day-entry').filter({hasText:'Прогулка по старой Самаре'}).locator('summary').click()
   const ticket = p.getByRole('region', { name: 'Хронологический план', exact: true }).locator('li').filter({ hasText: 'Прогулка по старой Самаре' }).getByRole('link', { name: 'Открыть билет', exact: true })
   await p.waitForFunction(() => [...document.querySelectorAll('a[href^="blob:"]')].length > 0)
   const [popup] = await Promise.all([p.waitForEvent('popup'), ticket.click()]); await popup.waitForURL('blob:**'); await popup.close()
   await c.setOffline(false)
  })
  await check('explicit timezone edits preserve saved local ticket times', async () => {
   await p.goto(base + '/#/trips/day-v2/edit')
   await p.getByLabel('Часовой пояс поездки', { exact: true }).selectOption('Asia/Dubai')
   await p.getByRole('button', { name: 'Сохранить', exact: true }).click(); await p.waitForURL('**/#/trips/day-v2')
   await p.goto(base + '/#/items/flight/edit')
   await p.getByText('Часовые пояса для «Моего дня»', { exact: true }).click()
   await p.getByLabel('Часовой пояс начала', { exact: true }).selectOption('Asia/Tokyo')
   await p.getByLabel('Часовой пояс окончания', { exact: true }).selectOption('Europe/Paris')
   await p.getByRole('button', { name: 'Сохранить', exact: true }).click(); await p.waitForURL('**/#/items/flight')
   const records = JSON.parse(await snapshot(p)); const stored = records[1].find(i => i.id === 'flight')
   assert.equal(stored.startTime, '08:00'); assert.equal(stored.endTime, '09:00')
   assert.equal(stored.timeZone, 'Asia/Tokyo'); assert.equal(stored.endTimeZone, 'Europe/Paris')
  })
  await check('shared viewer sees local plan/files without owner-only participant calls or edit links', async () => {
   const shared = await context('viewer')
   await seed(shared.p, [{ ...trip, timeZone: '' }], items, [{ id: 'viewer-file', ownerType: 'item', ownerId: 'tour', name: 'Билет участника.pdf', mime: 'application/pdf', size: pdf.length, body: pdf, createdAt: 1 }])
   await shared.p.goto(base + '/#/trips/day-v2/today')
   await shared.p.getByRole('heading', { name: 'Мой день' }).waitFor()
   assert.equal(await shared.p.getByRole('link', { name: 'Указать часовой пояс' }).count(), 0)
   assert.equal(shared.calls.some(p => p.endsWith('/rpc/event_people')), false)
   await shared.p.locator('.day-entry').filter({hasText:'Прогулка по старой Самаре'}).locator('summary').click()
   await shared.p.getByRole('region', { name: 'Хронологический план', exact: true }).getByRole('link', { name: 'Открыть билет', exact: true }).waitFor()
   assert.equal(await shared.p.locator('.fab').count(), 0)
   assert.deepEqual(shared.errors, [])
   await shared.c.close()
  })
  await check('calendar, trip map, budget, participants and share dialogs remain available', async () => {
   await p.goto(base + '/#/trips/day-v2?tab=plan&view=calendar'); await p.locator('.cal-grid').first().waitFor()
   await p.goto(base + '/#/trips/day-v2?tab=plan&view=map'); await p.locator('.leaflet-container').waitFor()
   await p.goto(base + '/#/trips/day-v2/budget'); await p.getByRole('heading', { name: 'Бюджет', exact: true }).waitFor()
   await p.goto(base + '/#/trips/day-v2'); await p.getByRole('button', { name: 'Попутчики', exact: true }).click()
   await p.getByRole('dialog').waitFor(); await p.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
   await p.getByRole('button', { name: 'Пригласить попутчика', exact: true }).click(); await p.getByRole('dialog').waitFor()
   await p.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
  })
  await check('same-time events remain distinct; add, edit and confirmed delete use existing flows',async()=>{
   const sample=await context(),q=sample.p
   await seed(q,[trip],[item('same-a',{title:'Первое событие'}),item('same-b',{title:'Второе событие'}),item('no-time',{title:'Без часов',startTime:'',endTime:''})])
   await q.goto(base+'/#/trips/day-v2/today');const timeline=q.getByRole('region',{name:'Хронологический план',exact:true});await timeline.locator('.event-title').nth(1).waitFor();assert.deepEqual(await timeline.locator('.event-title').allTextContents(),['Первое событие','Второе событие']);assert.deepEqual(await timeline.locator('.event-time').allTextContents(),['10:3011:30','10:3011:30']);await q.getByRole('region',{name:'События без времени'}).getByText('Без часов',{exact:true}).waitFor()
   await q.getByRole('link',{name:'Добавить событие',exact:true}).click();await q.locator('a[href*="category=other"]').click();await q.getByLabel('Название *',{exact:true}).fill('Новая запись');await q.getByLabel('Дата',{exact:true}).fill(today);await q.getByRole('button',{name:'Сохранить',exact:true}).click();await q.getByRole('heading',{name:'Новая запись',exact:true}).waitFor()
   await q.getByRole('link',{name:'Редактировать',exact:true}).click();await q.getByLabel('Название *',{exact:true}).fill('Изменённая запись');await q.getByRole('button',{name:'Сохранить',exact:true}).click();await q.getByRole('heading',{name:'Изменённая запись',exact:true}).waitFor();q.once('dialog',d=>d.accept());await q.getByRole('button',{name:'Удалить',exact:true}).click();await q.waitForURL(u=>u.hash==='#/trips/day-v2');await q.goto(base+'/#/trips/day-v2/today');await q.getByRole('heading',{name:'Мой день',exact:true}).waitFor();assert.equal(await q.getByText('Изменённая запись',{exact:true}).count(),0);assert.deepEqual(sample.errors,[]);await sample.c.close()
  })
  assert.deepEqual(main.errors, [])
  console.log(`RESULT: ${passed} browser scenarios passed; screenshots: ${screenshots}`)
 } catch (e) {
  if (mainPage) { await mainPage.screenshot({ path: path.join(screenshots, 'failure.jpg'), type: 'jpeg' }).catch(() => {}); console.error('PAGE', await mainPage.locator('body').innerText().catch(() => 'unavailable')) }
  throw e
 } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
