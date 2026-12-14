/* All auth and API calls are intercepted. No real accounts or trips are changed.
 * Run with PROFILE_URL=http://127.0.0.1:5173 node tests/profiles.browser.cjs.
 */
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const base = process.env.PROFILE_URL || 'http://127.0.0.1:5173'
const uid = '20000000-0000-0000-0000-000000000001'
const guest = '20000000-0000-0000-0000-000000000002'
const initialUser = name => ({ id: uid, email: 'private-email@example.test', aud: 'authenticated', role: 'authenticated', user_metadata: { name }, created_at: '2026-01-01T00:00:00Z' })
const session = user => {
 const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url')
 return { access_token: enc({ alg:'HS256',typ:'JWT' })+'.'+enc({ sub:uid,exp:4102444800,role:'authenticated' })+'.fixture', refresh_token:'fixture-only', token_type:'bearer', expires_at:4102444800, expires_in:3600, user }
}
let passed = 0
const check = async (label, fn) => { await fn(); console.log(`PASS ${++passed}: ${label}`) }
;(async () => {
 const browser = await chromium.launch({ executablePath:'/usr/bin/chromium', args:['--no-sandbox'] })
 try {
  async function setup(name = null) {
   const context = await browser.newContext({ viewport:{ width:390, height:844 } })
   let user = initialUser(name || ''), storedName = name || '', signup = null
   const calls = []
   if (name !== null) await context.addInitScript(({token,uid}) => {
    localStorage.setItem('sb-zemjsdirnhhqnlzyltrv-auth-token',JSON.stringify(token))
    localStorage.setItem('sync:seeded:'+uid,'1')
   }, {token:session(user),uid})
   await context.route('https://zemjsdirnhhqnlzyltrv.supabase.co/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname; calls.push(path)
    let body = []
    if (path.endsWith('/profiles')) {
     if (req.method() === 'PATCH') storedName = req.postDataJSON().name
     body = { name: storedName }
    }
    if (path.endsWith('/auth/v1/signup')) { signup = req.postDataJSON(); body = { ...user, identities:[{id:uid}] } }
    if (path.endsWith('/auth/v1/token')) body = session(user)
    if (path.endsWith('/auth/v1/user')) {
     if (req.method() === 'PUT') user = {...user,user_metadata:req.postDataJSON().data}
     body = user
    }
    if (path.endsWith('/rpc/trip_people')) body = [{user_id:uid,name:storedName,role:'owner'},{user_id:guest,name:'',role:'viewer'}]
    if (path.endsWith('/trip_invites')) body = [{ token:'fixture-invite' }]
    if (path.endsWith('/rpc/invite_info')) body = {trip_id:'profile-trip',role:'viewer',title:'Тестовая поездка',owner_name:'Анна',own:false,joined:false}
    if (path.endsWith('/rpc/join_trip')) body = 'profile-trip'
    await route.fulfill({ contentType:'application/json',body:JSON.stringify(body) })
   })
   const page = await context.newPage(), errors=[]; page.setDefaultTimeout(10000); page.on('pageerror', e => errors.push(e.message))
   await page.goto(base+'/#/settings'); await page.getByRole('heading').first().waitFor()
   return { context,page,calls,errors,get signup(){return signup},get name(){return storedName}, rename(value){storedName=value} }
  }
  const registration = await setup(); const r=registration.page
  await r.getByRole('button',{name:'Регистрация',exact:true}).click()
  await r.getByLabel('Почта',{exact:true}).fill('new@example.test')
  await r.getByLabel(/Пароль/).fill('TravelSafe12345')
  await check('registration requires a trimmed nonempty name',async()=>{
   await r.getByRole('button',{name:'Создать аккаунт'}).click()
   await r.getByText('Введите имя или никнейм от 1 до 50 символов',{exact:true}).waitFor()
   assert.equal(registration.signup,null)
  })
  await check('registration sends name to Supabase signup metadata',async()=>{
   await r.getByLabel('Имя или никнейм',{exact:true}).fill('  Анна  ')
   await r.getByRole('button',{name:'Создать аккаунт'}).click()
   await r.getByText(/Мы отправили письмо/).waitFor()
   assert.equal(registration.signup.data.name,'Анна')
  })
  await registration.context.close()
  const old=await setup(''), p=old.page
  await check('existing unnamed account receives dismissible prompt and keeps trips accessible',async()=>{
   await p.getByRole('region',{name:'Заполнить имя'}).waitFor()
   await p.getByRole('button',{name:'Позже',exact:true}).click()
   await p.goto(base+'/#/trips')
   await p.getByRole('heading').first().waitFor()
   assert.equal(await p.getByRole('region',{name:'Заполнить имя'}).count(),0)
   assert.equal(old.calls.some(x=>x.endsWith('/profiles')),true)
  })
  await check('profile editing saves canonical name and avatar',async()=>{
   await p.goto(base+'/#/settings')
   await p.getByRole('button',{name:'Указать имя',exact:true}).click()
   await p.getByLabel('Имя или никнейм',{exact:true}).fill('Мария')
   await p.getByRole('button',{name:'Сохранить',exact:true}).click()
   await p.getByRole('button',{name:'Изменить имя',exact:true}).waitFor()
   assert.equal(old.name,'Мария')
   assert.equal(await p.locator('.profile-name').innerText(),'Мария')
   assert.equal(await p.locator('.profile-head .avatar').innerText(),'М')
  })
  await check('offline name editing explains connection requirement',async()=>{
   await old.context.setOffline(true)
   await p.getByRole('button',{name:'Изменить имя',exact:true}).click()
   await p.getByLabel('Имя или никнейм',{exact:true}).fill('Новое имя')
   await p.getByRole('button',{name:'Сохранить',exact:true}).click()
   await p.getByText('Чтобы сохранить имя, подключитесь к интернету').waitFor()
   assert.equal(old.name,'Мария')
   await old.context.setOffline(false)
   await p.getByRole('button',{name:'Отмена',exact:true}).click()
  })
  // Synthetic trip, stored only in this isolated browser context.
  await p.evaluate(async()=>await new Promise((resolve,reject)=>{
   const req=indexedDB.open('travel'); req.onerror=()=>reject(req.error); req.onsuccess=()=>{
    const db=req.result,tx=db.transaction('trips','readwrite');tx.objectStore('trips').put({id:'profile-trip',title:'Тестовая поездка',destination:'Самара',startDate:'2026-12-10',endDate:'2026-12-15',notes:'',createdAt:1,updatedAt:1});tx.oncomplete=()=>{db.close();resolve()}
   }
  }))
  await check('roster shows organiser, participant, initials, fallback and active invitation status',async()=>{
   await p.goto(base+'/#/trips/profile-trip')
   await p.getByRole('button',{name:'Попутчики',exact:true}).click()
   const dialog=p.getByRole('dialog',{name:'Участники поездки'})
   await dialog.getByText('Мария (вы)',{exact:true}).waitFor()
   await dialog.getByText('Организатор',{exact:true}).waitFor()
   await dialog.getByText('Попутчик',{exact:true}).waitFor()
   await dialog.getByText('Участник · только смотрит',{exact:true}).waitFor()
   await dialog.getByText(/Приглашение по ссылке активно/).waitFor()
   assert.equal((await dialog.innerText()).includes('private-email'),false)
   assert.deepEqual(await dialog.locator('.person-avatar').allTextContents(),['М','П'])
  })
  await fs.mkdir('/workspace/work/profiles-screenshots',{recursive:true})
  for(const width of [320,390,430]) await check(`mobile roster fits ${width}px`,async()=>{
   await p.setViewportSize({width,height:844})
   await p.screenshot({path:`/workspace/work/profiles-screenshots/participants-${width}.png`});
   const overflow=await p.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).map(el=>({tag:el.tagName,cls:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right})).slice(0,15));
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),JSON.stringify(overflow))
   assert.ok(await p.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
   await p.screenshot({path:`/workspace/work/profiles-screenshots/participants-${width}.png`})
  })
  await check('open roster refreshes names changed elsewhere on focus',async()=>{
   old.rename('Анна')
   await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
   await p.getByRole('dialog').getByText('Анна (вы)',{exact:true}).waitFor()
   assert.equal(await p.getByRole('dialog').locator('.person-avatar').first().innerText(),'А')
  })
  await p.getByRole('button',{name:'Закрыть',exact:true}).click()
  await check('invitation acceptance keeps current auth flow',async()=>{
   await p.goto(base+'/#/join/fixture-invite')
   await p.getByRole('button',{name:'Присоединиться',exact:true}).click()
   await p.waitForURL('**/#/trips/profile-trip')
   assert.ok(old.calls.some(path=>path.endsWith('/rpc/join_trip')))
  })
  assert.deepEqual(old.errors,[])
  await old.context.close()
  const login=await setup();
  await check('previous user can log in without name field',async()=>{
   await login.page.getByLabel('Почта',{exact:true}).fill('existing@example.test')
   await login.page.getByLabel('Пароль',{exact:true}).fill('TravelSafe12345')
   await login.page.getByRole('button',{name:'Войти',exact:true}).click()
   await login.page.getByRole('region',{name:'Заполнить имя'}).waitFor()
  })
  await check('missing-name suggestion saves name without leaving the screen',async()=>{
   await login.page.getByLabel('Имя или никнейм для попутчиков',{exact:true}).fill('Саша')
   await login.page.getByRole('button',{name:'Сохранить имя',exact:true}).click()
   await login.page.getByRole('region',{name:'Заполнить имя'}).waitFor({state:'detached'})
   assert.equal(login.name,'Саша')
  })
  await login.context.close()
  console.log(`PASS: ${passed} browser checks`)
 } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exit(1)})
