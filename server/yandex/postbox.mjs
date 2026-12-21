// Configuration is server-owned. No recipient-provided redirect URL.
export function postbox({ sender, origin, iamToken, send = fetch }) {
  const site = new URL(origin)
  if (site.protocol !== 'https:' || site.origin !== origin || !sender) throw new Error('Invalid mail settings')
  return async ({ email, token, route }) => {
    const url = new URL('/account/confirm', site)
    url.hash = new URLSearchParams({ token }).toString()
    const subject = route === 'signup' ? 'Подтверждение регистрации' : 'Восстановление пароля'
    const result = await send('https://postbox.cloud.yandex.net/v2/email/outbound-emails', {
      method: 'POST', signal: AbortSignal.timeout(8000),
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
