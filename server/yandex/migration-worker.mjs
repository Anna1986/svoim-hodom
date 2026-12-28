import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {ydbStore} from './store.mjs'
import {objectStorage} from './files.mjs'
import {stageSnapshot} from './stage.mjs'
import {sourceReader} from './migration-source.mjs'
import {prepareCandidate} from './candidate.mjs'

const reply=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(data)})
const allowed=new Set(['ADMIN_MISMATCH','INVALID_HISTORY','THREAD_CAPACITY','CHECK_SUPABASE_SECRET_KEY','SOURCE_READ_FAILED','SOURCE_SIZE_LIMIT',
  'SOURCE_TABLE_COUNT_FAILED','SOURCE_CHANGED','SOURCE_TABLE_PAGE_FAILED','SOURCE_TABLE_KEY_FAILED',
  'SOURCE_AUTH_FAILED','SOURCE_STORAGE_LIST_FAILED','SOURCE_STORAGE_LAYOUT','UNSUPPORTED_ACTIVE_DATA','SOURCE_FILE_SET_MISMATCH',
  'CHECK_SNAPSHOT_ID','SNAPSHOT_NOT_VERIFIED','SNAPSHOT_INCONSISTENT','CANDIDATE_CONFLICT','CANDIDATE_READBACK_FAILED','SELECT_SNAPSHOT_ID'])
// This function must stay private. It has no application API and cannot activate a snapshot.
export async function handler(event,context){
  if(!['stage-real-copy','prepare-candidate'].includes(event?.check)||event.httpMethod)return reply(400,{check:'PRIVATE_STAGE_REQUIRED'})
  const token=context?.token?.access_token
  if(typeof token!=='string'||!token)return reply(400,{check:'SERVICE_ACCOUNT_REQUIRED'})
  const {YDB_CONNECTION_STRING:endpoint,STORAGE_BUCKET:bucket,SUPABASE_SECRET_KEY:secret}=process.env
  if(!endpoint?.startsWith('grpcs://'))return reply(400,{check:'CHECK_YDB_CONNECTION_STRING'})
  if(bucket!=='svoim-hodom-files')return reply(400,{check:'CHECK_BUCKET_NAME'})
  let driver,stage='SOURCE'
  try{
    const source=event.check==='stage-real-copy'?await sourceReader(secret).snapshot():null
    stage='YDB'
    driver=new Driver(endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(10000))
    const objects=objectStorage({bucket,iamToken:async()=>token})
    const sql=query(driver),store=ydbStore(sql)
    if(event.check==='prepare-candidate'){
      stage='CANDIDATE'
      let id=event.snapshot
      if(id===undefined){
        const [rows]=await sql`SELECT row_id FROM travel_sync WHERE scope_id = ${'verified-stages'} LIMIT 2`
        if(rows.length!==1)throw Error('SELECT_SNAPSHOT_ID')
        id=rows[0].row_id
      }
      const approval={uid:process.env.APPROVED_ADMIN_UUID,snapshot:process.env.APPROVED_ADMIN_SNAPSHOT}
      if(!approval.uid||!approval.snapshot)throw Error('ADMIN_MISMATCH')
      const counts=await prepareCandidate(id,store,objects,approval)
      return reply(200,{check:'CANDIDATE_READY',snapshot:id,counts})
    }
    stage='STAGING'
    const result=await stageSnapshot(source,store,objects)
    // Only totals and an opaque snapshot ID. Never return credentials or row payloads.
    return reply(200,{check:'REAL_COPY_VERIFIED',snapshot:result.id,counts:result.summary})
  }catch(e){
    return reply(503,{check:allowed.has(e?.message)?e.message:stage+'_FAILED'})
  }finally{driver?.close()}
}
