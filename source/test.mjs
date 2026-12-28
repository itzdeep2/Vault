import assert from 'node:assert/strict'
import {request} from 'node:http'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import vm from 'node:vm'
import {command} from './slack.mjs'
let profile
const context={origin:'https://vault.example',team:'T1',lookup:()=>profile,remove:()=>profile=null,publish:m=>profile=m,canJoin:id=>id==='UAPPROVED'}
const invoke=(text,user_id='UAPPROVED',team_id='T1')=>command({text,user_id,team_id,user_name:'Tester',command:'/vault'},context)
invoke('join');assert.equal(profile,undefined)
invoke('join confirm','UUNKNOWN');assert.equal(profile,undefined)
invoke('join confirm','UAPPROVED','T2');assert.equal(profile,undefined)
invoke('join confirm');assert.equal(profile.id,'UAPPROVED');assert.equal(profile.share,false)
invoke('leave @another');assert.ok(profile)
invoke('leave');assert.equal(profile,null)
delete process.env.SLACK_APP_TOKEN
const js=readFileSync('app.js','utf8')
process.chdir(mkdtempSync(tmpdir()+'/vault-'))
const origin='https://vault.example',owner='UOWNER01',member='UMEMBER1'
Object.assign(process.env,{ORIGIN:origin,ADMIN_SLACK_ID:owner,CLIENT_ID:'fake',CLIENT_SECRET:'fake',SHIPS_UMEMBER1:'mock',PORT:'0'})
let who=owner,verified=true,calls=0,rateLimited=false
let mockRepoMode=false
global.fetch=async url=>{
 if(url.endsWith('/token'))return Response.json({access_token:'dummy'})
 if(url.endsWith('/userinfo'))return Response.json({sub:who,slack_id:who,email:'member@example.org',email_verified:verified,verification_status:'needs_submission'})
 if(mockRepoMode&&url.includes('/api/v2/ships/lookup?')){
 assert(url.includes(encodeURIComponent('https://github.com/demo-user/cool-app')))
 return Response.json({data:{exists:true,code_url:'https://github.com/demo-user/cool-app',canonical_code_url:'github.com/demo-user/cool-app',ships:[{id:'recABC123456',name:'cool-app',description:'Manual repo hit',program:{name:'Stardance'},code_url:'https://github.com/demo-user/cool-app',hours:9,author:{slack_id:null,github_username:'demo-user'}}],related:[]}})
 }
 if(mockRepoMode&&url.includes('/api/v2/ships?github_username=adityarai0133-rajput')){
 return Response.json({data:[{id:'recPROF99999',name:'profile-app',description:'Profile URL hit',program:{name:'Blueprint'},code_url:'https://github.com/adityarai0133-rajput/profile-app',hours:6,github_stars:4,author:{slack_id:null,github_username:'adityarai0133-rajput'}}],pagination:{next_cursor:null}})
 }
 if(mockRepoMode&&url.includes('/api/v2/search?q=bhavana.demo%40example.org')){
 return Response.json({data:[{id:'recMAIL77777',name:'mail-app',description:'Email search hit',program:{name:'Stardance'},code_url:'https://github.com/bhavana-dev/mail-app',hours:5,github_stars:2,author:{slack_id:null,github_username:'bhavana-dev'}}],pagination:{page:1,per_page:20,total:1}})
 }
 assert(url.includes('/api/v2/users/UMEMBER1/ships?')||url.includes('/api/v2/ships?')||url.includes('/api/v2/autocomplete?'));calls++
 if(rateLimited)return new Response('',{status:429,headers:{'retry-after':'900'}})
 return Response.json({data:[{id:'ship1',description:'Test ship',code_url:'javascript:alert(1)',hours:3,author:{slack_id:member}}],pagination:{next_cursor:null}})
}
const {server}=await import('./server.mjs')
await once(server,'listening')
function call(path,cookie='',body){
 return new Promise((resolve,reject)=>{
 const req=request({host:'127.0.0.1',port:server.address().port,path,method:body?'POST':'GET',headers:{host:'vault.example',cookie,origin,'content-type':'application/json'}},r=>{
 let data='';r.on('data',x=>data+=x);r.on('end',()=>resolve({status:r.statusCode,c:r.headers['set-cookie']?.[0].split(';')[0],url:r.headers.location,data:data.startsWith('<')?data:data&&JSON.parse(data)}))
 });req.on('error',reject);req.end(JSON.stringify(body))
 })
}
async function login(id){
 who=id
 const a=await call('/login')
 return call('/auth/callback?code=test&state='+new URL(a.url).searchParams.get('state'),a.c)
}
try{
 assert.equal((await call('/api')).status,401)
 const admin=(await login(owner)).c
 assert.equal((await login(member)).status,403)
 const key='member@example.org'
 await call('/access',admin,{key,flags:['directory','status']})
 verified=false;assert.equal((await login(member)).status,403);verified=true
 const user=(await login(member)).c
 assert.equal((await call('/access',user,{key:member})).status,403)
 const b={agree:true,share:true,status:true,trust:'Banned',name:'Test',handle:'test',links:[]}
 await call('/publish',user,b)
 await call('/sync',admin,{});await call('/sync',admin,{})
 assert.equal(calls,1)
 assert.equal((await call('/sync-all',admin,{})).status,200)
 assert.equal((await call('/api',admin)).data.syncState.queued,1)
 assert.equal((await call('/sync-own',user,{})).status,200)
 const clock=Date.now
 try{
 Date.now=()=>clock()+601000
 rateLimited=true
 await call('/sync-all',admin,{})
 assert.equal(calls,2)
 assert.equal((await call('/api',admin)).data.syncState.queued,1)
 await call('/sync-all',admin,{})
 assert.equal(calls,2)
 Date.now=()=>clock()+1502000
 rateLimited=false
 await call('/sync-all',admin,{})
 assert.equal(calls,3)
 assert.equal((await call('/api',admin)).data.syncState.queued,0)
 }finally{Date.now=clock;rateLimited=false}
 console.log('Ships queue, retry-after and own sync checks passed')
 const data=(await call('/api',user)).data
 assert.equal(data.people[0].projects[0].code_url,'')
 assert.equal(data.keys.length,0)
 const nodes={},ctx=vm.createContext({document:{querySelector:s=>nodes[s]??={}}})
 vm.runInContext(js.slice(0,js.lastIndexOf('load()')),ctx)
 data.people.push({...data.people[0],trust:'Trusted'},{...data.people[0],hca:'unknown'})
 ctx.fixture=data
 vm.runInContext("d=fixture;modal.insertAdjacentHTML=(_,html)=>modal.innerHTML+=html;modal.showModal=()=>{};view(d.people[0])",ctx)
 assert.doesNotMatch(vm.runInContext("modal.innerHTML",ctx),/Refresh member data/)
 vm.runInContext("d={...fixture,admin:true,demo:false};view(d.people[0])",ctx)
 assert.match(vm.runInContext("modal.innerHTML",ctx),/Refresh member data/)
 assert.equal((await call('/request-again',user,{id:member,fields:['scan']})).status,403)
 console.log('Owner control rendering and non-owner denial passed')
 vm.runInContext("d=fixture;filters={hca:['needs_submission'],trust:['Banned']};render()",ctx)
 assert.match(nodes['#count'].textContent,/1 of 3/)
 await call('/label',admin,{key:'trust:Banned',label:'Review'})
 assert.equal((await call('/api',user)).data.labels['trust:Banned'],'Review')
 const range=vm.runInContext('checkRange',ctx)
 const start=Date.parse('2024-02-29T00:00:00+05:30')*1000
 for(const delta of [0,86399999999])assert.match(range('29/02/24','29/02/24',String(start+delta)),/IST/)
 for(const delta of [-1,86400000000])assert.throws(()=>range('29/02/24','29/02/24',String(start+delta)))
 for(const bad of ['29/02/23','31/04/24','00/00/24','1/02/24','01/03/24',''])assert.throws(()=>range(bad,'29/02/24',String(start)))
 console.log('Date range checks passed')
 ctx.URL=URL;ctx.member=member
 ctx.raw='Slack ID: '+member+'\nDisplay Name: Finch\nHackatime Trust: :green: Banned\nEmail: private@example.org'
 ctx.replyLink='https://hackclub.enterprise.slack.com/archives/C0159TSJVH8/p1700000000000000'
 const parse=()=>vm.runInContext('ownReply(raw,replyLink,member)',ctx)
 assert.deepEqual({...parse()},{name:'Finch',trust:'Banned',ts:'1700000000000000'})
 ctx.raw+='\nSlack ID: UOTHER01'
 assert.throws(parse)
 const update=(ts,id=member)=>call('/publish',user,{...b,trust:'Trusted',source:{id,ts}})
 assert.equal((await update('1700000000000000',owner)).status,403)
 assert.equal((await update('1700000000000000')).status,200)
 assert.equal((await update('1700000000000000')).status,409)
 assert.equal((await update('1600000000000000')).status,409)
 assert.equal((await update('1700000000000001')).status,200)
 const current=(await call('/api',user)).data.people
 assert.equal(current.length,1)
 assert.equal(current[0].trust,'Trusted')
 assert.equal(current[0].projects.length,1)
 console.log('Self-import and ordering checks passed')
 await call('/remove',user,{})
 assert.equal((await call('/api',admin)).data.people.length,0)
 await call('/publish',user,b)
 await call('/access',admin,{key,remove:true})
 assert.equal((await call('/api',user)).status,401)
 assert.equal((await call('/api',admin)).data.people.length,0)
 await call('/publish',admin,b)
 await call('/access',admin,{key})
 const limited=(await login(member)).c
 assert.equal((await call('/lock',limited,{})).status,403)
 assert.equal((await call('/api',limited)).data.people.length,0)
 assert.equal((await call('/sync',limited,{})).status,403)
 assert.equal((await call('/sync-all',limited,{})).status,403)
 assert.equal((await call('/sync-own',limited,{})).status,400)
 assert.equal((await call('/label',limited,{key:'trust:Banned'})).status,403)
 await call('/access',admin,{key,flags:['directory']})
 const restricted=(await call('/api',limited)).data
 assert.equal(restricted.people[0].trust,'Not shared')
 assert.equal(restricted.people[0].hca,'Not shared')
 assert.deepEqual(restricted.labels,{})
 assert.deepEqual(restricted.audit,[])
 await call('/access',admin,{key,flags:['directory','status']})
 assert.equal((await call('/api',limited)).data.people[0].trust,'Banned')
 await call('/access',admin,{key,remove:true})
 assert.equal((await call('/api',limited)).status,401)
 console.log('Slack command, permission and revocation checks passed')
 const other=(await login(owner)).c
 assert.equal((await call('/session',other)).status,200)
 assert.equal((await call('/lock',admin,{})).status,200)
 assert.equal((await call('/session',other)).status,401)
 assert.equal((await call('/session',admin)).status,200)
 const time=Date.now
 try{
 Date.now=()=>time()+901000
 assert.equal((await call('/session',admin)).status,200)
 Date.now=()=>time()+72*3600000+1000
 assert.equal((await call('/session',admin)).status,401)
 assert.equal((await call('/api',admin)).status,401)
 }finally{Date.now=time}
 const newer=(await login(owner)).c
 assert.equal((await call('/logout',newer,{})).status,200)
 assert.equal((await call('/api',newer)).status,401)
 const projects=vm.runInContext('projectsPage',ctx)
 nodes['#findproject']={value:'Test ship'}
 nodes['#program']={value:''}
 nodes['#order']={value:'Newest'}
 projects()
 assert.match(nodes['.cards'].innerHTML,/Test ship/)
 console.log('Project rendering, 72-hour expiry, sign-out and session controls passed')
 const adminData=(await call('/api',(await login(owner)).c)).data
 ctx.fixture=adminData
 vm.runInContext('d=fixture',ctx)
 for(const [section,expected] of [['Individual Lookup','Individual lookup'],['JSON Import','Import my JSON profile'],['SlackScan Import','Import my SlackScan reply'],['Ships Sync','Ships sync'],['Activity History','Activity history'],['Access Control','Access control'],['Settings','Session security']]){
 ctx.section=section
 ctx.document.querySelectorAll=()=>[]
 vm.runInContext('page=section;render()',ctx)
 assert.ok(nodes.main.innerHTML.includes(expected),section)
 assert.ok(nodes.nav.innerHTML.includes(section),section)
 }
 const parseContacts=vm.runInContext('contactsFromJSON',ctx)
 const example=[{username:'nova',slack_id:'UDEMO001'},{username:'nova',slack_id:'UDEMO002'}]
 assert.equal(parseContacts(JSON.stringify(example)).length,2)
 assert.throws(()=>parseContacts(JSON.stringify([example[0],example[0]])))
 assert.throws(()=>parseContacts('["nova"]'))
 const ownJson=vm.runInContext('parseOwnJson',ctx)
 const record={id:owner,name:'My profile',handle:'mine',email:'ignored@example.org',trust:'ignored',links:[{title:'Project',url:'https://example.org'}]}
 assert.deepEqual(Object.keys(ownJson(JSON.stringify(record),owner)).sort(),['handle','links','name'])
 assert.throws(()=>ownJson(JSON.stringify([record]),owner))
 assert.throws(()=>ownJson(JSON.stringify({...record,id:member}),owner))
 assert.throws(()=>ownJson(JSON.stringify({...record,links:[{title:'X',url:'javascript:alert(1)'}]}),owner))
 const lookup=vm.runInContext('matchSharedRecord',ctx)
 assert.equal(lookup('@test',adminData.people).length,1)
 assert.equal(lookup('UUNKNOWN',adminData.people).length,0)
 const settingsAdmin=(await login(owner)).c
 await call('/access',settingsAdmin,{key})
 const settingsMember=(await login(member)).c
 assert.equal((await call('/settings',settingsMember,{hours:12})).status,403)
 assert.equal((await call('/settings',settingsAdmin,{hours:100})).status,400)
 assert.equal((await call('/settings',settingsAdmin,{hours:24})).status,200)
 assert.equal((await call('/api',settingsAdmin)).data.sessionHours,24)
 assert.ok((await call('/api',settingsAdmin)).data.audit.some(a=>a.action.includes('Session duration changed')))
 try{
 const clock=Date.now;Date.now=()=>clock()+25*3600000
 try{assert.equal((await call('/session',settingsAdmin)).status,401)}finally{Date.now=clock}
 }finally{}
 console.log('Seven dashboard sections, self JSON validation, lookup and settings checks passed')
 ctx.fixture=adminData
 ctx.fetch=async()=>{throw Error('offline')}
 vm.runInContext('d=fixture',ctx)
 await vm.runInContext('checkSession()',ctx)
 assert.equal(vm.runInContext('d.id',ctx),owner)
 ctx.fetch=async()=>({status:401,ok:false})
 nodes.dialog.close=()=>{}
 await vm.runInContext('checkSession()',ctx)
 assert.equal(vm.runInContext('d',ctx),null)
 console.log('Temporary network interruption and actual session denial passed')

 // New tests: verbatim custom fields, pencil edit icon, member-update, Ships similarity matching
 const {scoreGithubCandidate,buildShipsQueries}=await import('./server.mjs')
 const sim=scoreGithubCandidate('demo-user-sketch',{handle:'demo.user',name:'Demo',extra:{Email:'demo.user@example.org'}})
 assert.ok(sim>=0.85,'Expected high similarity, got '+sim)
 const qs=buildShipsQueries({handle:'demo.user',name:'Demo',extra:{Email:'demo.user@example.org'}})
 assert.ok(qs.includes('demo'))
 await call('/publish',settingsMember,b)
 const memberEditRes=await call('/member-update',settingsAdmin,{
 id:member,name:'Test',handle:'test.handle',pronouns:'she/her',githubUsername:'demo-user-sketch',
 links:[{title:'Portfolio',url:'https://example.org'}],
 profileFields:[{label:'gitty gitty',value:'my git',url:'https://github.com/demo-user-sketch'},{label:'School',value:'Example School',url:''}]
 })
 assert.equal(memberEditRes.status,200)
 const badEdit=await call('/member-update',settingsAdmin,{id:member,name:'Test',handle:'test',profileFields:[{label:'bad',value:'x',url:'javascript:alert(1)'}]})
 assert.equal(badEdit.status,400)
 const nonAdminEdit=await call('/member-update',settingsMember,{id:member,name:'Hack',handle:'hack'})
 assert.equal(nonAdminEdit.status,403)
 const afterEdit=(await call('/api',settingsAdmin)).data.people.find(p=>p.id===member)
 assert.equal(afterEdit.pronouns,'she/her')
 assert.equal(afterEdit.githubUsername,'demo-user-sketch')
 assert.equal(afterEdit.profileFields[0].label,'gitty gitty')
 assert.equal(afterEdit.profileFields[0].url,'https://github.com/demo-user-sketch')
 vm.runInContext("d={...fixture,admin:true,demo:false};view(d.people[0])",ctx)
 assert.match(vm.runInContext("modal.innerHTML",ctx),/data-do="edit /)
 // Manual repo lookup + Otter link + security checks
 mockRepoMode=true
 const badRepo=await call('/ships-lookup-repo',settingsAdmin,{id:member,repoUrl:'javascript:alert(1)'})
 assert.equal(badRepo.status,400)
 const deniedRepo=await call('/ships-lookup-repo',settingsMember,{id:member,repoUrl:'demo-user/cool-app'})
 assert.equal(deniedRepo.status,403)
 // Earlier 429 test set limits['ships_rl'] to clock+1501s; confirm guard blocks before expiry
 const blockedRepo=await call('/ships-lookup-repo',settingsAdmin,{id:member,repoUrl:'demo-user/cool-app'})
 assert.equal(blockedRepo.status,429)
 const repoClock=Date.now
 try{
 Date.now=()=>repoClock()+1505000
 const goodRepo=await call('/ships-lookup-repo',settingsAdmin,{id:member,repoUrl:'demo-user/cool-app'})
 assert.equal(goodRepo.status,200)
 assert.equal(goodRepo.data.found,1)
 const profUrl=await call('/ships-lookup-repo',settingsAdmin,{id:member,repoUrl:'https://github.com/adityarai0133-rajput'})
 assert.equal(profUrl.status,200)
 assert.equal(profUrl.data.found,1)
 assert.equal(profUrl.data.ownerName,'adityarai0133-rajput')
 const mailRes=await call('/ships-lookup-email',settingsAdmin,{id:member,email:'bhavana.demo@example.org'})
 assert.equal(mailRes.status,200)
 assert.equal(mailRes.data.found,1)
 const mailDenied=await call('/ships-lookup-email',settingsMember,{id:member,email:'bhavana.demo@example.org'})
 assert.equal(mailDenied.status,403)
 }finally{Date.now=repoClock}
 const repoUpdated=(await call('/api',settingsAdmin)).data.people.find(p=>p.id===member)
 assert.ok(repoUpdated.githubRepos.includes('https://github.com/demo-user/cool-app'))
 assert.ok(repoUpdated.projects.some(p=>p.id==='recABC123456'&&p.description==='Manual repo hit'))
 assert.ok(repoUpdated.projects.some(p=>p.id==='recPROF99999'&&p.stars===4))
 assert.equal(repoUpdated.githubUsername,'adityarai0133-rajput')
 assert.ok(repoUpdated.projects.some(p=>p.id==='recMAIL77777'&&p.description==='Email search hit'))
 ctx.repoFix=repoUpdated
 vm.runInContext("d={...fixture,admin:true,demo:false};view(repoFix)",ctx)
 assert.match(vm.runInContext("modal.innerHTML",ctx),/search\.shymike\.dev\/project\/recABC123456/)
 assert.match(vm.runInContext("modal.innerHTML",ctx),/data-do="repo-lookup /)
 mockRepoMode=false
 console.log('Custom fields, pencil edit, manual repo lookup, Otter links and Ships similarity checks passed')
 // Bulk JSON Queue (20 MB limit, dedup, USLACK skip, admin-only, controls)
 const big250=Array.from({length:250},(_,i)=>({username:'u'+i,slack_id:'UBULK'+String(i).padStart(6,'0')}))
 assert.equal(parseContacts(JSON.stringify(big250)).length,250)
 const deniedBulk=await call('/bulk-import-json',settingsMember,big250)
 assert.equal(deniedBulk.status,403)
 const deniedBulkSt=await call('/bulk-status',settingsMember,{})
 assert.equal(deniedBulkSt.status,403)
 const deniedBulkCtrl=await call('/bulk-control',settingsMember,{action:'pause'})
 assert.equal(deniedBulkCtrl.status,403)
 const bulkPayload=[...big250,big250[0],{username:'Slack',slack_id:'USLACK'}]
 const bulkOk=await call('/bulk-import-json?options=details,ships',settingsAdmin,bulkPayload)
 assert.equal(bulkOk.status,200)
 assert.equal(bulkOk.data.queued,250)
 assert.equal(bulkOk.data.duplicates,1)
 assert.equal(bulkOk.data.skippedInvalid,1)
 const bStat=(await call('/bulk-status',settingsAdmin,{})).data
 assert.equal(bStat.pending,250)
 assert.deepEqual(bStat.options,['details','ships'])
 assert.ok(bStat.etaSeconds>0)
 await call('/bulk-control',settingsAdmin,{action:'pause'})
 assert.equal((await call('/bulk-status',settingsAdmin,{})).data.paused,true)
 await call('/bulk-control',settingsAdmin,{action:'resume'})
 assert.equal((await call('/bulk-status',settingsAdmin,{})).data.paused,false)
 await call('/bulk-control',settingsAdmin,{action:'clear-all'})
 assert.equal((await call('/bulk-status',settingsAdmin,{})).data.total,0)
 console.log('Bulk JSON 20 MB queue, USLACK skip, dedup, admin-only and controls passed')
 console.log('Mock integration and filter checks passed')
}finally{server.close()}
