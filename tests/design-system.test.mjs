import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const css=readFileSync(new URL('../src/design-system.css',import.meta.url),'utf8')
function luminance(hex){const rgb=hex.match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722}
test('Route 2.0 text and action palette passes AA normal-text contrast',()=>{
 for(const [a,b]of [['182334','FFFFFF'],['59677C','FFFFFF'],['59677C','F2F5FA'],['59677C','E5EBF8'],['FFFFFF','214BC4'],['214BC4','E5EBF8']]){
  const l=[luminance(a),luminance(b)].sort((a,b)=>b-a);assert.ok((l[0]+.05)/(l[1]+.05)>=4.5,a+' on '+b)
 }
})
test('Onest is self-hosted with Cyrillic and Latin assets and its open font licence',()=>{
 assert.ok(css.includes("font-family: 'Onest'"));assert.ok(css.includes('font-display: swap'))
 assert.ok(!css.includes('https://fonts.'))
 for(const subset of ['cyrillic','latin'])assert.equal(readFileSync(new URL('../src/assets/fonts/onest-'+subset+'.woff2',import.meta.url)).subarray(0,4).toString(),'wOF2')
 assert.match(readFileSync(new URL('../public/fonts/OFL.txt',import.meta.url),'utf8'),/SIL OPEN FONT LICENSE/)
})

test('destination photography is local and distributed with explicit CC BY attribution',()=>{
 const photo=readFileSync(new URL('../public/images/lisbon-alfama.jpg',import.meta.url))
 assert.equal(photo.subarray(0,2).toString('hex'),'ffd8')
 const attribution=readFileSync(new URL('../public/images/ATTRIBUTION.txt',import.meta.url),'utf8')
 for(const required of ['Jakub Hałun','CC BY 4.0','https://creativecommons.org/licenses/by/4.0/','https://commons.wikimedia.org/wiki/File:','cropped for display using CSS'])assert.ok(attribution.includes(required),required)
})
