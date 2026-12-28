import {execFileSync} from 'node:child_process'
import {readFileSync,existsSync,mkdirSync,writeFileSync,renameSync,openSync,closeSync,unlinkSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {connect,name} from './connect.mjs'
import {apiClient,ensure,hash,Stop} from './windows/cloud.mjs'

let stage='kit'
const log=value=>{stage=value;console.log('SH43',value)}
const root=dirname(process.argv[1])
const read=path=>readFileSync(join(root,path))
const placeholder='https://sh43placeholder.apigw.yandexcloud.net'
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
  const [, ,mode,cli]=process.argv
  ensure(Number(process.versions.node.split('.')[0])>=24,'NODE_24_REQUIRED')
  const manifest=read('checksums.json')
  ensure(hash(manifest)===MANIFEST_HASH,'KIT_CHANGED')
  const files=JSON.parse(manifest)
  const api=read('api.zip')
  ensure(hash(api)===files['api.zip'],'API_CHECKSUM')
  site(files,'https://offline.apigw.yandexcloud.net',false)
  if(mode==='Offline'){log('OFFLINE_OK');return}
  ensure(['PrepareApi','EnableApi'].includes(mode)&&process.platform==='win32'&&cli,'MODE')
  function yc(...args){
    try{return execFileSync(cli,args,{encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','ignore']}).trim()}
    catch{throw new Stop('YC_LOGIN')}
  }
  const dir=join(process.env.LOCALAPPDATA,'SvoimHodom-Production',name)
  const direct=join(dir,'resources.json'),file=join(dir,'connect.json'),lock=direct+'.lock'
  ensure(existsSync(direct),'COPY_FIRST')
  closeSync(openSync(lock,'wx'))
  try{
    const ledger=JSON.parse(readFileSync(direct,'utf8'))
    const state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{}
    function save(){
      writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600})
      renameSync(file+'.tmp',file)
    }
    const cloud=yc('config','get','cloud-id')
    const token=yc('iam','create-token')
    const request=apiClient(()=>token)
    const mint=id=>yc('iam','create-token','--impersonate-service-account-id',id)
    const lookup=async endpoint=>{
      log('COPY_OK')
      const driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
      try{
        await driver.ready(AbortSignal.timeout(20000))
        const sql=query(driver)
        const [rows]=await sql`SELECT row_id,payload FROM travel_sync WHERE scope_id = ${'ready-candidates'} LIMIT 2`
        return rows
      }finally{await driver.close()}
    }
    const enable=mode==='EnableApi'
    const origin=await connect({ledger,state,save,cloud,request,mint,lookup,api,enable,log})
    site(files,origin,true)
    console.log(enable?'API_ENABLED':'API_PREPARED_INVOKE_DISABLED',origin,'dist-yandex-live; site NOT published')
  }finally{unlinkSync(lock)}
}
main().catch(e=>{
  console.error('STOP',stage,e instanceof Stop&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'CHECK_CONFIGURATION')
  process.exitCode=1
})
