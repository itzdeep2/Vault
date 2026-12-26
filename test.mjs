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
const js=readFileSync('app.js','utf8')
process.chdir(mkdtempSync(tmpdir()+'/vault-'))
const origin='https://vault.example',owner='UOWNER01',member='UMEMBER1'
Object.assign(process.env,{ORIGIN:origin,ADMIN_SLACK_ID:owner,CLIENT_ID:'fake',CLIENT_SECRET:'fake',SHIPS_UMEMBER1:'mock',PORT:'0'})
let who=owner,verified=true,calls=0
global.fetch=async url=>{
 if(url.endsWith('/token'))return Response.json({access_token:'dummy'})
 if(url.endsWith('/userinfo'))return Response.json({sub:who,slack_id:who,email:'member@example.org',email_verified:verified,verification_status:'needs_submission'})
 assert(url.endsWith('/me'));calls++
 return Response.json([{description:'Test ship',code_url:'javascript:alert(1)',hours:3}])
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
 const data=(await call('/api',user)).data
 assert.equal(data.people[0].projects[0].code_url,'')
 assert.equal(data.keys.length,0)
 const nodes={},ctx=vm.createContext({document:{querySelector:s=>nodes[s]??={}}})
 vm.runInContext(js.slice(0,js.lastIndexOf('load()')),ctx)
 data.people.push({...data.people[0],trust:'Trusted'},{...data.people[0],hca:'unknown'})
 ctx.fixture=data
 vm.runInContext("d=fixture;filters={hca:['needs_submission'],trust:['Banned']};render()",ctx)
 assert.match(nodes['#count'].textContent,/1 of 3/)
 await call('/label',admin,{key:'trust:Banned',label:'Review'})
 assert.equal((await call('/api',user)).data.labels['trust:Banned'],'Review')
 await call('/remove',user,{})
 assert.equal((await call('/api',admin)).data.people.length,0)
 await call('/publish',user,b)
 await call('/access',admin,{key,remove:true})
 assert.equal((await call('/api',user)).status,401)
 assert.equal((await call('/api',admin)).data.people.length,0)
 await call('/publish',admin,b)
 await call('/access',admin,{key})
 const limited=(await login(member)).c
 assert.equal((await call('/api',limited)).data.people.length,0)
 assert.equal((await call('/sync',limited,{})).status,403)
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
 console.log('Mock integration and filter checks passed')
}finally{server.close()}
