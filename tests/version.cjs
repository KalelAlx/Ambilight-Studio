const {test}=require('node:test')
const assert=require('node:assert/strict')
const next=require('../scripts/version.cjs')
test('legacy beta versions migrate to YY.M.0-nightly.N and nightly builds advance on changes',()=>{
 const current='2026.12.0-beta.4', date=new Date(2026,11,23)
 assert.equal(next(current,date,false),'26.12.0-nightly.4')
 assert.equal(next('26.12.0-nightly.4',date,false),'26.12.0-nightly.4')
 assert.equal(next('26.12.0-nightly.4',date,true),'26.12.0-nightly.5')
})
test('calendar rollover starts a new sequence without going backwards',()=>{
 assert.equal(next('26.11.0-nightly.5',new Date(2026,11,1),true),'26.12.0-nightly.1')
 assert.equal(next('26.12.0-nightly.4',new Date(2027,0,1),false),'27.1.0-nightly.1')
 assert.throws(()=>next('27.1.0-nightly.1',new Date(2026,11,31),true))
})
test('release note version updates preserve the independent Tizen version',()=>{
 const notes='Desktop 27.1.0-nightly.8; TV release tizen-v27.1.40'
 assert.equal(next.updateReleaseNotes(notes,'27.1.0-nightly.8','27.1.0-nightly.9'),
  'Desktop 27.1.0-nightly.9; TV release tizen-v27.1.40')
})
