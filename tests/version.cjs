const {test}=require('node:test')
const assert=require('node:assert/strict')
const next=require('../scripts/version.cjs')
test('unchanged builds keep their version and app changes advance it',()=>{
 const current='2026.12.0-beta.4', date=new Date(2026,11,23)
 assert.equal(next(current,date,false),current)
 assert.equal(next(current,date,true),'2026.12.0-beta.5')
})
test('calendar rollover starts a new sequence without going backwards',()=>{
 assert.equal(next('2026.11.0-beta.5',new Date(2026,11,1),true),'2026.12.0-beta.1')
 assert.equal(next('2026.12.0-beta.4',new Date(2027,0,1),false),'2027.1.0-beta.1')
 assert.throws(()=>next('2027.1.0-beta.1',new Date(2026,11,31),true))
})
