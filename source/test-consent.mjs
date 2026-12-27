import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {consent,dates} from './consent.mjs'
import {setImmediate as tick} from 'node:timers/promises'
const db=new DatabaseSync(':memory:')
db.exec('CREATE TABLE audit(at INTEGER,actor TEXT,action TEXT);CREATE TABLE roster(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE sync_queue(id TEXT)')
const env={SLACK_APP_TOKEN:'mock',SLACK_TEAM_ID:'TTEST',SLACK_BOT_TOKEN:'mock',ADMIN_SLACK_ID:'UOWNER01'}
let id='UMEMBER1',thread='1700000000.000001',posts=[],reads=0,queued=0,delay=false,release
const get=id=>JSON.parse(db.prepare('select data from roster where id=?').get(id)?.data||'null')
const c=consent({env,db,get,queue:()=>queued++,audit:()=>{},save:m=>db.prepare('INSERT OR REPLACE INTO roster VALUES(?,?)').run(m.id,JSON.stringify(m)),sleep:async()=>{},request:async(url,opts)=>{
 const method=new URL(url).pathname.split('/').pop()
 const respond=v=>Response.json({ok:true,...v})
 if(method==='conversations.history')return respond({messages:[{user:id,ts:thread,reply_count:1},{user:id,ts:thread,reply_count:2}]})
 if(method==='chat.postMessage'){posts.push(JSON.parse(opts.body));return respond({})}
 reads++
 if(method==='users.info'){if(env.failScope)return respond({ok:false,error:'missing_scope'});if(delay)await new Promise(r=>release=r);return respond({user:{id,name:'nova',profile:{display_name:'Nova'}}})}
 const reply=(user,who,ts,name)=>({user,ts,thread_ts:thread,text:'Slack ID: '+who+'\nDisplay Name: '+name+'\nHCA Status: verified_eligible\nHackatime Trust: :green: Banned\nNDA Status: Signed\nSeen in (1):\n#demo'})
 return respond({messages:[{user:id,ts:thread},reply('U0912DSNWHF',id,'1700000001.000001','Earlier'),reply('U0912DSNWHF',id,'1700000002.000001','Later'),reply('U0912DSNWHF','UOTHER01','1700000003.000001','Wrong'),reply('UFAKEBOT',id,'1700000004.000001','Fake')]})
}})
assert.throws(()=>dates('31/02/26','01/03/26'))
const a=await c.preview({from:'14/11/23',to:'15/11/23'})
assert.equal(a.count,1);assert.equal(posts.length,0);c.send(a.key);await tick()
assert.equal(posts[0].thread_ts,thread);assert.equal(reads,0)
const code=()=>posts.at(-1).text.match(/allow (\w+)/)[1]
assert.match(c.answer('UOTHER01','allow '+code()),/Invalid/);assert.equal(reads,0)
const cmd='allow '+code()+' details scan ships'
assert.match(c.answer(id,cmd),/Consent received/);await tick()
assert.equal(c.status().counts.approved,1);assert.match(c.answer(id,'status'),/Saved in Vault/);assert.equal(get(id).name,'Later');assert.equal(get(id).trust,'Banned');assert.equal(get(id).extra['Seen in'],'#demo');assert.equal(queued,1)
assert.match(c.answer(id,cmd),/Invalid/);c.leave(id);assert.equal(get(id),null)
assert.equal((await c.preview({target:id})).count,0)
id='UMEMBER2';c.send((await c.preview({target:id})).key);await tick()
delay=true;c.answer(id,'allow '+code());await tick();c.leave(id);release();await tick();assert.equal(get(id),null)
id='UMEMBER3';c.send((await c.preview({target:id})).key);await tick();c.answer(id,'decline '+code());assert.equal((await c.preview({target:id})).count,0)
console.log('Consent: date validation, preview, deduplication, author binding, bot identity, newest reply, replay, decline and withdrawal passed')

for(const [i,name] of [['UDEMO901','Sample'],['UDEMO902','Sample']])db.prepare('insert into roster values(?,?)').run(i,JSON.stringify({id:i,name,handle:'handle'+i}))
assert.equal((await c.preview({target:'@handleudemo901'})).target,'UDEMO901')
await assert.rejects(c.preview({target:'sample'}),/Multiple/)
await assert.rejects(c.preview({target:'nonexistent'}),/No shared/)
console.log('Status, known handles and ambiguous display names passed')

id=env.ADMIN_SLACK_ID
c.send((await c.preview({target:id})).key);await tick()
db.exec("UPDATE invitations SET state='failed' WHERE state='pending'")
assert.equal((await c.preview({target:id})).count,1)
c.leave(id)
assert.equal((await c.preview({target:id})).count,0)
console.log('Owner-only failed request retry and opt-out checks passed')

import {permissionClick} from './slack.mjs'
import {parseReply} from './consent.mjs'
delay=false
id='UDEMO901'
await c.reask(id,['details','scan','ships'])
const click={type:'block_actions',team:{id:env.SLACK_TEAM_ID},user:{id},actions:[posts.at(-1).blocks[1].elements[0]]}
const ctx={team:env.SLACK_TEAM_ID,answer:c.answer}
assert.match(permissionClick({...click,team:{id:'TOTHER'}},ctx),/denied/)
assert.match(permissionClick({...click,user:{id:'UOTHER01'}},ctx),/Invalid/)
await assert.rejects(c.reask(id,['scan']),/unavailable/)
assert.match(permissionClick(click,ctx),/Consent received/)
await tick()
assert.equal(get(id).hca,'verified_eligible')
assert.equal(get(id).trust,'Banned')
assert.equal(get(id).share,true)
assert.match(permissionClick(click,ctx),/Invalid/)
await assert.rejects(c.reask(id,['details']),/unavailable/)
id='UDEMO902'
await c.reask(id,['ships'])
assert.match(c.answer(id,'allow '+code()+' scan'),/Invalid/)
assert.match(c.answer(id,'allow '+code()+' all'),/Consent received/)
await tick()
assert.equal(get(id).hca,'Not shared')
assert.equal(get(id).share,true)
const fixture=parseReply({user:'UBOT',ts:'1700000001.123456',thread_ts:thread,text:'Slack ID: UEXAMPLE1\nDisplay Name: Nova\nEmail: <mailto:n@example.org|n@example.org>\nHCA Status: needs_submission\nHackatime Trust: :red: Trusted\nNDA Status: Not signedSeen in (3):\n<#C123|sample>, Private channel, #demo'},'UEXAMPLE1','UBOT')
assert.equal(fixture.extra.Email,'n@example.org')
assert.equal(fixture.extra.NDA,'Not signed')
assert.equal(fixture.extra['Seen in'],'#sample, #demo')
assert.equal(fixture.trust,'Trusted')
console.log('Permission selection, DM scan, buttons, identity, cooldown and SlackScan format passed')

id='UDEMO903'
db.prepare('insert into roster values(?,?)').run(id,JSON.stringify({id,name:'Original'}))
await c.reask(id,['scan'])
env.failScope=true
const retry='allow '+code()+' all'
c.answer(id,retry);await tick()
assert.equal(get(id).name,'Original')
assert.match(c.answer(id,'status'),/failed/)
env.failScope=false
c.answer(id,retry);await tick()
assert.equal(get(id).name,'Later')
assert.equal(get(id).share,false)
id='UDEMO904'
c.send((await c.preview({target:id})).key);await tick()
db.exec("UPDATE invitations SET options='' WHERE state='pending'")
assert.match(c.answer(id,'allow '+code()+' all'),/Invalid/)
assert.match(c.answer(id,'allow '+code()+' details ships'),/Consent received/)
await tick()
assert.equal(get(id).trust,'Not shared')
console.log('Missing scope recovery and legacy grant isolation passed')
