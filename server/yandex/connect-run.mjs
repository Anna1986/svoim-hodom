import {execFileSync} from 'node:child_process'
import {readFileSync,existsSync,mkdirSync,writeFileSync,renameSync,openSync,closeSync,unlinkSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {homedir} from 'node:os'
import {ydbStore} from './store.mjs'
import {candidateStore} from './candidate.mjs'
import {connect,name,verifyPins,checkRole,ready} from './connect.mjs'
import {apiClient,ensure,hash,Stop} from './windows/cloud.mjs'

let stage='kit'
const log=value=>{stage=value;console.log('SH43',value)}
const root=dirname(process.argv[1])
const read=path=>readFileSync(join(root,path))
const placeholder='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net'
function site(files,origin,write){
  const out=join(root,'dist-yandex-live')
  for(const key of Object.keys(files)){
    if(!key.startsWith('site/'))continue
    let bytes=read(key)
    ensure(hash(bytes)===files[key],'CHECKSUM')
    if(key==='site/index.html'){
      const html=bytes.toString()
      ensure(html.split(placeholder).length===3,'TEMPLATE')
      bytes=Buffer.from(html.replaceAll(placeholder,origin))
    }
    if(write){
      const path=join(out,key.slice(5))
      mkdirSync(dirname(path),{recursive:true})
      if(existsSync(path))ensure(readFileSync(path).equals(bytes),'OUTPUT_CHANGED')
      else writeFileSync(path,bytes,{flag:'wx'})
    }
  }
}
async function main(){
  const [, ,mode,arg]=process.argv
  const linux=process.platform==='linux'
  const cli=linux?'yc':arg
  const expected=linux?arg:process.env.SH43_SNAPSHOT
  ensure(!process.env.NODE_OPTIONS&&!process.env.NODE_DEBUG&&!process.env.DEBUG&&process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0','UNSAFE_ENV')
  ensure(Number(process.versions.node.split('.')[0])>=24,'NODE_24_REQUIRED')
  const embedded=typeof EMBED_API==='string'
  const manifest=embedded?null:read('checksums.json')
  ensure(embedded||hash(manifest)===MANIFEST_HASH,'KIT_CHANGED')
  const files=embedded?{}:JSON.parse(manifest)
  const api=embedded?Buffer.from(EMBED_API,'base64'):read('api.zip')
  ensure(hash(api)===(embedded?MANIFEST_HASH:files['api.zip']),'API_CHECKSUM')
  site(files,'https://offline.apigw.yandexcloud.net',false)
  if(mode==='Offline'){log('OFFLINE_OK');return}
  ensure(['PrepareApi','EnableApi'].includes(mode)&&(linux||process.platform==='win32')&&cli,'MODE')
  function yc(...args){
    try{return execFileSync(cli,args,{encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','ignore']}).trim()}
    catch{throw new Stop('YC_LOGIN')}
  }
  const dir=join(linux?join(homedir(),'.local','share'):process.env.LOCALAPPDATA,'SvoimHodom-Production',name)
  const direct=join(dir,'resources.json'),file=join(dir,'connect.json'),lock=direct+'.lock'
  ensure(existsSync(direct),'COPY_FIRST')
  closeSync(openSync(lock,'wx'))
  try{
    const cloud=yc('config','get','cloud-id')
    const ledger=verifyPins(readFileSync(direct),cloud,expected)
    ensure(existsSync(file),'CONNECT_STATE_REQUIRED')
    const state=JSON.parse(readFileSync(file,'utf8'))
    ensure(state.ops?.version?.done===true&&state.ops.version.resource==='d4emains0gccgm58frc6'&&
      state.ops.gateway?.done===true&&state.ops.gateway.resource==='d5d7pj2ge2m2c8ok1avn','EXPECTED_DEPLOYMENT')
    function save(){
      writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600})
      renameSync(file+'.tmp',file)
    }
    const token=yc('iam','create-token')
    const client=apiClient(()=>token)
    const request=(url,opts)=>{
      ensure(!opts?.method||(mode==='EnableApi'&&opts.method==='POST'&&
        url==='https://serverless-functions.api.cloud.yandex.net/functions/v1/functions/d4esv64p9c9jf8hahsac:updateAccessBindings'),'RESUME_ONLY')
      return client(url,opts)
    }
    const mint=id=>yc('iam','create-token','--impersonate-service-account-id',id)
    const lookup=async endpoint=>{
      log('VERIFY_COPY')
      const driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
      try{
        await driver.ready(AbortSignal.timeout(20000))
        const sql=query(driver)
        const [rows]=await sql`SELECT row_id,payload FROM travel_sync WHERE scope_id = ${'ready-candidates'} AND row_id = ${expected}`
        ready(rows,expected)
        await candidateStore(ydbStore(sql),expected)(tx=>checkRole(tx,process.env.SH43_ADMIN_SHA256))
        log('ADMIN_DEFERRED')
        return rows
      }finally{await driver.close()}
    }
    const enable=mode==='EnableApi'
    const origin=await connect({ledger,expected,state,save,cloud,request,mint,lookup,api,enable,log})
    site(files,origin,true)
    console.log(enable?'API_ENABLED':'API_PREPARED_INVOKE_DISABLED',origin,'site NOT published')
  }finally{unlinkSync(lock)}
}
main().catch(e=>{
  console.error('STOP',stage,e instanceof Stop&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'CHECK_CONFIGURATION')
  process.exitCode=1
})
