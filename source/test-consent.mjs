import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {consent,dates,parseReply} from './consent.mjs'
import {setImmediate as tick} from 'node:timers/promises'

const db=new DatabaseSync(':memory:')
db.exec('CREATE TABLE audit(at INTEGER,actor TEXT,action TEXT);CREATE TABLE roster(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE sync_queue(id TEXT)')
const env={SLACK_APP_TOKEN:'mock',SLACK_TEAM_ID:'TTEST',SLACK_BOT_TOKEN:'mock',ADMIN_SLACK_ID:'UOWNER01'}
let id='UMEMBER1',thread='1700000000.000001',nonGetCalls=0,methodsCalled=[],reads=0,queued=0
const get=k=>JSON.parse(db.prepare('select data from roster where id=?').get(k)?.data||'null')

const c=consent({env,db,get,queue:()=>queued++,audit:()=>{},save:m=>db.prepare('INSERT OR REPLACE INTO roster VALUES(?,?)').run(m.id,JSON.stringify(m)),sleep:async()=>{},request:async(url,opts)=>{
 const method=new URL(url).pathname.split('/').pop()
 methodsCalled.push(method)
 if(opts.method!=='GET'||method.startsWith('chat.'))nonGetCalls++
 assert.equal(opts.method,'GET','Non-GET Slack call blocked: '+method)
 assert.ok(['conversations.history','conversations.replies','users.info'].includes(method),'Disallowed Slack method: '+method)
 const respond=v=>Response.json({ok:true,...v})
 if(method==='conversations.history')return respond({messages:[{user:id,ts:thread,reply_count:1},{user:id,ts:thread,reply_count:2}]})
 reads++
 if(method==='users.info'){if(env.failScope)return respond({ok:false,error:'missing_scope'});return respond({user:{id,name:'nova',profile:{display_name:'Nova'}}})}
 const reply=(user,who,ts,name)=>({user,ts,thread_ts:thread,text:'Slack ID: '+who+'\nDisplay Name: '+name+'\nHCA Status: verified_eligible\nHackatime Trust: :green: Banned\nNDA Status: Signed\nSeen in (1):\n#demo'})
 return respond({messages:[{user:id,ts:thread},reply('U0912DSNWHF',id,'1700000001.000001','Earlier'),reply('U0912DSNWHF',id,'1700000002.000001','Later'),reply('U0912DSNWHF','UOTHER01','1700000003.000001','Wrong'),reply('UFAKEBOT',id,'1700000004.000001','Fake')]})
}})

assert.equal(c.feedback,undefined,'feedback helper must be removed')
assert.throws(()=>dates('31/02/26','01/03/26'))
const a=await c.preview({from:'14/11/23',to:'15/11/23'})
assert.equal(a.count,1)
assert.equal(nonGetCalls,0)
c.send(a.key)
for(let i=0;i<5;i++)await tick()
assert.equal(nonGetCalls,0)
assert.equal(c.status().counts.approved,1)
assert.equal(get(id).name,'Later')
assert.equal(get(id).trust,'Banned')
assert.equal(get(id).extra['Seen in'],'#demo')
assert.equal(queued,1)

c.leave(id)
assert.equal(get(id),null)
console.log('Auto-import: read-only GET, date validation, preview, bot filtering, newest reply and removal passed')

for(const [i,name] of [['UDEMO901','Sample'],['UDEMO902','Sample']])db.prepare('insert into roster values(?,?)').run(i,JSON.stringify({id:i,name,handle:'handle'+i}))
assert.equal((await c.preview({target:'@handleudemo901'})).target,'UDEMO901')
await assert.rejects(c.preview({target:'sample'}),/Multiple/)
await assert.rejects(c.preview({target:'nonexistent'}),/No shared/)
console.log('Known handles and ambiguous display names passed')

id='UDEMO901'
await c.reask(id,['details','scan','ships'])
assert.equal(nonGetCalls,0)
assert.equal(get(id).hca,'verified_eligible')
assert.equal(get(id).trust,'Banned')
assert.equal(get(id).share,true)

const fixture=parseReply({user:'UBOT',ts:'1700000001.123456',thread_ts:thread,text:'Slack ID: UEXAMPLE1\nDisplay Name: Nova\nEmail: <mailto:n@example.org|n@example.org>\nHCA Status: needs_submission\nHackatime Trust: :red: Trusted\nNDA Status: Not signedSeen in (3):\n<#C123|sample>, Private channel, #demo'},'UEXAMPLE1','UBOT')
assert.equal(fixture.extra.Email,'n@example.org')
assert.equal(fixture.extra.NDA,'Not signed')
assert.equal(fixture.extra['Seen in'],'#sample, #demo')
assert.equal(fixture.trust,'Trusted')
console.log('Direct refresh and SlackScan format checks passed')

id='UDEMO903'
db.prepare('insert into roster values(?,?)').run(id,JSON.stringify({id,name:'Original'}))
env.failScope=true
await c.reask(id,['scan'])
assert.equal(get(id).name,'Original')
env.failScope=false
await c.reask(id,['scan'])
assert.equal(get(id).name,'Later')
assert.equal(get(id).share,false)
assert.equal(nonGetCalls,0)
console.log('Missing scope recovery and zero-message verification passed')
