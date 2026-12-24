// Local demonstration only. No external API or database is used.
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { createHandler } from '../server/yandex/handler.mjs'
import { transactional } from '../server/yandex/store.mjs'

const records = new Map()
const store = transactional(run => run({
  get: (scope, key) => records.get(scope + ':' + key),
  range(scope, cursor, count) {
    return [...records].filter(([k]) => k.startsWith(scope + ':') && k > scope + ':' + cursor)
      .map(([k, value]) => [k.slice(scope.length + 1), value])
      .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).slice(0, count)
  },
  write(scope, key, value) {
    if (value === undefined) records.delete(scope + ':' + key)
    else records.set(scope + ':' + key, value)
  },
}))
let mailbox
const blobs = new Map()
const objects = async (method,key,data) => method==='PUT'?blobs.set(key,data):blobs.get(key)
const api = createHandler(store, { objects, deliver: async message => { mailbox = message.token }, limit: () => true })
const origin = 'http://127.0.0.1:5187'
const server = await createServer({
  configFile: false, publicDir: 'public',
  server: { host: '127.0.0.1', port: 5187, strictPort: true, cors: false },
  plugins: [react(), {
    name: 'isolated-local-cabinet',
    enforce: 'pre',
    transform(code,id) {
      if(id.endsWith('/src/members.ts')) {
        const hook='useSharedMap(s.user?.id)'
        if(code.split(hook).length!==3)throw Error('Review sandbox access binding')
        return code.replaceAll(hook,'globalThis.__sandboxShared')
      }
      if(id.endsWith('/src/db.ts')) {
        if(!code.includes("new Dexie('travel')")) throw Error('Review sandbox database binding')
        return code.replace("new Dexie('travel')","new Dexie('sandbox-cabinet-' + crypto.randomUUID())")
      }
      if(id.endsWith('/src/supabase.ts')) return code.replace(/https:\/\/[^']+\.supabase\.co/g,'http://127.0.0.1:5187/disabled')
    },
  }, {
    name: 'local-yandex-api',
    configureServer(vite) {
      let serial = Promise.resolve()
      vite.middlewares.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', "connect-src 'self' ws://127.0.0.1:5187; img-src 'self' data: blob:; frame-src 'none'")
        if(req.url.startsWith('/disabled')) return res.writeHead(403).end()
        if (!req.url.startsWith('/v1/')) return next()
        if (req.method !== 'POST' || req.headers.origin !== origin || req.headers.host !== '127.0.0.1:5187') {
          res.writeHead(403).end()
          return
        }
        let body = ''
        req.setEncoding('utf8')
        req.on('data', chunk => {
          body += chunk
          if (body.length > 2500000) req.destroy()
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
console.log(origin + "/tests/cabinet.html")
