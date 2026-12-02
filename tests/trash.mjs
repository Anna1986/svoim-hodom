import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const browser = await chromium.launch({headless:true})
try {
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4173/')
  const result = await page.evaluate(async () => {
    const {db,trashTrip,restoreTrip} = await import('/src/db.ts')
    const id = crypto.randomUUID(), itemId = crypto.randomUUID(), fileId = crypto.randomUUID()
    const now = Date.now()
    const trip = {id,title:'CI test',destination:'Test',startDate:'',endDate:'',notes:'',createdAt:now,updatedAt:now}
    await db.trips.add(trip)
    await db.items.add({id:itemId,tripId:id,category:'flight',title:'Test ticket',place:'',placeTo:'',startDate:'',startTime:'',endDate:'',endTime:'',bookingRef:'',link:'',notes:'',createdAt:now,updatedAt:now})
    await db.attachments.add({id:fileId,ownerType:'item',ownerId:itemId,name:'test.txt',mime:'text/plain',size:4,blob:new Blob(['test']),createdAt:now})
    await trashTrip(id)
    const trashed = await db.trips.get(id)
    const hidden = !(await db.trips.filter(t=>!t.trashedAt).toArray()).some(t=>t.id===id)
    const item = await db.items.get(itemId)
    const file = await db.attachments.get(fileId)
    await restoreTrip(id)
    const restored = await db.trips.get(id)
    const restoredFile = await db.attachments.get(fileId)
    return {trashed:!!trashed?.trashedAt,hidden,item: item?.tripId===id,file:await file?.blob.text(),restored:restored?.trashedAt===null,title:restored?.title,restoredFile:await restoredFile?.blob.text()}
  })
  assert.deepEqual(result,{trashed:true,hidden:true,item:true,file:'test',restored:true,title:'CI test',restoredFile:'test'})
  console.log('Trash round trip passed')
} finally { await browser.close() }
