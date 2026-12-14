/* Optional real local Auth/PostgREST regression. Never targets production. */
const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{createClient}=require('@supabase/supabase-js')
const base=process.env.RELEASE_QA_URL,accountsPath=process.env.RELEASE_QA_ACCOUNTS,keyPath=process.env.RELEASE_QA_KEYS
assert.equal(base,'http://127.0.0.1:3000','Run only against the isolated QA gateway')
assert.ok(accountsPath&&keyPath,'Private synthetic-account configuration required')
const accounts=JSON.parse(fs.readFileSync(accountsPath)),anon=JSON.parse(fs.readFileSync(keyPath)).anon
const make=()=>createClient(base+'/api',anon,{auth:{persistSession:false,autoRefreshToken:false}})
function data(r){if(r.error)throw Error(r.error.message);return r.data}
;(async()=>{
 const owner=make(),stranger=make();data(await owner.auth.signInWithPassword(accounts.owner));data(await stranger.auth.signInWithPassword(accounts.stranger))
 const id='qa-identity-'+crypto.randomUUID(),trip={id,title:'QA · изоляция аккаунтов',destination:'Рим',startDate:'2030-05-01',endDate:'2030-05-07',notes:'SYNTHETIC ONLY',budgetLimit:{amountMinor:100000,currency:'EUR'},packingList:[{id:'p1',name:'Тестовый зарядник',packed:false}],createdAt:Date.now(),updatedAt:Date.now()}
 data(await owner.from('records').insert({id,user_id:accounts.owner.id,kind:'trip',trip_id:id,data:trip,updated_at:Date.now()}))
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox']})
 try{
  const c=await browser.newContext({serviceWorkers:'block'});await c.addInitScript(()=>localStorage.setItem('analytics:consent:v1','denied'));const p=await c.newPage();await p.goto(base+'/#/settings')
  async function login(role){await p.getByLabel('Почта',{exact:true}).fill(accounts[role].email);await p.getByLabel('Пароль',{exact:true}).fill(accounts[role].password);await p.getByRole('button',{name:'Войти',exact:true}).click()}
  await login('owner');await p.getByRole('button',{name:'Выйти',exact:true}).waitFor();await p.getByRole('button',{name:'Синхронизировать',exact:true}).click();await p.locator('.profile-sync .sync-line.sync-ok').waitFor()
  await p.waitForFunction(id=>new Promise(resolve=>{const r=indexedDB.open('travel');r.onsuccess=()=>{const q=r.result.transaction('trips').objectStore('trips').get(id);q.onsuccess=()=>{r.result.close();resolve(!!q.result)}}}),id)
  p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Выйти',exact:true}).click();await login('stranger');await p.getByText('Чтобы не смешать локальные данные разных аккаунтов,',{exact:false}).first().waitFor();await p.getByRole('button',{name:'Войти',exact:true}).waitFor();await p.waitForTimeout(1000)
  assert.equal(data(await stranger.from('records').select('id').eq('id',id)).length,0);console.log('PASS: second identity rejected, no automatic copy through actual REST/RLS')
  const local=await p.evaluate(id=>new Promise(resolve=>{const r=indexedDB.open('travel');r.onsuccess=()=>{const q=r.result.transaction('trips').objectStore('trips').get(id);q.onsuccess=()=>{r.result.close();resolve(q.result)}}}),id);assert.deepEqual(local.budgetLimit,trip.budgetLimit);assert.deepEqual(local.packingList,trip.packingList);assert.equal(local.notes,trip.notes);console.log('PASS: local travel data retained, no destructive cleanup')
  await login('owner');await p.getByRole('button',{name:'Выйти',exact:true}).waitFor();await p.getByRole('button',{name:'Синхронизировать',exact:true}).click();await p.locator('.profile-sync .sync-line.sync-ok').waitFor();assert.equal(data(await owner.from('records').select('id').eq('id',id)).length,1);console.log('PASS: original owner can return and sync normally')
 }finally{await browser.close();await owner.auth.signOut();await stranger.auth.signOut()}
 console.log('RESULT: 3 real isolated account-boundary checks passed')
})().catch(e=>{console.error(e.message);process.exit(1)})
