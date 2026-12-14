/** Local safety binding, not server authorization or encryption of offline data. */
export const LOCAL_ACCOUNT_KEY='sync:local-owner:v1'
export const ACCOUNT_DATA_CONFLICT='Чтобы не смешать локальные данные разных аккаунтов, войдите в прежний аккаунт или используйте отдельный профиль браузера. Данные не удалены.'
type IdentityStorage=Pick<Storage,'length'|'key'|'getItem'|'setItem'>
export function localAccountOwners(storage:IdentityStorage):string[]{
 const bound=storage.getItem(LOCAL_ACCOUNT_KEY)
 if(bound)return [bound]
 const owners=new Set<string>()
 for(let n=0;n<storage.length;n++){const key=storage.key(n);if(key?.startsWith('sync:seeded:')&&storage.getItem(key))owners.add(key.slice('sync:seeded:'.length))}
 return [...owners]
}
/** Guest data can join its first account. Existing or ambiguous account data cannot. */
export function bindLocalAccount(storage:IdentityStorage,uid:string):boolean{
 const owners=localAccountOwners(storage)
 if(owners.length>0&&(owners.length!==1||owners[0]!==uid))return false
 storage.setItem(LOCAL_ACCOUNT_KEY,uid)
 return true
}
