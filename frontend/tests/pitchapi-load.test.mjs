import test from 'node:test'
import assert from 'node:assert/strict'
import {csvCell,assertUnique,normalize} from '../scripts/pitchapi-load.mjs'
test('CSV preserves null, strings, quotes, and JSON',()=>{
 assert.equal(csvCell(null),'\\N');assert.equal(csvCell('a"b'),'"a""b"');assert.equal(csvCell(''),'""');assert.equal(csvCell(false),'"false"')
 assert.equal(csvCell({a:0}),'"{""a"":0}"')
})
test('loader rejects duplicate keys',()=>assert.throws(()=>assertUnique([[1],[1]],r=>r[0],'sample')))
test('loader rejects incomplete report before any database connection',()=>assert.throws(()=>normalize({}, {readyForReview:false}, {},'a','b')))
