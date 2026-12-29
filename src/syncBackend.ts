export type Kind = 'trip' | 'item' | 'doc' | 'attachment'

export interface Row {
  user_id: string
  trip_id: string | null
  id: string
  kind: Kind
  data: Record<string, unknown>
  updated_at: number
  deleted: boolean
  server_updated_at: string
}

type Membership = { owner_id: string; trip_id: string; role: 'editor' | 'viewer' }
type Write = Omit<Row, 'server_updated_at' | 'trip_id'> & { trip_id?: string | null }
type Patch = Pick<Row, 'data' | 'updated_at'> & { deleted?: true }

// IDs select resources. The backend must enforce permissions using the session.
// A failed membership read must reject: [] would purge shared trips locally.
export interface SyncBackend {
  memberships(uid: string): Promise<Membership[]>
  joined(owner: string, tripId: string, offset: number, limit: number): Promise<Row[]>
  changes(cursor: string, limit: number): Promise<Row[]>
  findRecord(id: string): Promise<Row | undefined>
  updateExisting(owner: string, id: string, patch: Patch): Promise<void>
  upsert(row: Write): Promise<void>
  upload(path: string, file: Blob): Promise<void>
  remove(path: string): Promise<void>
  download(owner: string, id: string): Promise<Blob | null>
  profile(uid: string): Promise<{ name: string | null } | null>
  rename(uid: string, name: string): Promise<{ name: string } | null>
}
