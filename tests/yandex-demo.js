import { accountClient } from '../src/yandexAuth.ts'
import { offlineTrips } from '../src/yandexOffline.ts'
import { tripSync } from '../src/yandexSync.ts'

const $ = id => document.getElementById(id)
const origin = 'https://sandbox.invalid'
const send = (url, init) => fetch(new URL(url).pathname, init)
let link, replica, tripId
const auth = accountClient(origin, async (...args) => {
  const response = await send(...args)
  link = response.headers.get('X-Demo-Mail')
  return response
})
async function run(action) {
  $('status').textContent = 'Подождите…'
  const controls = document.querySelectorAll('button,input,textarea')
  controls.forEach(c => c.disabled = true)
  try {
    $('status').textContent = await action()
  } catch (e) {
    $('status').textContent = ({
      401: 'Проверьте почту и пароль или войдите заново.',
      409: 'Версии разошлись. Локальная правка сохранена.',
      403: 'Нет доступа к путешествию.',
    })[e.status] ?? 'Не удалось завершить действие. Проверьте соединение и повторите.'
  } finally { controls.forEach(c => c.disabled = false) }
}
async function refresh() {
  const state = await replica.snapshot(tripId)
  const data = state.records.find(row => row.kind === 'trip')?.data
  $('title').value = data?.title ?? ''
  $('notes').value = data?.notes ?? ''
  $('info').textContent = 'Ожидают отправки — ' + state.pending + '. Версия на устройстве — ' + state.cursor
}
$('account').onsubmit = event => {
  event.preventDefault()
  const action = event.submitter.value
  const email = $('email').value
  const password = $('password').value
  $('password').value = ''
  run(async () => {
    if (action !== 'login') {
      await auth[action](email)
      if (!link) return 'Проверьте действие или повторите через минуту.'
      await auth.confirm(email, link, password)
    }
    const uid = await auth.login(email, password)
    const trips = await auth.listTrips()
    tripId = 'demo-' + uid
    replica = offlineTrips(origin, auth.session, tripSync, send)
    const existing = trips.find(t => t.id === tripId)
    if (existing?.trash) {
      replica.close()
      await auth.logout()
      return 'Тестовое путешествие находится в корзине.'
    }
    if (existing && !(await replica.snapshot(tripId)).pending) await replica.sync(tripId)
    await refresh()
    $('account').hidden = true
    $('editor').hidden = false
    return 'Вход выполнен. Можно отключить сеть и сохранить изменения.'
  })
}
$('editor').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    await replica.save(tripId, { id: tripId, kind: 'trip', deleted: false,
      data: { id: tripId, title: $('title').value, notes: $('notes').value } })
    await refresh()
    return 'Изменения сохранены на устройстве.'
  })
}
$('sync').onclick = () => run(async () => {
  const current = (await replica.snapshot(tripId)).records.find(row => row.kind === 'trip')?.data
  if ($('title').value !== (current?.title ?? '') || $('notes').value !== (current?.notes ?? '')) {
    return 'Сначала сохраните изменения на устройстве.'
  }
  for (let n = 0; n < 20; n++) {
    if (!await replica.sync(tripId)) {
      await refresh()
      return 'Синхронизация завершена.'
    }
  }
  await refresh()
  return 'Часть записей отправлена. Продолжите синхронизацию.'
})
$('exit').onclick = () => run(async () => {
  replica.close()
  $('editor').reset()
  $('editor').hidden = true
  $('account').hidden = false
  await auth.logout()
  return 'Вы вышли из аккаунта.'
})
