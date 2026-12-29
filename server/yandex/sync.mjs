import { createHash } from 'node:crypto'

export class ApiError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

export function requireInput(ok) {
  if (!ok) throw new ApiError(400, 'invalid_request')
}

export const digest = value => createHash('sha256').update(value).digest('hex')
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value)
const integer = n => Number.isSafeInteger(n) && n >= 0
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const sequence = n => String(n).padStart(16, '0')
const denied = () => { throw new ApiError(403, 'forbidden') }
const conflict = () => { throw new ApiError(409, 'conflict') }

function validate(input) {
  requireInput(object(input) && id(input.tripId) && integer(input.cursor))
  requireInput(Array.isArray(input.operations) && input.operations.length <= 20)
  const seen = new Set()
  for (const op of input.operations) {
    requireInput(object(op) && id(op.key) && id(op.id) && integer(op.base))
    requireInput(!seen.has(op.key))
    seen.add(op.key)
    requireInput(['trip', 'item'].includes(op.kind) && (op.kind === 'trip') === (op.id === input.tripId))
    requireInput(typeof op.deleted === 'boolean')
    if (op.deleted) {
      requireInput(op.kind === 'item' && op.data == null)
    } else {
      const data = op.data
      requireInput(object(data) && data.id === op.id && Buffer.byteLength(JSON.stringify(data)) <= 32768)
      requireInput(op.kind === 'trip' ? !('tripId' in data) : data.tripId === input.tripId)
      requireInput(!('blob' in data))
      if(op.kind!=='trip')requireInput(!('planningOrderId' in data||'planningDraft' in data))
    }
  }
}

// A per-trip server revision is independent of clocks on travellers' devices.
// All reads, ACL checks, acknowledgements and writes share a serializable transaction.
export async function sync(tx, actor, input, transition=null) {
  validate(input)
  const { tripId, cursor, operations } = input
  const head = await tx.get('trips', tripId)
  const creating = !head && operations[0]?.kind === 'trip' && operations[0].base === 0
  if (!head && !creating) denied()
  const owner = head?.owner ?? actor
  const role = owner === actor ? 'owner' : (await tx.get('members/' + tripId, actor))?.role
  if (!['owner', 'editor', 'viewer'].includes(role)) denied()
  if (role !== 'owner' && (await tx.get('records/'+tripId,tripId))?.data.trashedAt != null) denied()
  if (operations.length && role === 'viewer') denied()
  let revision = head?.revision ?? 0
  if (cursor > revision) conflict()
  const receipts = 'receipts/' + tripId + '/' + actor
  const records = 'records/' + tripId
  const feed = 'feed/' + tripId
  const acknowledgements = []
  for (const op of operations) {
    if (op.kind === 'trip' && role !== 'owner' && op.data.trashedAt != null) denied()
    if(op.kind==='trip'){
      // Only an internal order transaction may introduce or change these fields.
      const order=transition??head
      if(order?.orderId){
        requireInput(op.data.planningOrderId===order.orderId&&op.data.planningDraft===order.draft)
      }else requireInput(!('planningOrderId' in op.data||'planningDraft' in op.data))
    }
    const fingerprint = digest(JSON.stringify(op))
    const receipt = await tx.get(receipts, op.key)
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) conflict()
      acknowledgements.push({ key: op.key, revision: receipt.revision })
      continue
    }
    const current = await tx.get(records, op.id)
    if ((current?.revision ?? 0) !== op.base || (op.deleted && !current)) conflict()
    if (op.kind === 'trip' && role !== 'owner' && current?.data.trashedAt) denied()
    if(op.kind==='item'&&current?.data.category==='voucher'&&(op.deleted||op.data.category!=='voucher'))
      await tx.put('event-generation/'+tripId,op.id,revision+1)
    revision++
    const row = { id: op.id, kind: op.kind, deleted: op.deleted, data: op.data ?? {}, revision }
    if (current) await tx.remove(feed, sequence(current.revision))
    if (op.kind === 'trip') {
      await tx.put('owned/'+owner, tripId, {
        id: tripId, title: typeof row.data.title === 'string' ? row.data.title.slice(0,200) : '',
        trash: row.data.trashedAt != null,
      })
    }
    await tx.put(records, op.id, row)
    await tx.put(feed, sequence(revision), row)
    await tx.put(receipts, op.key, { fingerprint, revision })
    acknowledgements.push({ key: op.key, revision })
  }
  if (revision !== head?.revision) await tx.put('trips', tripId, { ...head, ...transition, owner, revision })
  const changes = []
  let next = cursor
  if (cursor < revision) {
    for (const row of await tx.after(feed, sequence(cursor), 20)) {
      changes.push(row)
      next = row.revision
    }
    if (!changes.length) throw new Error('Missing change feed')
  }
  return { tripId, owner, role, acknowledgements, changes, cursor: next, more: next < revision }
}
