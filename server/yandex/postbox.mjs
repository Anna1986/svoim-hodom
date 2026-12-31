import { mailBudget } from './mail-budget.mjs'

// Configuration is server-owned. No recipient-provided redirect URL.
export function postbox({ sender, origin, iamToken, store, clock, send = fetch }) {
  const site = new URL(origin)
  if (site.protocol !== 'https:' || site.origin !== origin || !sender) throw new Error('Invalid mail settings')
  if (typeof store !== 'function') throw new Error('Mail budget storage required')
  const reserve = mailBudget(store, { clock })
  return async ({ email, token, route }) => {
    // Reserve before any external request. Never refund on failure, because
    // acceptance may be ambiguous when a network response is lost.
    await reserve()
    const pages=origin==='https://svoimhodom.online'
    const url = new URL(pages?'/':'/account/confirm', site)
    url.hash = (pages?'/account/confirm?':'') + new URLSearchParams(pages && route === 'recover' ? { token, reset: '1' } : { token }).toString()
    const subject = route === 'signup' ? 'Подтверждение регистрации' : 'Восстановление пароля'
    const result = await send('https://postbox.cloud.yandex.net/v2/email/outbound-emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-YaCloud-SubjectToken': await iamToken() },
      body: JSON.stringify({
        FromEmailAddress: sender, Destination: { ToAddresses: [email] },
        Content: { Simple: { Subject: { Data: subject }, Body: { Text: {
          Data: 'Своим ходом. Ссылка действует 15 минут. Если вы не запрашивали письмо, проигнорируйте его.\n' + url.href,
        } } } },
      }),
    })
    if (!result.ok) throw new Error('Delivery unavailable')
  }
}
