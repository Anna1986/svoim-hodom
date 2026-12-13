export type Keys = { active: string; keys: Record<string, CryptoKey> }
const enc = new TextEncoder()
export function b64(bytes: Uint8Array): string { return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'') }
function decode(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('unavailable')
  const bytes = Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0))
  if (b64(bytes) !== value) throw new Error('unavailable'); return bytes
}
export async function configuration(get: (name: string) => string | undefined): Promise<Keys | null> {
  try {
    if (get('PUBLIC_SHARING_ENABLED') !== 'true') return null
    const active = get('PUBLIC_SHARE_HMAC_ACTIVE_KID') ?? '', raw = JSON.parse(get('PUBLIC_SHARE_HMAC_KEYS') ?? '')
    if (!/^[a-zA-Z0-9_-]{1,16}$/.test(active) || !raw || Array.isArray(raw) || typeof raw !== 'object' || Object.keys(raw).length > 8 || !Object.hasOwn(raw,active)) return null
    const keys: Record<string, CryptoKey> = Object.create(null)
    for (const [kid,value] of Object.entries(raw)) {
      if (!/^[a-zA-Z0-9_-]{1,16}$/.test(kid) || typeof value !== 'string') return null
      const bytes = decode(value); if (bytes.length !== 32) return null
      keys[kid] = await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
    }
    return {active,keys}
  } catch { return null }
}
export async function digest(value: string): Promise<string> { return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value)))) }
export function nonce(): string { return b64(crypto.getRandomValues(new Uint8Array(32))) }
export async function sign(keys: Keys, kid: string, domain: string, fields: unknown[]): Promise<string> {
  if (!Object.hasOwn(keys.keys,kid)) throw new Error('unavailable')
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC',keys.keys[kid],enc.encode(JSON.stringify([domain,...fields])))))
}
export async function verify(keys: Keys, kid: string, signature: string, domain: string, fields: unknown[]): Promise<boolean> {
  try { return Object.hasOwn(keys.keys,kid) && await crypto.subtle.verify('HMAC',keys.keys[kid],decode(signature),enc.encode(JSON.stringify([domain,...fields]))) } catch { return false }
}
