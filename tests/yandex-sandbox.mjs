// Local demonstration only. No external API or database is used.
import { createServer } from 'vite'
import { createHandler } from '../server/yandex/handler.mjs'
import { transactional } from '../server/yandex/store.mjs'

const records = new Map()
const store = transactional(run => run({
  get: (scope, key) => records.get(scope + ':' + key),
  range(scope, cursor, count) {
    return [...records].filter(([k]) => k.startsWith(scope + ':') && k > scope + ':' + cursor)
      .map(([k, value]) => [k.slice(scope.length + 1), value])
      .sort(([a],[b]) => a.localeCompare(b)).slice(0, count)
  },
  write(scope, key, value) {
    if (value === undefined) records.delete(scope + ':' + key)
    else records.set(scope + ':' + key, value)
  },
}))
let mailbox
const api = createHandler(store, { deliver: async message => { mailbox = message.token }, limit: () => true })
const origin = 'http://127.0.0.1:5187'
const server = await createServer({
  configFile: false, publicDir: false,
  server: { host: '127.0.0.1', port: 5187, strictPort: true, cors: false },
  plugins: [{
    name: 'local-yandex-api',
    configureServer(vite) {
      let serial = Promise.resolve()
      vite.middlewares.use((req, res, next) => {
        if (!req.url.startsWith('/v1/')) return next()
        if (req.method !== 'POST' || req.headers.origin !== origin || req.headers.host !== '127.0.0.1:5187') {
          res.writeHead(403).end()
          return
        }
        let body = ''
        req.setEncoding('utf8')
        req.on('data', chunk => {
          body += chunk
          if (body.length > 132000) req.destroy()
        })
        req.on('end', () => {
          serial = serial.then(async () => {
            mailbox = undefined
            const result = await api({ path: req.url, httpMethod: 'POST', body, headers: req.headers })
            // Fake mailbox lives only on the loopback test server.
            if (mailbox) res.setHeader('X-Demo-Mail', mailbox)
            res.writeHead(result.statusCode, result.headers).end(result.body)
          }).catch(() => res.writeHead(500).end())
        })
      })
    },
  }],
})
await server.listen()
console.log(origin + '/tests/yandex.html')
