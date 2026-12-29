import { Driver } from '@ydbjs/core'
import { MetadataCredentialsProvider } from '@ydbjs/auth/metadata'
import { query } from '@ydbjs/query'
import { ydbStore } from './store.mjs'
import { createHandler } from './handler.mjs'

let service
async function connect() {
  const endpoint = process.env.YDB_CONNECTION_STRING
  if (!endpoint?.startsWith('grpcs://')) throw new Error('Missing secure YDB connection')
  const driver = new Driver(endpoint, { credentialsProvider: new MetadataCredentialsProvider({
    endpoint: 'http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token',
  }) })
  await driver.ready()
  return createHandler(ydbStore(query(driver)))
}

export async function handler(event) {
  service ??= connect().catch(error => { service = undefined; throw error })
  return (await service)(event)
}
