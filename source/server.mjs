import {consent} from './consent.mjs'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
process.umask(0o077)
const env=process.env,demo=process.argv.includes('--demo'),port=Number(env.PORT||3000)
const origin=demo?'http://localhost:'+port:env.ORIGIN,owner=demo?'UDEMO001':env.ADMIN_SLACK_ID
if(!demo&&(!env.CLIENT_ID||!env.CLIENT_SECRET||!/^U[A-Z0-9]{6,}$/.test(owner)||!origin?.startsWith('https://')||new URL(origin).origin!==origin))throw Error('Check .env configuration')
const db=new DatabaseSync(demo?':memory:':'vault-private-recovery.sqlite')
db.exec(`PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS roster(id TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS access(key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS labels(key TEXT PRIMARY KEY,label TEXT);
CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,until INTEGER);`)
const run=(sql,...p)=>db.prepare(sql).run(...p), rows=(sql,...p)=>db.prepare(sql).all(...p)
const list=()=>rows('SELECT data FROM roster').map(r=>JSON.parse(r.data))
const get=id=>JSON.parse(rows('SELECT data FROM roster WHERE id=?',id)[0]?.data||'null')
const save=m=>run('INSERT OR REPLACE INTO roster VALUES(?,?)',m.id,JSON.stringify(m))
const keys=()=>rows('SELECT key FROM access').map(x=>x.key)
const allowed=u=>u.id===owner||!!rows('SELECT 1 FROM grants WHERE key IN (?,?)',u.id,u.email||'').length
const binding=k=>createHash('sha256').update(k).digest('hex')
const rights=['directory','projects','status','sync','categories']
db.exec(`CREATE TABLE IF NOT EXISTS grants(key TEXT PRIMARY KEY, flags TEXT);
CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, expiry INTEGER);
CREATE TABLE IF NOT EXISTS audit(at INTEGER, actor TEXT, action TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value INTEGER);
CREATE TABLE IF NOT EXISTS sync_queue(id TEXT PRIMARY KEY, token TEXT, requested INTEGER);`)
// Legacy invitations are suspended until the owner reviews them.
const permissions=u=>u.id===owner?rights:JSON.parse(rows('SELECT flags FROM grants WHERE key IN (?,?) ORDER BY key=? DESC LIMIT 1',u.id,u.email||'',u.id)[0]?.flags||'[]')
const audit=(u,action)=>{
 run('INSERT INTO audit VALUES(?,?,?)',now(),u.id,action)
 run('DELETE FROM audit WHERE rowid NOT IN (SELECT rowid FROM audit ORDER BY rowid DESC LIMIT 200)')
}
const uid=()=>randomBytes(32).toString('base64url'), sessions=new Map()
const now=()=>Date.now(),hour=3600000
const sessionHours=()=>rows("SELECT value FROM settings WHERE key='sessionHours'")[0]?.value||72
const valid=s=>!!s&&s.end>now()
const attempts=new Map()
function loginAllowed(address){
 const t=now(), entry=attempts.get(address)
 if(entry&&entry.end>t)return ++entry.count<=20
 if(attempts.size>=4096) return false
 attempts.set(address,{count:1,end:t+60000})
 return true
}
setInterval(()=>{for(const [k,v] of sessions)if(!valid(v))sessions.delete(k);for(const [key,val] of attempts)if(val.end<=now())attempts.delete(key)},60000).unref()
if(demo){
 const names=['Nova Finch','Milo Reed','Aria Lake','Sol Park','Luna Ray','Kai Stone','Tess Moss','Ivy West']
 names.forEach((name,i)=>{
 const id='UDEMO00'+(i+1)
 if(i){run('INSERT INTO access VALUES(?)',id);run('INSERT INTO grants VALUES(?,?)',id,'[]')}
 save({id,name,handle:name.split(' ')[0].toLowerCase(),links:[],hca:['verified_eligible','needs_submission','verified','pending_review'][i%4],trust:['Trusted','Banned','Not shared'][i%3],share:true,updated:now()-hour*(i+1),projects:Array.from({length:1+(i*3)%5},(_,j)=>({ysws:['Blueprint','Stardance','Advent'][j%3],description:['Pocket weather station','A tiny pixel editor','Circuit journal','Custom macro pad','Cloud sketches'][j],hours:j+2,github_username:'demo-'+i}))})
 })
}
const clean=(x,n=100)=>typeof x==='string'?x.trim().slice(0,n):''
function safe(x){try{const u=new URL(x);if(u.protocol==='https:'&&!u.username&&!u.password)return u.href}catch{}return ''}
const until=id=>rows('SELECT until FROM limits WHERE id=?',id)[0]?.until||0
const delay=(id,t)=>run('INSERT OR REPLACE INTO limits VALUES(?,?)',id,Math.max(until(id),t))
const connected=m=>!!m?.share
const pending=()=>rows('SELECT * FROM sync_queue ORDER BY requested,id')
const dequeue=id=>run('DELETE FROM sync_queue WHERE id=?',id)
const queue=m=>run('INSERT OR IGNORE INTO sync_queue VALUES (?,?,?)',m.id,m.token||'',now())
function cleanQueue(){
 for(const entry of pending()){const m=get(entry.id);if(!connected(m)||(m.token||'')!==entry.token)dequeue(entry.id)}
}
let active=false
async function sync(manual,target){
 if(active)return 'Sync already running'
 if(until('*')>now())return 'Next sync available '+new Date(until('*')).toISOString()
 active=true
 let count=0,failed=0
 try{
 cleanQueue()
 const ids=new Set(pending().map(e=>e.id))
 const candidates=list().sort((a,b)=>Number(ids.has(b.id))-Number(ids.has(a.id))||(a.updated||0)-(b.updated||0))
 for(const m of candidates){
 if(target&&target!==m.id)continue
 if(!connected(m)||until(m.id)>now()||(!manual&&!ids.has(m.id)&&now()-(m.updated||0)<hour))continue
 if(demo){m.updated=now();save(m);dequeue(m.id);count++;break}
 delay('*',now()+61000)
 delay(m.id,now()+600000)
 try{
 const records=new Map()
 let cursor='',pages=0
 do{
 if(pages++)await new Promise(resolve=>setTimeout(resolve,1300))
 if(get(m.id)?.token!==m.token)break
 const endpoint=new URL('https://ships.hackclub.com/api/v2/users/'+encodeURIComponent(m.id)+'/ships')
 endpoint.searchParams.set('limit','100')
 if(cursor)endpoint.searchParams.set('cursor',cursor)
 const r=await fetch(endpoint.href,{signal:AbortSignal.timeout(20000),redirect:'error'})
 if(r.status===429||r.headers.get('x-ratelimit-remaining')==='0'){
 const wait=r.headers.get('retry-after'),reset=Number(r.headers.get('x-ratelimit-reset'))
 const retry=wait!==null&&Number.isFinite(Number(wait))?now()+Math.max(0,Number(wait))*1000:Date.parse(wait||'')
 delay('*',Math.max(now()+60000,retry||0,reset>1e12?reset:reset*1000||0))
 }
 if(r.status===429){audit({id:m.id},'Ships rate limited; retry scheduled');if(ids.has(m.id))return 'Rate limited. Queue retained.';throw Error()}
 if(!r.ok)throw Error()
 const page=await r.json()
 if(!Array.isArray(page.data)||!page.pagination)throw Error()
 for(const p of page.data){
 if(!p.id||p.author?.slack_id&&p.author.slack_id!==m.id)throw Error()
 records.set(p.id,{...p,ysws:p.program?.name,description:p.description||p.name,screenshot_url:p.screenshots?.[0]?.url,github_username:p.author?.github_username,approved_at:Date.parse(p.approved_at)/1000})
 }
 cursor=page.pagination.next_cursor
 if(cursor&&(pages>=100||r.headers.get('x-ratelimit-remaining')==='0')){queue(m);return 'Ships pagination paused. Queue retained.'}
 }while(cursor)
 const data=[...records.values()]
 const current=get(m.id)
 if(current?.share&&current.token===m.token){
 current.projects=data.map(p=>({id:clean(p.id),stars:Number(p.github_stars)||0,ysws:clean(p.ysws),hours:Number(p.hours)||0,description:clean(p.description,6000),code_url:safe(p.code_url),demo_url:safe(p.demo_url),github_username:clean(p.github_username),approved_at:Number(p.approved_at)||null,screenshot_url:safe(p.screenshot_url)}))
 current.updated=now();current.error=false;save(current);count++;audit({id:m.id},'Ships sync completed · '+current.projects.length+' projects')
 }
 }catch{failed++;audit({id:m.id},'Ships sync failed; previous snapshot retained');const c=get(m.id);if(c?.share&&c.token===m.token){c.error=true;save(c)}}
 dequeue(m.id)
 break
 }
 return failed?'Ships unavailable. Check key or retry later.':count?'Updated '+count+' profiles':'No connected profiles due yet'
 }finally{active=false}
}
const requests=consent({db,env,get,save,queue,audit})
setInterval(()=>sync(false).catch(()=>console.error('Sync failed')),65000).unref()
if(!demo&&env.SLACK_APP_TOKEN&&env.SLACK_TEAM_ID){
 const {connect}=await import('./slack.mjs')
 const start=()=>connect(env.SLACK_APP_TOKEN,{
   origin,team:env.SLACK_TEAM_ID,lookup:get,canJoin:id=>allowed({id}),
   publish:m=>save({...m,grant:binding(m.id),token:uid()}),
   remove:requests.leave,feedback:requests.feedback,answer:requests.answer,
   once:(key,fn)=>{
     if(!key)return 'Invalid command.'
     run('DELETE FROM receipts WHERE expiry<?',now())
     return run('INSERT OR IGNORE INTO receipts VALUES(?,?)',binding(key),now()+600000).changes?fn():'Already received.'
   }
 }).catch(()=>{console.error('Slack unavailable. Retrying in one minute.');setTimeout(start,60000)})
 start()
}
const auth='https://auth.hackclub.com/oauth/',redirect_uri=origin+'/auth/callback',client_id=env.CLIENT_ID
const cookie=demo?'vault':'__Host-vault'
const assets={'/flag.png':'flag.png','/':'index.html','/app.js':'app.js','/style.css':'style.css'}
export const server=createServer(async(req,res)=>{
 let url
 try{url=new URL(req.url,'http://localhost')}catch{return res.writeHead(400).end()}
 const path=url.pathname,q=url.searchParams
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()')
 res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
 res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer')
 const send=(obj,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))}
 const go=to=>{res.writeHead(302,{Location:to});res.end()}
 const deny=()=>{
 if(path!=='/auth/callback')return send({error:'Access denied'},403)
 res.writeHead(403,{'Content-Type':'text/html; charset=utf-8'})
 res.end('<!doctype html><title>Access denied</title><link rel="stylesheet" href="/style.css"><main><h1>Access denied</h1><a href="/login">Sign in with another account</a></main>')
}
 const sid=req.headers.cookie?.split('; ').find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1)
 const s=sessions.get(sid)
 function session(data,ttl){
 sessions.delete(sid);const k=uid();sessions.set(k,{...data,last:now(),issued:now(),end:now()+ttl})
 res.setHeader('Set-Cookie',cookie+'='+k+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+Math.floor(ttl/1000)+(demo?'':'; Secure'))
 }
 try{
 if(req.headers.host!==new URL(origin).host)return deny()
 if(Object.hasOwn(assets,path)){
 res.setHeader('Content-Type',path==='/'?'text/html; charset=utf-8':path.endsWith('js')?'text/javascript':path.endsWith('.png')?'image/png':'text/css')
 return res.end(readFileSync(assets[path]))
 }
 if(!demo&&path==='/login'){
 if(req.method!=='GET')return deny()
 const address=env.TRUST_CLOUDFLARE==='1'?req.headers['cf-connecting-ip']||req.socket.remoteAddress:req.socket.remoteAddress
 if(!loginAllowed(address)||sessions.size>=5000){res.setHeader('Retry-After','60');return send({error:'Try again in one minute'},429)}
 const state=uid(),verifier=uid()
 session({state,verifier},600000)
 return go(auth+'authorize?'+new URLSearchParams({client_id,redirect_uri,state,response_type:'code',scope:'openid email slack_id verification_status',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}))
 }
 if(!demo&&path==='/auth/callback'){
 if(!s?.state||s.end<now()||s.state!==q.get('state')||!q.get('code'))return deny()
 sessions.delete(sid)
 const post=await fetch(auth+'token',{signal:AbortSignal.timeout(12000),method:'POST',redirect:'error',body:new URLSearchParams({client_id,redirect_uri,client_secret:env.CLIENT_SECRET,grant_type:'authorization_code',code:q.get('code'),code_verifier:s.verifier})})
 const token=(await post.json()).access_token
 if(!post.ok||!token)return deny()
 const info=await fetch(auth+'userinfo',{signal:AbortSignal.timeout(12000),redirect:'error',headers:{Authorization:'Bearer '+token}})
 const p=await info.json()
 if(!info.ok||!p.sub||!/^U[A-Z0-9]{6,}$/.test(p.slack_id))return deny()
 const user={id:p.slack_id,email:p.email_verified===true?clean(p.email,254).toLowerCase():'',hca:clean(p.verification_status)||'Unknown'}
 if(!allowed(user))return deny()
 session({user},sessionHours()*hour);audit(user,'Signed in');return go('/')
 }
 const u=demo?{id:owner,hca:'verified_eligible'}:valid(s)&&s.user
 if(!u||!allowed(u))return send({login:true},401)
 const admin=u.id===owner
 if(path==='/session'&&req.method==='GET')return send({flags:permissions(u),id:u.id})
 if(s&&path==='/api'&&req.method==='GET')s.last=now()
 if(path==='/api'&&req.method==='GET'){
 const flags=permissions(u),can=x=>flags.includes(x)
 const people=list().filter(m=>m.id===u.id||can('directory')).map(row=>{
 const {id,name,handle,bio,links,hca,trust,share,projects,updated,error,replyTs}=row
 const m={id,name,handle,bio,links,hca,trust,share,projects,updated,error,replyTs}
 if(m.id===u.id||admin)m.extra=row.extra||{}
 if(m.id!==u.id){
 delete m.replyTs
 if(!can('projects')){m.projects=[];m.updated=0;m.error=false;m.share=false}
 if(!can('status')){m.trust=m.hca='Not shared'}
 }
 return m
 })
 cleanQueue()
 return send({admin,flags,demo,expiresAt:s?.end,sessionHours:sessionHours(),id:u.id,hca:u.hca,connected:true,people,invites:admin?requests.status():undefined,
 syncState:{ownQueued:pending().some(e=>e.id===u.id),...(can('sync')?{queued:pending().length,connected:list().filter(connected).length,active,next:until('*')}: {})},
 labels:can('status')?Object.fromEntries(rows('SELECT * FROM labels').map(r=>[r.key,r.label])):{},
 keys:admin?keys():[],grants:admin?Object.fromEntries(rows('SELECT * FROM grants').map(r=>[r.key,JSON.parse(r.flags)])):{},
 audit:admin?rows('SELECT * FROM audit ORDER BY rowid DESC LIMIT 20'):[]})
 }
 if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return deny()
 let body=''
 req.setEncoding('utf8')
 for await(const chunk of req){body+=chunk;if(body.length>16000)return deny()}
 const b=JSON.parse(body)
 if(!allowed(u)||(!demo&&(sessions.get(sid)!==s||!valid(s))))return deny()
 if(s)s.last=now()
 if(path==='/request-again'){
 if(!admin||demo)return deny()
 try{await requests.reask(b.id,b.fields);return send({message:'Permission request sent. Waiting for the member.'})}
 catch(e){return send({error:e.message},400)}
 }
 if(path==='/invite-preview'||path==='/invite-send'){
 if(!admin||demo)return deny()
 try{
 if(path==='/invite-preview')return send(await requests.preview(b))
 requests.send(b.key);return send({message:'Invitation job started. Refresh for progress.'})
 }catch(e){return send({error:e.message},400)}
 }
 if(path==='/logout'){
 sessions.delete(sid)
 res.setHeader('Set-Cookie',cookie+'=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax'+(demo?'':'; Secure'))
 audit(u,'Signed out')
 }else if(path==='/activity'){
 return send({ok:true})
 }else if(path==='/settings'){
 if(!admin)return deny()
 if(![12,24,48,72].includes(b.hours))return send({error:'Invalid session duration'},400)
 run('INSERT OR REPLACE INTO settings VALUES(?,?)','sessionHours',b.hours)
 for(const v of sessions.values())if(v.user)v.end=Math.min(v.end,v.issued+b.hours*hour)
 audit(u,'Session duration changed to '+b.hours+' hours')
 }else if(path==='/lock'){
 if(!admin)return deny()
 for(const k of sessions.keys())if(k!==sid)sessions.delete(k)
 audit(u,'Ended other browser sessions')
 }
 else if(path==='/remove'){requests.leave(u.id);audit(u,'Shared profile removed')}
 else if(path==='/publish'){
 const prev=get(u.id),name=clean(b.name,60),handle=clean(b.handle,40),share=b.share===true
 if(!name||!handle||!Array.isArray(b.links)||b.agree!==true)return deny()
 const links=b.links.slice(0,10).map(l=>({title:clean(l.title,60),url:safe(l.url)}))
 if(links.some(l=>!l.title||!l.url))return send({error:'Each link needs a title and HTTPS URL'},400)
 let replyTs=prev?.replyTs||''
 if(b.source!=null){
 const {id,ts}=b.source
 if(id!==u.id||typeof ts!=='string'||!/^\d{16}$/.test(ts)||Number(ts)>now()*1000)return deny()
 if(ts<=replyTs)return send({error:'An equal or newer reply is already saved. Refresh your profile.'},409)
 replyTs=ts
 }
 const keep=share&&prev?.share
 save({id:u.id,replyTs,...(b.retain===true&&prev?.extra?{extra:prev.extra}:{}),grant:binding(allowed({id:u.id})?u.id:u.email),name,handle,bio:clean(b.bio,280),hca:b.status?u.hca:'Not shared',trust:clean(b.trust,50)||'Not shared',links,share,token:uid(),projects:keep?prev.projects:[],updated:keep?prev.updated:0})
 audit(u,b.source?'Own SlackScan preview published':'Own profile published')
 }else if(path==='/sync-own'){
 const m=get(u.id)
 if(!connected(m))return send({error:'Publish your profile with Ships sharing enabled first.'},400)
 queue(m)
 audit(u,'Queued own Ships projects')
 return send({message:await sync(true,u.id)})
 }else if(path==='/sync-all'){
 if(!permissions(u).includes('sync'))return deny()
 cleanQueue()
 for(const m of list().filter(connected))queue(m)
 audit(u,'Queued shared Ships projects')
 if(!pending().length)return send({message:'No profiles have chosen to share projects.'})
 const message=await sync(false)
 return send({message:message+' · '+pending().length+' remaining in queue'})
 }else if(path==='/sync'){
 if(!permissions(u).includes('sync'))return deny()
 audit(u,'Requested Ships sync')
 return send({message:await sync(true)})
 }
 else if(path==='/label'){
 if(!permissions(u).includes('categories'))return deny()
 audit(u,'Category edit requested')
 if(!list().some(m=>['hca','trust'].some(f=>f+':'+m[f]===b.key&&m[f]!=='Not shared')))return deny()
 run('INSERT OR REPLACE INTO labels VALUES(?,?)',b.key,clean(b.label,40))
 }else if(path==='/access'){
 if(!admin)return deny()
 const k=clean(b.key,254),key=k.includes('@')?k.toLowerCase():k.toUpperCase()
 if(!/^(U[A-Z0-9]{6,}|[^\s@]+@[^\s@]+\.[^\s@]+)$/.test(key)||key===owner)return send({error:'Enter a valid Slack member ID or email'},400)
 if(b.remove){
 run('DELETE FROM grants WHERE key=?',key)
 run('DELETE FROM access WHERE key=?',key)
 audit(u,'Revoked '+key)
 for(const m of list())if(m.grant===binding(key)||m.id===key)requests.leave(m.id)
 if(!key.includes('@'))requests.leave(key)
 for(const [k,v] of sessions)if(v.user&&!allowed(v.user))sessions.delete(k)
 }else{
 const flags=rights.filter(f=>Array.isArray(b.flags)&&b.flags.includes(f))
 if(flags.includes('categories')&&(!flags.includes('status')||!flags.includes('directory')))return send({error:'Categories requires directory and status access'},400)
 if((flags.includes('projects')||flags.includes('status'))&&!flags.includes('directory'))return send({error:'Enable directory access first'},400)
 run('INSERT OR IGNORE INTO access VALUES(?)',key)
 run('INSERT OR REPLACE INTO grants VALUES(?,?)',key,JSON.stringify(flags))
 audit(u,'Saved '+key+' · '+(flags.join(', ')||'own profile only'))
 }
 }else return deny()
 send({ok:true})
 }catch{send({error:'Request failed. Check configuration and try again.'},400)}
}).listen(port,'127.0.0.1',()=>console.log('Vault',origin))
