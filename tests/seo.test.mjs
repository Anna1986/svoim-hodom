import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8')
const title='Своим ходом — приложение для планирования путешествий и поездок'
const description='Планируйте путешествия онлайн. Создавайте маршруты по дням, храните билеты и бронирования, приглашайте попутчиков и контролируйте расходы. Всё путешествие в одном месте.'
test('homepage SEO metadata and both ownership verifications remain unique and correct',()=>{
 assert.equal(html.match(/<title>(.*?)<\/title>/s)[1],title)
 for(const [name,value] of [['description',description],['yandex-verification','8605c5a5f875bbdd'],['google-site-verification','rVSuJJWJAVto8ROjLwF9eNM-6ltIG1KCSU5RIzXDirQ']]){
  const tags=[...html.matchAll(new RegExp('<meta name="'+name+'" content="([^"]*)"','g'))]
  assert.equal(tags.length,1);assert.equal(tags[0][1],value)
 }
 assert.equal([...html.matchAll(/rel="canonical"/g)].length,1)
 assert.ok(html.includes('rel="canonical" href="https://svoimhodom.online/"'))
})
test('structured data agrees with visible service metadata and avoids unsupported claims',()=>{
 const schemas=[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
 assert.equal(schemas.length,1)
 const data=JSON.parse(schemas[0][1]);assert.equal(data['@context'],'https://schema.org')
 assert.deepEqual(data['@graph'].map(n=>n['@type']),['WebSite','WebApplication'])
 for(const n of data['@graph']){assert.equal(n.name,'Своим ходом');assert.equal(n.url,'https://svoimhodom.online/');assert.equal(n.description,description)}
 assert.equal(data['@graph'][1].isAccessibleForFree,true)
 for(const key of ['aggregateRating','review','offers','Organization','telephone'])assert.ok(!schemas[0][1].includes('"'+key+'"'))
})
test('crawler entry points contain only the existing public homepage and social image is retained',()=>{
 const robots=readFileSync(new URL('../public/robots.txt',import.meta.url),'utf8')
 const sitemap=readFileSync(new URL('../public/sitemap.xml',import.meta.url),'utf8')
 assert.match(robots,/Sitemap: https:\/\/svoimhodom.online\/sitemap.xml/)
 assert.deepEqual([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]),['https://svoimhodom.online/'])
 for(const tag of ['property="og:image"','name="twitter:image"'])assert.ok(html.includes(tag+' content="https://svoimhodom.online/social-preview-travelers.jpg"'))
})
