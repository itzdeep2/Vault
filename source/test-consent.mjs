import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {consent,dates,parseReply,extractProfileFields,parseChannelTokens,parseGithubInput} from './consent.mjs'
import {setImmediate as tick} from 'node:timers/promises'

const db=new DatabaseSync(':memory:')
db.exec('CREATE TABLE audit(at INTEGER,actor TEXT,action TEXT);CREATE TABLE roster(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE sync_queue(id TEXT)')
const env={SLACK_APP_TOKEN:'mock',SLACK_TEAM_ID:'TTEST',SLACK_BOT_TOKEN:'mock',ADMIN_SLACK_ID:'UOWNER01'}
let id='UMEMBER1',thread='1700000000.000001',nonGetCalls=0,methodsCalled=[],reads=0,queued=0
const get=k=>JSON.parse(db.prepare('select data from roster where id=?').get(k)?.data||'null')

const ALLOWED=new Set(['conversations.history','conversations.replies','conversations.list','conversations.info','users.info','users.profile.get','team.profile.get'])
const c=consent({env,db,get,queue:()=>queued++,audit:()=>{},save:m=>db.prepare('INSERT OR REPLACE INTO roster VALUES(?,?)').run(m.id,JSON.stringify(m)),sleep:async()=>{},request:async(url,opts)=>{
 const method=new URL(url).pathname.split('/').pop()
 methodsCalled.push(method)
 if(opts.method!=='GET'||method.startsWith('chat.'))nonGetCalls++
 assert.equal(opts.method,'GET','Non-GET Slack call blocked: '+method)
 assert.ok(ALLOWED.has(method),'Disallowed Slack method: '+method)
 const respond=v=>Response.json({ok:true,...v})
 if(method==='conversations.history')return respond({messages:env.noThreads?[]:[{user:id,ts:thread,reply_count:1},{user:id,ts:thread,reply_count:2}]})
 if(method==='conversations.list')return respond({channels:[{id:'C0159TSJVH8',name:'what-is-my-slack-id'},{id:'C0M8PUPU6',name:'blueprint'}],response_metadata:{next_cursor:''}})
 if(method==='conversations.info'){
 const cid=new URL(url).searchParams.get('channel')
 if(cid==='C99999999')return respond({channel:{id:cid,name:'resolved-extra'}})
 return respond({ok:false,error:'channel_not_found'})
 }
 if(method==='team.profile.get')return respond({profile:{fields:[{id:'Xf1',label:'gitty gitty'},{id:'Xf2',label:'School'},{id:'Xf3',label:'Dog or Cat or Infrastructure?'}]}})
 if(method==='users.profile.get'){assert.equal(new URL(url).searchParams.get('include_labels'),null,'include_labels must not be sent');return respond({profile:{pronouns:'she/her',title:'wanna eep',start_date:'2026-05-31',status_text:'coding',fields:{Xf1:{value:'https://github.com/demo-sketch',alt:'My Git'},Xf2:{value:'Test School',alt:''},Xf3:{value:'CAT :3',alt:''}}}})}
 reads++
 if(method==='users.info'){if(env.failScope)return respond({ok:false,error:'missing_scope'});return respond({user:{id,name:'nova',tz_label:'India Standard Time',profile:{display_name:'Nova'}}})}
 const reply=(user,who,ts,name)=>({user,ts,thread_ts:thread,text:'Slack ID: '+who+'\nDisplay Name: '+name+'\nHCA Status: verified_eligible\nHackatime Trust: :green: Banned\nNDA Status: Signed\nSeen in (2):\n<#C0159TSJVH8>, #demo'})
 return respond({messages:[{user:id,ts:thread},reply('U0912DSNWHF',id,'1700000001.000001','Earlier'),reply('U0912DSNWHF',id,'1700000002.000001','Later'),reply('U0912DSNWHF','UOTHER01','1700000003.000001','Wrong'),reply('UFAKEBOT',id,'1700000004.000001','Fake')]})
}})

assert.equal(c.feedback,undefined,'feedback helper must be removed')
assert.throws(()=>dates('31/02/26','01/03/26'))
const a=await c.preview({from:'14/11/23',to:'15/11/23'})
assert.equal(a.count,1)
assert.equal(nonGetCalls,0)
c.send(a.key)
for(let i=0;i<15;i++)await tick()
assert.equal(nonGetCalls,0)
assert.equal(c.status().counts.approved,1)
const m1=get(id)
assert.equal(m1.name,'Later')
assert.equal(m1.trust,'Banned')
assert.equal(m1.pronouns,'she/her')
assert.equal(m1.githubUsername,'demo-sketch')
assert.ok(m1.profileFields.some(f=>f.label==='gitty gitty'&&f.url==='https://github.com/demo-sketch'))
assert.ok(m1.profileFields.some(f=>f.label==='School'&&f.value==='Test School'))
assert.ok(m1.channelRefs.some(ch=>ch.id==='C0159TSJVH8'&&ch.name==='what-is-my-slack-id'))
assert.ok(m1.extra['Seen in'].includes('#what-is-my-slack-id'))
assert.equal(queued,1)

const resCh=await c.resolveMemberChannels(id)
assert.ok(resCh.resolved>=1)

c.leave(id)
assert.equal(get(id),null)
console.log('Auto-import: read-only GET, custom fields, channel resolution, bot filtering and removal passed')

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

const ext=extractProfileFields({fields:{Xf9:{value:'https://example.org',alt:'Site'},XfE:{value:'secret@example.org',alt:''}}},{Xf9:'Random Label',XfE:'Email'})
assert.equal(ext.profileFields.length,1)
assert.equal(ext.profileFields[0].label,'Random Label')
assert.equal(ext.privateExtras.Email,'secret@example.org')

const toks=parseChannelTokens('#C0159TSJVH8, <#C0M8PUPU6|blueprint>, #demo')
assert.ok(toks.some(t=>t.id==='C0159TSJVH8'&&t.name===''))
assert.ok(toks.some(t=>t.id==='C0M8PUPU6'&&t.name==='blueprint'))
assert.ok(toks.some(t=>t.name==='demo'))
console.log('Direct refresh, custom fields, channel tokens and SlackScan format checks passed')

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
// Verify manual link deletion persists and stale scan reply still updates details
const cur3=get(id)
db.prepare('INSERT OR REPLACE INTO roster VALUES(?,?)').run(id,JSON.stringify({...cur3,replyTs:'9999999999999999',hca:'verified',links:[],manualEdits:{links:true}}))
await c.reask(id,['details','scan'])
const afterStale=get(id)
assert.equal(afterStale.hca,'verified','Newer HCA must not be overwritten by older SlackScan reply')
assert.equal(afterStale.pronouns,'she/her','Details must still update even when SlackScan reply is older')
assert.equal(afterStale.links.length,0,'Manually cleared links must stay cleared')
assert.equal(nonGetCalls,0)
assert.deepEqual(parseGithubInput('https://github.com/adityarai0133-rajput'),{repoUrl:'',username:'adityarai0133-rajput',email:''})
assert.deepEqual(parseGithubInput('user:adityarai0133-rajput'),{repoUrl:'',username:'adityarai0133-rajput',email:''})
assert.deepEqual(parseGithubInput('owner/repo'),{repoUrl:'https://github.com/owner/repo',username:'owner',email:''})
assert.deepEqual(parseGithubInput('bhavanasrinamthabad1809@gmail.com'),{repoUrl:'',username:'',email:'bhavanasrinamthabad1809@gmail.com'})
env.noThreads=true
const noThreadRes=await c.reask(id,['details','scan','ships'])
env.noThreads=false
assert.equal(noThreadRes.ok,true)
assert.ok(noThreadRes.customFields>=3,'Custom Slack fields must still load when no recent scan thread exists')
assert.equal(nonGetCalls,0)
console.log('Missing scope recovery, stale-scan detail merge, no-thread profile refresh and zero-message verification passed')
