import {consent,safeHttps,extractGithubFromUrl,normalizeGithubRepo,parseGithubInput,isPrivateFieldLabel} from './consent.mjs'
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
CREATE TABLE IF NOT EXISTS sync_queue(id TEXT PRIMARY KEY, token TEXT, requested INTEGER);
CREATE TABLE IF NOT EXISTS bulk_queue(id TEXT PRIMARY KEY, username TEXT, state TEXT DEFAULT 'pending', error TEXT DEFAULT '', attempts INTEGER DEFAULT 0, updated INTEGER);
CREATE INDEX IF NOT EXISTS idx_bulk_state ON bulk_queue(state);`)
// Reset any interrupted bulk jobs back to pending after restart.
run("UPDATE bulk_queue SET state='pending' WHERE state='processing'")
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
 save({id,name,handle:name.split(' ')[0].toLowerCase(),links:[],githubRepos:[],profileFields:[{id:'school',label:'School',value:'Hack High',alt:'',url:''}],channelRefs:[{id:'C0159TSJVH8',name:'what-is-my-slack-id'}],hca:['verified_eligible','needs_submission','verified','pending_review'][i%4],trust:['Trusted','Banned','Not shared'][i%3],share:true,updated:now()-hour*(i+1),projects:Array.from({length:1+(i*3)%5},(_,j)=>({ysws:['Blueprint','Stardance','Advent'][j%3],description:['Pocket weather station','A tiny pixel editor','Circuit journal','Custom macro pad','Cloud sketches'][j],hours:j+2,github_username:'demo-'+i}))})
 })
}
const clean=(x,n=100)=>typeof x==='string'?x.trim().slice(0,n):''
function safe(x){return safeHttps(x)}
const until=id=>rows('SELECT until FROM limits WHERE id=?',id)[0]?.until||0
const delay=(id,t)=>run('INSERT OR REPLACE INTO limits VALUES(?,?)',id,Math.max(until(id),t))
const connected=m=>!!m?.share
const pending=()=>rows('SELECT * FROM sync_queue ORDER BY requested,id')
const dequeue=id=>run('DELETE FROM sync_queue WHERE id=?',id)
const queue=m=>run('INSERT OR IGNORE INTO sync_queue VALUES (?,?,?)',m.id,m.token||'',now())
function cleanQueue(){
 for(const entry of pending()){const m=get(entry.id);if(!connected(m)||(m.token||'')!==entry.token)dequeue(entry.id)}
}

// ---------------------------------------------------------------------------
// Ships API v2 Sliding-Window Rate Limiter (strictly <= 50 req / 2 min)
// Separate 'ships_rl' (HTTP 429/exhausted) from '*' (inter-sync cooldown)
// so Steps 2/3 and manual owner lookups work inside the window.
// ---------------------------------------------------------------------------
const SHIPS_WINDOW_MS=120000
const SHIPS_MAX_PER_WINDOW=50
const shipsReqTimes=[]
function pruneShipsWindow(){
 const t=now(),cutoff=t-SHIPS_WINDOW_MS
 for(let i=shipsReqTimes.length-1;i>=0;i--){
 if(shipsReqTimes[i]<=cutoff||shipsReqTimes[i]>t)shipsReqTimes.splice(i,1)
 }
}
function hasShipsBudget(){
 pruneShipsWindow()
 return until('ships_rl')<=now()&&shipsReqTimes.length<SHIPS_MAX_PER_WINDOW
}
function shipsRetrySeconds(){
 pruneShipsWindow()
 const rlWait=Math.max(0,until('ships_rl')-now())
 const winWait=shipsReqTimes.length>=SHIPS_MAX_PER_WINDOW?Math.max(0,shipsReqTimes[0]+SHIPS_WINDOW_MS-now()):0
 return Math.ceil(Math.max(rlWait,winWait)/1000)
}
async function shipsFetch(endpointHref){
 pruneShipsWindow()
 if(until('ships_rl')>now())return {rateLimited:true,status:429}
 if(shipsReqTimes.length>=SHIPS_MAX_PER_WINDOW){
 const waitUntil=shipsReqTimes[0]+SHIPS_WINDOW_MS+1000
 delay('ships_rl',waitUntil)
 return {rateLimited:true,status:429}
 }
 if(shipsReqTimes.length){
 const elapsed=now()-shipsReqTimes[shipsReqTimes.length-1]
 const gap=elapsed>=0?2400-elapsed:0
 if(gap>0&&!demo)await new Promise(r=>setTimeout(r,gap))
 }
 shipsReqTimes.push(now())
 const r=await fetch(endpointHref,{signal:AbortSignal.timeout(20000),redirect:'error'})
 if(r.status===429||r.headers.get('x-ratelimit-remaining')==='0'){
 const wait=r.headers.get('retry-after'),reset=Number(r.headers.get('x-ratelimit-reset'))
 const retry=wait!==null&&Number.isFinite(Number(wait))?now()+Math.max(0,Number(wait))*1000:Date.parse(wait||'')
 const untilTs=Math.max(now()+60000,retry||0,reset>1e12?reset:reset*1000||0)
 delay('ships_rl',untilTs)
 delay('*',untilTs)
 }
 return {rateLimited:r.status===429,r,status:r.status}
}

// ---------------------------------------------------------------------------
// Similarity Scoring & Query Generation for Ships v2 /autocomplete
// ---------------------------------------------------------------------------
const normAlnum=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g,'')
function diceCoeff(a,b){
 if(!a||!b)return 0
 if(a===b)return 1
 if(a.length<2||b.length<2)return 0
 const grams=new Map()
 for(let i=0;i<a.length-1;i++){const g=a.slice(i,i+2);grams.set(g,(grams.get(g)||0)+1)}
 let inter=0
 for(let i=0;i<b.length-1;i++){const g=b.slice(i,i+2);const c=grams.get(g)||0;if(c>0){inter++;grams.set(g,c-1)}}
 return (2*inter)/(a.length+b.length-2)
}
export function scoreGithubCandidate(candidate,m){
 const cand=normAlnum(candidate)
 if(!cand)return 0
 const targets=[]
 const h=normAlnum(m.handle)
 if(h)targets.push({v:h,w:1.0})
 const emailLocal=String(m.extra?.Email||'').split('@')[0]||''
 const e=normAlnum(emailLocal)
 if(e&&e!==h)targets.push({v:e,w:0.98})
 const firstWord=normAlnum(String(m.name||m.extra?.['Real name']||'').split(/\s+/)[0]||'')
 if(firstWord&&firstWord.length>=4&&firstWord!==h)targets.push({v:firstWord,w:0.78})
 let best=0
 for(const {v,w} of targets){
 if(!v)continue
 let s=0
 if(cand===v)s=1
 else if(Math.min(cand.length,v.length)>=6&&(cand.startsWith(v)||v.startsWith(cand))){
 s=0.85+0.14*(Math.min(cand.length,v.length)/Math.max(cand.length,v.length))
 }else if(Math.min(cand.length,v.length)>=6&&(cand.includes(v)||v.includes(cand))){
 s=0.78+0.12*(Math.min(cand.length,v.length)/Math.max(cand.length,v.length))
 }else{
 s=diceCoeff(cand,v)*0.82
 if(cand.startsWith(v.slice(0,4))&&v.length>=4)s=Math.max(s,0.52*diceCoeff(cand,v)+0.28)
 }
 best=Math.max(best,s*w)
 }
 return Number(Math.min(1,best).toFixed(3))
}
export function buildShipsQueries(m){
 const out=[]
 const push=q=>{
 const t=String(q||'').trim().toLowerCase().slice(0,64)
 if(t.length>=4&&!out.includes(t))out.push(t)
 }
 const rawHandle=String(m.handle||'').trim().replace(/^@/,'')
 const firstSeg=rawHandle.split(/[._\-\s]+/)[0]||''
 if(firstSeg.length>=4)push(firstSeg)
 const collapsed=normAlnum(rawHandle)
 if(collapsed.length>=4&&collapsed!==firstSeg.toLowerCase())push(collapsed)
 const lettersOnly=firstSeg.replace(/\d+$/,'')
 if(lettersOnly.length>=4)push(lettersOnly)
 const nameFirst=String(m.extra?.['Real name']||m.name||'').trim().split(/\s+/)[0]||''
 if(nameFirst.length>=4&&/^[a-z]/i.test(nameFirst))push(normAlnum(nameFirst))
 const emailLocal=String(m.extra?.Email||'').split('@')[0]||''
 if(emailLocal){
 const eSeg=emailLocal.split(/[._\-\+]+/)[0]||''
 const eNorm=normAlnum(emailLocal)
 if(eSeg.length>=4)push(eSeg)
 if(eNorm.length>=4)push(eNorm)
 }
 return out.slice(0,4)
}
function findProfileGithub(m){
 if(m.githubUsername&&/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(m.githubUsername))return {username:m.githubUsername,source:'profile'}
 for(const rUrl of m.githubRepos||[]){
 const u=extractGithubFromUrl(rUrl)
 if(u)return {username:u,source:'manual-repo-owner'}
 }
 for(const f of m.profileFields||[]){
 const u=extractGithubFromUrl(f.url||f.value||'')
 if(u)return {username:u,source:'profile-field'}
 if(/git(hub|ty)/i.test(f.label||'')&&/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(f.value||''))return {username:f.value.trim(),source:'profile-field'}
 }
 for(const l of m.links||[]){
 const u=extractGithubFromUrl(l.url||'')
 if(u)return {username:u,source:'profile-link'}
 }
 return null
}
function mapShipRecord(p){
 const approvedRaw=typeof p.approved_at==='string'?Date.parse(p.approved_at)/1000:Number(p.approved_at)
 return {
 id:clean(p.id),
 stars:Number(p.github_stars??p.stars)||0,
 ysws:clean(p.ysws||p.program?.name),
 hours:Number(p.hours)||0,
 description:clean(p.description||p.name,6000),
 code_url:safe(p.code_url),
 demo_url:safe(p.demo_url),
 github_username:clean(p.github_username||p.author?.github_username),
 approved_at:Number.isFinite(approvedRaw)&&approvedRaw>0?approvedRaw:null,
 screenshot_url:safe(p.screenshot_url||p.screenshots?.[0]?.url)
 }
}
async function fetchShipsByPath(pathStr,params,memberId,expectedGh,expectedToken){
 const records=new Map()
 let cursor='',pages=0
 do{
 pages++
 if(expectedToken!==undefined&&get(memberId)?.token!==expectedToken)break
 const endpoint=new URL('https://ships.hackclub.com/api/v2'+pathStr)
 for(const [k,v] of Object.entries(params))if(v)endpoint.searchParams.set(k,v)
 endpoint.searchParams.set('limit','100')
 if(cursor)endpoint.searchParams.set('cursor',cursor)
 const res=await shipsFetch(endpoint.href)
 if(res.rateLimited)return {rateLimited:true,records}
 const r=res.r
 if(r.status===404)return {records,notFound:true}
 if(!r.ok)throw Error('Ships HTTP '+r.status)
 const page=await r.json()
 if(!Array.isArray(page.data)||!page.pagination)throw Error('Invalid Ships response')
 for(const p of page.data){
 if(!p.id)throw Error('Missing ship id')
 if(p.author?.slack_id&&p.author.slack_id!==memberId){
 if(expectedGh)continue
 throw Error('Author mismatch')
 }
 records.set(p.id,{...p,ysws:p.program?.name,description:p.description||p.name,screenshot_url:p.screenshots?.[0]?.url,github_username:p.author?.github_username,approved_at:p.approved_at?Date.parse(p.approved_at)/1000:null})
 }
 cursor=page.pagination.next_cursor
 if(cursor&&(pages>=100||r.headers.get('x-ratelimit-remaining')==='0'))return {paused:true,records}
 }while(cursor)
 return {records}
}
async function fetchShipById(shipId){
 const cleanId=String(shipId||'').trim()
 if(!/^rec[A-Za-z0-9]{8,24}$/.test(cleanId))return {rateLimited:false,ship:null}
 const endpoint='https://ships.hackclub.com/api/v2/ships/'+encodeURIComponent(cleanId)
 const res=await shipsFetch(endpoint)
 if(res.rateLimited)return {rateLimited:true,ship:null}
 if(!res.r||!res.r.ok)return {rateLimited:false,ship:null}
 const payload=await res.r.json()
 const item=payload?.data
 return {rateLimited:false,ship:item?.id?mapShipRecord(item):null}
}
async function searchOtterProjectIds(queryStr){
 const q=String(queryStr||'').trim()
 if(!q)return []
 try{
 const u=new URL('https://search.shymike.dev/')
 u.searchParams.set('q',q)
 const r=await fetch(u.href,{method:'GET',signal:AbortSignal.timeout(10000),redirect:'follow',headers:{Accept:'text/html,application/json'}})
 if(!r.ok)return []
 const body=await r.text()
 const ids=new Set()
 for(const m of body.matchAll(/\/project\/(rec[A-Za-z0-9]{10,20})/g)){
 ids.add(m[1])
 if(ids.size>=10)break
 }
 return [...ids]
 }catch{return []}
}
async function searchShipsByEmail(email,memberId,expectedToken,{includeOtter=false}={}){
 const cleanEmail=String(email||'').trim().toLowerCase()
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail))return {rateLimited:false,records:new Map(),source:'none',githubUsername:'',suggestions:[]}
 const local=cleanEmail.split('@')[0]||''
 const localNorm=normAlnum(local)
 const records=new Map()
 let source='none',githubUsername=''
 const suggestions=[]
 // 1. Direct email query on Ships API v2 /search
 if(hasShipsBudget()){
 const sUrl=new URL('https://ships.hackclub.com/api/v2/search')
 sUrl.searchParams.set('q',cleanEmail)
 sUrl.searchParams.set('per_page','20')
 const sRes=await shipsFetch(sUrl.href)
 if(sRes.rateLimited)return {rateLimited:true,records,source,githubUsername,suggestions}
 if(sRes.r?.ok){
 const sData=await sRes.r.json()
 for(const item of sData?.data||[]){
 if(!item?.id)continue
 if(item.author?.slack_id&&item.author.slack_id!==memberId)continue
 records.set(item.id,mapShipRecord(item))
 if(!githubUsername&&item.author?.github_username)githubUsername=clean(item.author.github_username)
 }
 if(records.size)source='email-search'
 }
 }
 // 2. Autocomplete on email local-part (e.g. bhavanasrinamthabad1809)
 if(!records.size&&localNorm.length>=4&&hasShipsBudget()){
 const acUrl=new URL('https://ships.hackclub.com/api/v2/autocomplete')
 acUrl.searchParams.set('q',localNorm.slice(0,64))
 acUrl.searchParams.set('type','user')
 acUrl.searchParams.set('limit','10')
 const acRes=await shipsFetch(acUrl.href)
 if(acRes.rateLimited)return {rateLimited:true,records,source,githubUsername,suggestions}
 if(acRes.r?.ok){
 const acData=await acRes.r.json()
 const fakeMember={handle:local,name:'',extra:{Email:cleanEmail}}
 for(const item of acData?.data||[]){
 if(item?.type!=='github_username'||!item.value)continue
 const gh=String(item.value).trim()
 const confidence=scoreGithubCandidate(gh,fakeMember)
 suggestions.push({githubUsername:gh,ships:Number(item.ships)||0,confidence,query:localNorm})
 }
 suggestions.sort((a,b)=>b.confidence-a.confidence||b.ships-a.ships)
 const best=suggestions[0]
 if(best&&best.confidence>=0.80&&hasShipsBudget()){
 const byGh=await fetchShipsByPath('/ships',{github_username:best.githubUsername},memberId,best.githubUsername,expectedToken)
 if(byGh.rateLimited)return {rateLimited:true,records,source,githubUsername,suggestions}
 if(byGh.records?.size){
 for(const [rid,item] of byGh.records)records.set(rid,mapShipRecord(item))
 source='email-autocomplete'
 githubUsername=best.githubUsername
 }
 }
 }
 }
 // 3. Local-part text search on Ships API v2 /search
 if(!records.size&&local.length>=4&&hasShipsBudget()){
 const s2Url=new URL('https://ships.hackclub.com/api/v2/search')
 s2Url.searchParams.set('q',local.slice(0,64))
 s2Url.searchParams.set('per_page','20')
 const s2Res=await shipsFetch(s2Url.href)
 if(s2Res.rateLimited)return {rateLimited:true,records,source,githubUsername,suggestions}
 if(s2Res.r?.ok){
 const s2Data=await s2Res.r.json()
 const fakeMember={handle:local,name:'',extra:{Email:cleanEmail}}
 for(const item of s2Data?.data||[]){
 if(!item?.id)continue
 if(item.author?.slack_id&&item.author.slack_id!==memberId)continue
 const gh=clean(item.author?.github_username)
 if(gh&&scoreGithubCandidate(gh,fakeMember)>=0.75){
 records.set(item.id,mapShipRecord(item))
 if(!githubUsername)githubUsername=gh
 }
 }
 if(records.size)source='email-local-search'
 }
 }
 // 4. Manual-only Otter lookup (https://search.shymike.dev/?q=<email>) -> resolve IDs via Ships v2
 if(!records.size&&includeOtter&&hasShipsBudget()){
 const otterIds=await searchOtterProjectIds(cleanEmail)
 for(const oid of otterIds){
 if(!hasShipsBudget())return {rateLimited:true,records,source,githubUsername,suggestions}
 const fetched=await fetchShipById(oid)
 if(fetched.rateLimited)return {rateLimited:true,records,source,githubUsername,suggestions}
 if(fetched.ship){
 records.set(fetched.ship.id,fetched.ship)
 if(!githubUsername&&fetched.ship.github_username)githubUsername=fetched.ship.github_username
 }
 }
 if(records.size)source='otter-email'
 }
 return {rateLimited:false,records,source,githubUsername,suggestions:suggestions.slice(0,8)}
}
// Uses documented Ships API v2 GET /api/v2/ships/lookup?code_url=...
async function lookupShipsByRepoUrl(repoUrl){
 const norm=normalizeGithubRepo(repoUrl)
 if(!norm)throw Error('Enter a valid GitHub repository URL (https://github.com/owner/repo or owner/repo)')
 const endpoint=new URL('https://ships.hackclub.com/api/v2/ships/lookup')
 endpoint.searchParams.set('code_url',norm)
 const res=await shipsFetch(endpoint.href)
 if(res.rateLimited)return {rateLimited:true,repoUrl:norm,records:new Map(),exists:false}
 const r=res.r
 if(!r.ok)throw Error('Ships lookup HTTP '+r.status)
 const payload=await r.json()
 const d=payload?.data||{}
 const records=new Map()
 for(const p of [...(Array.isArray(d.ships)?d.ships:[]),...(Array.isArray(d.related)?d.related:[])]){
 if(p?.id)records.set(p.id,mapShipRecord(p))
 }
 return {rateLimited:false,repoUrl:norm,exists:!!d.exists,records}
}
async function suggestGithubMatches(m){
 const queries=buildShipsQueries(m)
 const scored=new Map()
 for(const q of queries){
 if(!hasShipsBudget())return {rateLimited:true,suggestions:[...scored.values()].sort((a,b)=>b.confidence-a.confidence).slice(0,8)}
 const url=new URL('https://ships.hackclub.com/api/v2/autocomplete')
 url.searchParams.set('q',q)
 url.searchParams.set('type','user')
 url.searchParams.set('limit','10')
 const res=await shipsFetch(url.href)
 if(res.rateLimited)return {rateLimited:true,suggestions:[...scored.values()].sort((a,b)=>b.confidence-a.confidence).slice(0,8)}
 if(!res.r.ok)continue
 const data=await res.r.json()
 for(const item of data?.data||[]){
 if(item?.type!=='github_username'||!item.value)continue
 const gh=String(item.value).trim()
 const confidence=scoreGithubCandidate(gh,m)
 const prev=scored.get(gh.toLowerCase())
 if(!prev||confidence>prev.confidence){
 scored.set(gh.toLowerCase(),{githubUsername:gh,ships:Number(item.ships)||0,confidence,query:q})
 }
 }
 }
 if(!scored.size&&queries.length&&hasShipsBudget()){
 const sUrl=new URL('https://ships.hackclub.com/api/v2/search')
 sUrl.searchParams.set('q','user:'+queries[0])
 sUrl.searchParams.set('per_page','10')
 const sRes=await shipsFetch(sUrl.href)
 if(sRes.rateLimited)return {rateLimited:true,suggestions:[]}
 if(sRes.r.ok){
 const sData=await sRes.r.json()
 for(const item of sData?.data||[]){
 const gh=String(item?.author?.github_username||'').trim()
 if(!gh)continue
 const confidence=scoreGithubCandidate(gh,m)
 const prev=scored.get(gh.toLowerCase())
 if(!prev||confidence>prev.confidence){
 scored.set(gh.toLowerCase(),{githubUsername:gh,ships:1,confidence,query:'search:'+queries[0]})
 }else{
 prev.ships++
 }
 }
 }
 }
 return {suggestions:[...scored.values()].sort((a,b)=>b.confidence-a.confidence||b.ships-a.ships).slice(0,8)}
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
 // Step 1: Direct Slack ID lookup on Ships API v2
 const direct=await fetchShipsByPath('/users/'+encodeURIComponent(m.id)+'/ships',{},m.id,null,m.token)
 if(direct.rateLimited){audit({id:m.id},'Ships rate limited; retry scheduled');if(ids.has(m.id))return 'Rate limited. Queue retained.';throw Error('rate_limited')}
 if(direct.paused){queue(m);return 'Ships pagination paused. Queue retained.'}
 let records=direct.records
 let matchInfo={source:'slack_id',githubUsername:m.githubUsername||'',confidence:1,suggestions:m.shipsMatch?.suggestions||[],checkedAt:now()}

 // Step 2a: If no ships via Slack ID, check manual/extracted GitHub repo URLs via /ships/lookup
 if(!records.size&&Array.isArray(m.githubRepos)&&m.githubRepos.length){
 const repoRecords=new Map()
 for(const repoUrl of m.githubRepos.slice(0,5)){
 if(!hasShipsBudget())break
 const lk=await lookupShipsByRepoUrl(repoUrl)
 if(lk.rateLimited){audit({id:m.id},'Ships rate limited during repo lookup');queue(m);return 'Rate limited. Queue retained.'}
 for(const [rid,item] of lk.records)repoRecords.set(rid,item)
 }
 if(repoRecords.size){
 records=repoRecords
 matchInfo={source:'manual-repo',githubUsername:extractGithubFromUrl(m.githubRepos[0])||m.githubUsername||'',confidence:1,suggestions:[],checkedAt:now()}
 }
 }

 // Step 2b: Check GitHub username from profile, repo owner, or manual override
 if(!records.size){
 const ghFromProfile=findProfileGithub(m)
 if(ghFromProfile&&hasShipsBudget()){
 const byGh=await fetchShipsByPath('/ships',{github_username:ghFromProfile.username},m.id,ghFromProfile.username,m.token)
 if(byGh.rateLimited){audit({id:m.id},'Ships rate limited during GitHub lookup');queue(m);return 'Rate limited. Queue retained.'}
 if(byGh.records?.size){
 records=byGh.records
 matchInfo={source:ghFromProfile.source,githubUsername:ghFromProfile.username,confidence:1,suggestions:[],checkedAt:now()}
 }
 }
 }

 // Step 3: If still empty, run Otter-style Ships v2 /autocomplete similarity match
 if(!records.size&&!m.manualEdits?.githubUsername&&hasShipsBudget()){
 const sug=await suggestGithubMatches(m)
 const best=sug.suggestions?.[0]
 matchInfo={source:'none',githubUsername:'',confidence:best?.confidence||0,suggestions:sug.suggestions||[],checkedAt:now()}
 if(best&&best.confidence>=0.80&&hasShipsBudget()){
 const bySug=await fetchShipsByPath('/ships',{github_username:best.githubUsername},m.id,best.githubUsername,m.token)
 if(bySug.rateLimited){audit({id:m.id},'Ships rate limited during similarity lookup');queue(m);return 'Rate limited. Queue retained.'}
 if(bySug.records?.size){
 records=bySug.records
 matchInfo={source:'autocomplete-similar',githubUsername:best.githubUsername,confidence:best.confidence,suggestions:sug.suggestions,checkedAt:now()}
 }
 }
 }

 // Step 3b: If still empty and member has an email, search Ships v2 by email & email local-part
 if(!records.size&&m.extra?.Email&&hasShipsBudget()){
 const byMail=await searchShipsByEmail(m.extra.Email,m.id,m.token,{includeOtter:false})
 if(byMail.rateLimited){audit({id:m.id},'Ships rate limited during email lookup');queue(m);return 'Rate limited. Queue retained.'}
 if(byMail.records?.size){
 records=byMail.records
 matchInfo={source:byMail.source,githubUsername:byMail.githubUsername||m.githubUsername||'',confidence:1,suggestions:byMail.suggestions||[],checkedAt:now()}
 }else if(byMail.suggestions?.length&&!matchInfo.suggestions?.length){
 matchInfo={...matchInfo,suggestions:byMail.suggestions}
 }
 }

 const data=[...records.values()]
 const current=get(m.id)
 if(current?.share&&current.token===m.token){
 current.projects=data.map(mapShipRecord)
 current.shipsMatch=matchInfo
 if(matchInfo.githubUsername&&!current.githubUsername&&!current.manualEdits?.githubUsername){
 current.githubUsername=matchInfo.githubUsername
 }
 current.updated=now();current.error=false;save(current);count++
 audit({id:m.id},'Ships sync completed · '+current.projects.length+' projects ('+matchInfo.source+(matchInfo.githubUsername?' @'+matchInfo.githubUsername:'')+')')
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

// ---------------------------------------------------------------------------
// Bulk JSON Import Queue (up to 20 MB, resumable, read-only Slack + Ships v2)
// ---------------------------------------------------------------------------
const BULK_MAX_BYTES=20*1024*1024
const BULK_ALLOWED_OPTS=['details','scan','ships']
function getSettingStr(key,fallback){
 return String(rows('SELECT value FROM settings WHERE key=?',key)[0]?.value||fallback)
}
function getBulkOptions(){
 const raw=getSettingStr('bulkOptions','details,ships')
 const parsed=raw.split(',').map(s=>s.trim()).filter(s=>BULK_ALLOWED_OPTS.includes(s))
 return parsed.length?parsed:['details','ships']
}
function isBulkPaused(){
 return Number(rows("SELECT value FROM settings WHERE key='bulkPaused'")[0]?.value||0)===1
}
function setBulkPaused(paused){
 run('INSERT OR REPLACE INTO settings VALUES(?,?)','bulkPaused',paused?1:0)
}
function setBulkOptions(opts){
 const cleanOpts=BULK_ALLOWED_OPTS.filter(o=>Array.isArray(opts)&&opts.includes(o))
 if(!cleanOpts.length)throw Error('Select at least one import field.')
 run('INSERT OR REPLACE INTO settings VALUES(?,?)','bulkOptions',cleanOpts.join(','))
 return cleanOpts
}
let bulkRunning=false,bulkBackoffUntil=0,bulkLastError='',bulkDoneSession=0,bulkStartedAt=0
function estimateSecPerUser(opts){
 let sec=2.6
 if(opts.includes('scan'))sec+=6.5
 if(opts.includes('ships'))sec+=2.4
 return sec
}
function bulkStatus(){
 const counts=Object.fromEntries(rows('SELECT state,COUNT(*) AS n FROM bulk_queue GROUP BY state').map(r=>[r.state,Number(r.n)||0]))
 const pendingCount=counts.pending||0
 const processingCount=counts.processing||0
 const opts=getBulkOptions()
 let secPerUser=estimateSecPerUser(opts)
 if(bulkDoneSession>=3&&bulkStartedAt>0){
 const measured=(now()-bulkStartedAt)/1000/bulkDoneSession
 if(Number.isFinite(measured)&&measured>=1.5&&measured<=60)secPerUser=measured
 }
 const etaSeconds=Math.round((pendingCount+processingCount)*secPerUser)
 return {
 pending:pendingCount,
 processing:processingCount,
 done:counts.done||0,
 failed:counts.failed||0,
 skipped:counts.skipped||0,
 total:pendingCount+processingCount+(counts.done||0)+(counts.failed||0)+(counts.skipped||0),
 paused:isBulkPaused(),
 busy:bulkRunning,
 ready:requests.isReady(),
 options:opts,
 secPerUser:Number(secPerUser.toFixed(1)),
 etaSeconds,
 etaHours:Number((etaSeconds/3600).toFixed(1)),
 lastError:bulkLastError
 }
}
async function syncShipsForBulk(id){
 const m=get(id)
 if(!m||!hasShipsBudget())return {skipped:true}
 let records=new Map(),source='none',ghUser=m.githubUsername||'',suggestions=m.shipsMatch?.suggestions||[]
 try{
 const direct=await fetchShipsByPath('/users/'+encodeURIComponent(id)+'/ships',{},id,null,m.token)
 if(direct.rateLimited)return {rateLimited:true}
 records=direct.records
 if(records.size)source='slack_id'
 if(!records.size&&Array.isArray(m.githubRepos)&&m.githubRepos.length){
 const repoRecords=new Map()
 for(const repoUrl of m.githubRepos.slice(0,5)){
 if(!hasShipsBudget())return {rateLimited:true}
 const lk=await lookupShipsByRepoUrl(repoUrl)
 if(lk.rateLimited)return {rateLimited:true}
 for(const [rid,item] of lk.records)repoRecords.set(rid,item)
 }
 if(repoRecords.size){
 records=repoRecords
 source='manual-repo'
 ghUser=extractGithubFromUrl(m.githubRepos[0])||ghUser
 }
 }
 if(!records.size){
 const ghFromProfile=findProfileGithub(m)
 if(ghFromProfile&&hasShipsBudget()){
 const byGh=await fetchShipsByPath('/ships',{github_username:ghFromProfile.username},id,ghFromProfile.username,m.token)
 if(byGh.rateLimited)return {rateLimited:true}
 if(byGh.records?.size){
 records=byGh.records
 source=ghFromProfile.source
 ghUser=ghFromProfile.username
 }
 }
 }
 if(!records.size&&!m.manualEdits?.githubUsername&&hasShipsBudget()){
 const sug=await suggestGithubMatches(m)
 if(sug.rateLimited)return {rateLimited:true}
 suggestions=sug.suggestions||[]
 const best=suggestions[0]
 if(best&&best.confidence>=0.80&&hasShipsBudget()){
 const bySug=await fetchShipsByPath('/ships',{github_username:best.githubUsername},id,best.githubUsername,m.token)
 if(bySug.rateLimited)return {rateLimited:true}
 if(bySug.records?.size){
 records=bySug.records
 source='autocomplete-similar'
 ghUser=best.githubUsername
 }
 }
 }
 if(!records.size&&m.extra?.Email&&hasShipsBudget()){
 const byMail=await searchShipsByEmail(m.extra.Email,id,m.token,{includeOtter:false})
 if(byMail.rateLimited)return {rateLimited:true}
 if(byMail.records?.size){
 records=byMail.records
 source=byMail.source
 ghUser=byMail.githubUsername||ghUser
 }else if(byMail.suggestions?.length&&!suggestions.length){
 suggestions=byMail.suggestions
 }
 }
 const latest=get(id)
 if(latest){
 latest.projects=[...records.values()].map(mapShipRecord)
 latest.shipsMatch={source,githubUsername:ghUser,confidence:records.size?1:0,suggestions,checkedAt:now()}
 if(ghUser&&!latest.githubUsername&&!latest.manualEdits?.githubUsername)latest.githubUsername=ghUser
 latest.updated=now();latest.error=false
 save(latest)
 dequeue(id)
 }
 return {ok:true,found:records.size}
 }catch(e){
 return {error:clean(e?.message||'Ships lookup failed',180)}
 }
}
async function tickBulkQueue(){
 if(demo||bulkRunning||isBulkPaused()||!requests.isReady()||requests.isBusy()||now()<bulkBackoffUntil)return
 const opts=getBulkOptions()
 if(opts.includes('ships')&&!hasShipsBudget())return
 const nextItem=rows("SELECT rowid,id,username FROM bulk_queue WHERE state='pending' ORDER BY rowid ASC LIMIT 1")[0]
 if(!nextItem)return
 bulkRunning=true
 if(!bulkStartedAt)bulkStartedAt=now()
 run("UPDATE bulk_queue SET state='processing',attempts=attempts+1,updated=? WHERE id=?",now(),nextItem.id)
 try{
 const slackOpts=opts.filter(o=>o==='details'||o==='scan')
 const runOpts=slackOpts.length?slackOpts:['details']
 const res=await requests.reask(nextItem.id,runOpts)
 if(res?.ok===false){
 const err=String(res.error||'Import failed')
 if(/Slack rate limited/i.test(err)){
 bulkBackoffUntil=now()+60000
 bulkLastError=err
 run("UPDATE bulk_queue SET state='pending',error=?,updated=? WHERE id=?",clean(err,180),now(),nextItem.id)
 }else if(/invalid_auth|token_revoked|account_inactive|not_allowed_token_type|missing_scope · users\.info/i.test(err)){
 setBulkPaused(true)
 bulkLastError='Auto-paused: '+err
 run("UPDATE bulk_queue SET state='pending',error=?,updated=? WHERE id=?",clean(err,180),now(),nextItem.id)
 audit({id:owner},'Bulk queue auto-paused · '+err)
 }else if(/Invalid member|user_not_found/i.test(err)){
 run("UPDATE bulk_queue SET state='skipped',error=?,updated=? WHERE id=?",clean(err,180),now(),nextItem.id)
 }else{
 bulkLastError=err
 run("UPDATE bulk_queue SET state='failed',error=?,updated=? WHERE id=?",clean(err,180),now(),nextItem.id)
 }
 return
 }
 if(opts.includes('ships')&&get(nextItem.id)){
 const sRes=await syncShipsForBulk(nextItem.id)
 if(sRes?.rateLimited){
 bulkBackoffUntil=now()+Math.max(15000,shipsRetrySeconds()*1000)
 bulkLastError='Ships rate limit reached; resuming automatically.'
 run("UPDATE bulk_queue SET state='pending',error=?,updated=? WHERE id=?",bulkLastError,now(),nextItem.id)
 return
 }
 }
 bulkLastError=''
 bulkDoneSession++
 run("UPDATE bulk_queue SET state='done',error='',updated=? WHERE id=?",now(),nextItem.id)
 }catch(e){
 const err=String(e?.message||'Bulk import error')
 if(/wait for the current job/i.test(err)){
 run("UPDATE bulk_queue SET state='pending',updated=? WHERE id=?",now(),nextItem.id)
 }else{
 bulkLastError=err
 run("UPDATE bulk_queue SET state='failed',error=?,updated=? WHERE id=?",clean(err,180),now(),nextItem.id)
 }
 }finally{
 bulkRunning=false
 }
}
setInterval(()=>tickBulkQueue().catch(()=>{}),3000).unref()
if(!demo&&env.SLACK_APP_TOKEN&&env.SLACK_TEAM_ID){
 const {connect}=await import('./slack.mjs')
 const start=()=>connect(env.SLACK_APP_TOKEN,{
   origin,team:env.SLACK_TEAM_ID,lookup:get,canJoin:id=>allowed({id}),
   publish:m=>save({...m,grant:binding(m.id),token:uid()}),
   remove:requests.leave,answer:requests.answer,
   once:(key,fn)=>{
     if(!key)return 'Invalid command.'
     run('DELETE FROM receipts WHERE expiry<?',now())
     return run('INSERT OR IGNORE INTO receipts VALUES(?,?)',binding(key),now()+600000).changes?fn():'Already received.'
   }
 }).catch(()=>{console.error('Slack unavailable. Retrying in one minute.');setTimeout(start,60000)})
 start()
}
const auth='https://auth.hackclub.com/oauth/',redirect_uri=origin+'/auth/callback',client_id=env.CLIENT_ID
const workspaceUrl=safeHttps(env.SLACK_WORKSPACE_URL||'https://hackclub.enterprise.slack.com')||'https://hackclub.enterprise.slack.com'
const cookie=demo?'vault':'__Host-vault'
const assets={'/flag.png':'flag.png','/':'index.html','/app.js':'app.js','/style.css':'style.css'}
export const server=createServer(async(req,res)=>{
 let url
 try{url=new URL(req.url,'http://localhost')}catch{return res.writeHead(400).end()}
 const path=url.pathname,q=url.searchParams
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()')
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://avatars.slack-edge.com https://secure.gravatar.com data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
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
 const {id,name,handle,bio,pronouns,statusText,statusEmoji,tz,avatar,startDate,githubUsername,githubRepos,links,profileFields,channelRefs,hca,trust,share,projects,updated,error,replyTs,shipsMatch}=row
 const m={id,name,handle,bio,pronouns:pronouns||'',statusText:statusText||'',statusEmoji:statusEmoji||'',tz:tz||'',avatar:safe(avatar||''),startDate:startDate||'',githubUsername:githubUsername||'',githubRepos:Array.isArray(githubRepos)?githubRepos:[],links:links||[],profileFields:(profileFields||[]).filter(f=>!isPrivateFieldLabel(f?.label)),channelRefs:channelRefs||[],hca,trust,share,projects:projects||[],updated,error,replyTs,shipsMatch:shipsMatch||null}
 if(m.id===u.id||admin)m.extra=row.extra||{}
 if(m.id!==u.id){
 delete m.replyTs
 if(!can('projects')){m.projects=[];m.updated=0;m.error=false;m.share=false;m.shipsMatch=null;m.githubRepos=[]}
 if(!can('status')){m.trust=m.hca='Not shared'}
 }
 return m
 })
 cleanQueue()
 pruneShipsWindow()
 return send({admin,flags,demo,workspaceUrl,expiresAt:s?.end,sessionHours:sessionHours(),id:u.id,hca:u.hca,connected:true,people,invites:admin?requests.status():undefined,bulk:admin?bulkStatus():undefined,
 syncState:{ownQueued:pending().some(e=>e.id===u.id),...(can('sync')?{queued:pending().length,connected:list().filter(connected).length,active,next:until('*'),shipsWindowUsed:shipsReqTimes.length,shipsWindowLimit:SHIPS_MAX_PER_WINDOW}: {})},
 labels:can('status')?Object.fromEntries(rows('SELECT * FROM labels').map(r=>[r.key,r.label])):{},
 keys:admin?keys():[],grants:admin?Object.fromEntries(rows('SELECT * FROM grants').map(r=>[r.key,JSON.parse(r.flags)])):{},
 audit:admin?rows('SELECT * FROM audit ORDER BY rowid DESC LIMIT 20'):[]})
 }
 if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return deny()
 if(path==='/bulk-import-json'&&!admin)return deny()
 const maxBytes=path==='/bulk-import-json'?BULK_MAX_BYTES:64000
 const declaredLen=Number(req.headers['content-length'])
 if(Number.isFinite(declaredLen)&&declaredLen>maxBytes){
 req.destroy()
 return send({error:path==='/bulk-import-json'?'File exceeds 20 MB limit':'Request too large'},413)
 }
 const chunks=[]
 let totalBytes=0
 for await(const chunk of req){
 const buf=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)
 totalBytes+=buf.length
 if(totalBytes>maxBytes){
 req.destroy()
 return send({error:path==='/bulk-import-json'?'File exceeds 20 MB limit':'Request too large'},413)
 }
 chunks.push(buf)
 }
 const body=Buffer.concat(chunks).toString('utf8')
 const b=JSON.parse(body)
 if(!allowed(u)||(!demo&&(sessions.get(sid)!==s||!valid(s))))return deny()
 if(s)s.last=now()
 if(path==='/bulk-import-json'){
 if(!admin)return deny()
 const rowsIn=Array.isArray(b)?b:(Array.isArray(b?.members)?b.members:null)
 if(!rowsIn)return send({error:'Expected a JSON array of { username, slack_id } objects.'},400)
 if(!rowsIn.length)return send({error:'JSON file contains no members.'},400)
 if(rowsIn.length>500000)return send({error:'Too many rows (max 500,000).'},400)
 const queryOpts=q.get('options')?q.get('options').split(','):null
 const requestedOpts=Array.isArray(b?.options)?b.options:(queryOpts||null)
 if(requestedOpts){
 try{setBulkOptions(requestedOpts)}catch(e){return send({error:e.message},400)}
 }
 const insert=db.prepare("INSERT OR IGNORE INTO bulk_queue(id,username,state,error,attempts,updated) VALUES(?,?,'pending','',0,?)")
 let queued=0,duplicates=0,skippedInvalid=0
 const ts=now()
 db.exec('BEGIN IMMEDIATE')
 try{
 for(const item of rowsIn){
 const id=clean(item?.slack_id,40).toUpperCase()
 const uname=clean(typeof item?.username==='string'?item.username:'',80)
 if(!/^U[A-Z0-9]{6,}$/.test(id)){skippedInvalid++;continue}
 if(insert.run(id,uname,ts).changes)queued++
 else duplicates++
 }
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
 if(queued>0&&!rows("SELECT 1 FROM settings WHERE key='bulkPaused'").length)setBulkPaused(false)
 bulkStartedAt=0;bulkDoneSession=0
 const st=bulkStatus()
 audit(u,'Bulk queued '+queued+' members ('+duplicates+' existing, '+skippedInvalid+' invalid skipped)')
 return send({ok:true,queued,duplicates,skippedInvalid,bulk:st,message:'Queued '+queued+' members for background import ('+st.etaHours+' h ETA).'})
 }
 if(path==='/bulk-status'){
 if(!admin)return deny()
 return send({ok:true,...bulkStatus()})
 }
 if(path==='/bulk-control'){
 if(!admin)return deny()
 const act=clean(b?.action,40)
 if(act==='pause'){
 setBulkPaused(true)
 audit(u,'Bulk queue paused')
 }else if(act==='resume'){
 setBulkPaused(false);bulkBackoffUntil=0;bulkStartedAt=0;bulkDoneSession=0
 audit(u,'Bulk queue resumed')
 }else if(act==='retry-failed'){
 const ch=run("UPDATE bulk_queue SET state='pending',error='',updated=? WHERE state='failed'",now()).changes
 bulkBackoffUntil=0
 audit(u,'Bulk queue retried '+ch+' failed items')
 }else if(act==='clear-done'){
 run("DELETE FROM bulk_queue WHERE state IN ('done','skipped')")
 audit(u,'Bulk queue cleared completed items')
 }else if(act==='clear-all'){
 setBulkPaused(true)
 run('DELETE FROM bulk_queue')
 bulkLastError='';bulkStartedAt=0;bulkDoneSession=0
 audit(u,'Bulk queue cleared')
 }else if(act==='set-options'){
 try{setBulkOptions(b?.options)}catch(e){return send({error:e.message},400)}
 }else return send({error:'Unknown bulk action'},400)
 return send({ok:true,bulk:bulkStatus(),message:'Bulk queue updated.'})
 }
 if(path==='/member-update'){
 if(!admin)return deny()
 const id=clean(b.id,40).toUpperCase()
 if(!/^U[A-Z0-9]{6,}$/.test(id))return send({error:'Invalid Slack ID'},400)
 const prev=get(id)
 if(!prev)return send({error:'Member not found'},404)
 const next={...prev,manualEdits:{...(prev.manualEdits||{})}}
 const editStr=(k,max)=>{if(Object.hasOwn(b,k)&&typeof b[k]==='string'){next[k]=clean(b[k],max);next.manualEdits[k]=true}}
 editStr('name',60);editStr('handle',40);editStr('bio',280);editStr('pronouns',60);editStr('tz',80)
 if(!next.name||!next.handle)return send({error:'Display name and username are required'},400)
 if(Object.hasOwn(b,'hca')&&typeof b.hca==='string')next.hca=clean(b.hca,60)||'Not shared'
 if(Object.hasOwn(b,'trust')&&typeof b.trust==='string')next.trust=clean(b.trust,60)||'Not shared'
 if(Object.hasOwn(b,'githubUsername')){
 const gh=clean(b.githubUsername,40).replace(/^@/,'')
 if(gh&&!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(gh))return send({error:'Enter a valid GitHub username'},400)
 next.githubUsername=gh
 next.manualEdits.githubUsername=!!gh
 }
 if(Array.isArray(b.githubRepos)){
 const cleanedRepos=[]
 const seenR=new Set()
 for(const raw of b.githubRepos.slice(0,20)){
 const t=String(raw||'').trim()
 if(!t)continue
 const norm=normalizeGithubRepo(t)
 if(!norm)return send({error:'Invalid GitHub repository: '+t.slice(0,60)},400)
 if(!seenR.has(norm.toLowerCase())){seenR.add(norm.toLowerCase());cleanedRepos.push(norm)}
 }
 next.githubRepos=cleanedRepos
 next.manualEdits.githubRepos=true
 if(!next.githubUsername&&cleanedRepos.length){
 next.githubUsername=extractGithubFromUrl(cleanedRepos[0])
 }
 }
 if(Array.isArray(b.links)){
 const links=b.links.slice(0,30).map(l=>({title:clean(l?.title,80),url:safe(l?.url)}))
 if(links.some(l=>!l.title||!l.url))return send({error:'Each link needs a title and HTTPS URL'},400)
 next.links=links
 next.manualEdits.links=true
 }
 if(Array.isArray(b.profileFields)){
 const cleaned=[]
 for(const f of b.profileFields.slice(0,60)){
 const label=clean(f?.label,120)
 const value=clean(f?.value,500)
 const alt=clean(f?.alt,160)
 const rawUrl=typeof f?.url==='string'?f.url.trim():''
 const url=rawUrl?safe(rawUrl):''
 if(rawUrl&&!url)return send({error:'Custom field URLs must start with https://'},400)
 if(!label||(!value&&!url&&!alt))continue
 cleaned.push({id:clean(f?.id,60)||('custom_'+cleaned.length+'_'+label.toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,16)),label,value,alt,url,manual:true})
 }
 next.profileFields=cleaned
 }
 if(b.extra&&typeof b.extra==='object'){
 const ex={...(prev.extra||{})}
 for(const k of ['Real name','Email','Joined','NDA','Start Date','Phone']){
 if(Object.hasOwn(b.extra,k)&&typeof b.extra[k]==='string')ex[k]=clean(b.extra[k],254)
 }
 next.extra=ex
 }
 if(Object.hasOwn(b,'share'))next.share=b.share===true
 save(next)
 audit(u,'Edited profile · '+id+(next.githubUsername?' (@'+next.githubUsername+')':''))
 return send({ok:true,message:'Member profile updated.'})
 }
 // Manual GitHub repository OR profile URL OR username save + immediate Ships API v2 lookup
 if(path==='/ships-lookup-repo'){
 if(!admin)return deny()
 const id=clean(b.id,40).toUpperCase()
 if(!/^U[A-Z0-9]{6,}$/.test(id))return send({error:'Invalid Slack ID'},400)
 const m=get(id)
 if(!m)return send({error:'Member not found'},404)
 const parsed=parseGithubInput(b.repoUrl||'')
 if(!parsed.repoUrl&&!parsed.username&&!parsed.email)return send({error:'Enter an email, GitHub profile URL, repo URL, owner/repo, or username.'},400)
 if(parsed.email){
 const nextEx={...(m.extra||{})}
 if(!nextEx.Email)nextEx.Email=parsed.email
 m.extra=nextEx;m.share=true;save(m)
 if(!hasShipsBudget())return send({error:'Email saved, but Ships rate limit reached (50 req / 2 min). Retry in '+shipsRetrySeconds()+'s.'},429)
 try{
 const res=await searchShipsByEmail(parsed.email,id,m.token,{includeOtter:true})
 if(res.rateLimited)return send({error:'Ships rate limit reached. Retry in '+shipsRetrySeconds()+'s.'},429)
 const latest=get(id)
 if(latest){
 const merged=new Map((latest.projects||[]).map(p=>[p.id||p.code_url||(String(p.ysws||'')+':'+String(p.description||'').slice(0,80)),p]))
 for(const [rid,item] of res.records)merged.set(rid,item)
 latest.projects=[...merged.values()]
 if(res.githubUsername&&!latest.githubUsername&&!latest.manualEdits?.githubUsername)latest.githubUsername=res.githubUsername
 latest.shipsMatch={source:res.records.size?res.source:'none',githubUsername:res.githubUsername||latest.githubUsername||'',confidence:res.records.size?1:0,suggestions:res.suggestions?.length?res.suggestions:(latest.shipsMatch?.suggestions||[]),checkedAt:now()}
 latest.updated=now();latest.error=false;save(latest)
 audit(u,'Email Ships lookup · '+id+' · '+res.records.size+' ships ('+res.source+')')
 return send({ok:true,found:res.records.size,totalProjects:latest.projects.length,source:res.source,message:res.records.size?'Found '+res.records.size+' Ship(s) via '+res.source+' for '+parsed.email:'No Ships found for '+parsed.email+' yet. Click Open Otter (Email) to inspect.'})
 }
 return send({ok:true,found:res.records.size,message:'Search complete.'})
 }catch(e){return send({error:'Email lookup failed: '+(e.message||'Ships unavailable')},400)}
 }
 const repoUrl=parsed.repoUrl
 const ownerName=parsed.username
 if(repoUrl){
 const prevRepos=Array.isArray(m.githubRepos)?m.githubRepos:[]
 m.githubRepos=[repoUrl,...prevRepos.filter(x=>x.toLowerCase()!==repoUrl.toLowerCase())].slice(0,20)
 m.manualEdits={...(m.manualEdits||{}),githubRepos:true}
 if(!m.githubUsername&&ownerName)m.githubUsername=ownerName
 }else if(ownerName){
 m.githubUsername=ownerName
 m.manualEdits={...(m.manualEdits||{}),githubUsername:true}
 }
 m.share=true
 save(m)
 if(!hasShipsBudget()){
 const waitSec=shipsRetrySeconds()
 return send({error:'Saved, but Ships rate limit reached (50 req / 2 min). Retry in '+waitSec+'s.',repoUrl,ownerName},429)
 }
 try{
 let foundMap=new Map()
 let source=repoUrl?'manual-repo':'manual-gh'
 if(repoUrl){
 const lk=await lookupShipsByRepoUrl(repoUrl)
 if(lk.rateLimited)return send({error:'Repo saved, but Ships returned 429. Retry in '+shipsRetrySeconds()+'s.',repoUrl,ownerName},429)
 foundMap=lk.records
 }
 if(!foundMap.size&&ownerName&&hasShipsBudget()){
 const byOwner=await fetchShipsByPath('/ships',{github_username:ownerName},id,ownerName,m.token)
 if(byOwner.rateLimited)return send({error:'Saved, but Ships returned 429. Retry in '+shipsRetrySeconds()+'s.',repoUrl,ownerName},429)
 if(byOwner.records?.size){
 for(const [rid,item] of byOwner.records)foundMap.set(rid,mapShipRecord(item))
 source=repoUrl?'manual-repo-owner':'manual-gh'
 }
 }
 const latest=get(id)
 if(latest){
 const merged=new Map((latest.projects||[]).map(p=>[p.id||p.code_url||(String(p.ysws||'')+':'+String(p.description||'').slice(0,80)),p]))
 for(const [rid,item] of foundMap)merged.set(rid,item)
 latest.projects=[...merged.values()]
 latest.shipsMatch={
 source:foundMap.size?source:'none',
 githubUsername:ownerName||latest.githubUsername||'',
 confidence:foundMap.size?1:0,
 lastRepoUrl:repoUrl||latest.shipsMatch?.lastRepoUrl||'',
 suggestions:latest.shipsMatch?.suggestions||[],
 checkedAt:now()
 }
 latest.updated=now();latest.error=false
 save(latest)
 const targetLabel=repoUrl||('@'+ownerName)
 audit(u,'Manual GitHub lookup · '+id+' · '+foundMap.size+' ships ('+targetLabel+')')
 return send({
 ok:true,
 repoUrl,
 ownerName,
 found:foundMap.size,
 totalProjects:latest.projects.length,
 message:foundMap.size?'Found '+foundMap.size+' Ship(s) via '+source+' for '+targetLabel:'Saved '+targetLabel+'. No matching Ship found on Ships v2 yet.'
 })
 }
 return send({ok:true,repoUrl,ownerName,found:foundMap.size,message:'Saved.'})
 }catch(e){
 return send({error:'Saved, but lookup failed: '+(e.message||'Ships unavailable'),repoUrl,ownerName},400)
 }
 }
 // Direct GitHub username save + immediate Ships API v2 fetch (bypasses 10-min auto cooldown)
 if(path==='/ships-lookup-gh'){
 if(!admin)return deny()
 const id=clean(b.id,40).toUpperCase()
 if(!/^U[A-Z0-9]{6,}$/.test(id))return send({error:'Invalid Slack ID'},400)
 const m=get(id)
 if(!m)return send({error:'Member not found'},404)
 const gh=clean(b.githubUsername,40).replace(/^@/,'')
 if(!gh||!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(gh))return send({error:'Enter a valid GitHub username'},400)
 m.githubUsername=gh
 m.manualEdits={...(m.manualEdits||{}),githubUsername:true}
 m.share=true
 save(m)
 if(!hasShipsBudget()){
 return send({error:'GitHub saved, but Ships rate limit reached (50 req / 2 min). Retry in '+shipsRetrySeconds()+'s.'},429)
 }
 try{
 const res=await fetchShipsByPath('/ships',{github_username:gh},id,gh,m.token)
 if(res.rateLimited)return send({error:'GitHub saved, but Ships returned 429. Retry in '+shipsRetrySeconds()+'s.'},429)
 const latest=get(id)
 if(latest){
 const projects=[...res.records.values()].map(mapShipRecord)
 latest.projects=projects
 latest.shipsMatch={source:projects.length?'manual-gh':'none',githubUsername:gh,confidence:projects.length?1:0,suggestions:latest.shipsMatch?.suggestions||[],checkedAt:now()}
 latest.updated=now();latest.error=false
 save(latest)
 audit(u,'Manual GitHub lookup · '+id+' @'+gh+' · '+projects.length+' ships')
 return send({ok:true,found:projects.length,message:'Found '+projects.length+' Ship(s) for @'+gh})
 }
 return send({ok:true,found:0,message:'GitHub saved.'})
 }catch(e){
 return send({error:'GitHub saved, but lookup failed: '+(e.message||'Ships unavailable')},400)
 }
 }
 if(path==='/ships-lookup-email'){
 if(!admin)return deny()
 const id=clean(b.id,40).toUpperCase()
 if(!/^U[A-Z0-9]{6,}$/.test(id))return send({error:'Invalid Slack ID'},400)
 const m=get(id)
 if(!m)return send({error:'Member not found'},404)
 const email=clean(b.email||m.extra?.Email||'',254).toLowerCase()
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return send({error:'No valid email address found for this member.'},400)
 if(!hasShipsBudget())return send({error:'Ships rate limit reached (50 req / 2 min). Retry in '+shipsRetrySeconds()+'s.'},429)
 try{
 const res=await searchShipsByEmail(email,id,m.token,{includeOtter:true})
 if(res.rateLimited)return send({error:'Ships rate limit reached. Retry in '+shipsRetrySeconds()+'s.'},429)
 const latest=get(id)
 if(latest){
 const merged=new Map((latest.projects||[]).map(p=>[p.id||p.code_url||(String(p.ysws||'')+':'+String(p.description||'').slice(0,80)),p]))
 for(const [rid,item] of res.records)merged.set(rid,item)
 latest.projects=[...merged.values()]
 latest.share=true
 if(res.githubUsername&&!latest.githubUsername&&!latest.manualEdits?.githubUsername)latest.githubUsername=res.githubUsername
 latest.shipsMatch={source:res.records.size?res.source:'none',githubUsername:res.githubUsername||latest.githubUsername||'',confidence:res.records.size?1:0,suggestions:res.suggestions?.length?res.suggestions:(latest.shipsMatch?.suggestions||[]),checkedAt:now()}
 latest.updated=now();latest.error=false;save(latest)
 audit(u,'Email Ships lookup · '+id+' · '+res.records.size+' ships ('+res.source+')')
 return send({ok:true,found:res.records.size,totalProjects:latest.projects.length,source:res.source,message:res.records.size?'Found '+res.records.size+' Ship(s) via '+res.source+' for '+email:'No Ships found for '+email+' yet. Click Open Otter (Email) to inspect.'})
 }
 return send({ok:true,found:res.records.size,message:'Search complete.'})
 }catch(e){return send({error:'Email lookup failed: '+(e.message||'Ships unavailable')},400)}
 }
 if(path==='/resolve-channels'){
 if(!admin||demo)return deny()
 try{
 const res=await requests.resolveMemberChannels(clean(b.id,40).toUpperCase())
 return send({ok:true,message:'Resolved '+res.resolved+' of '+res.total+' channels',...res})
 }catch(e){return send({error:e.message},400)}
 }
 if(path==='/ships-suggest'){
 if(!admin)return deny()
 const id=clean(b.id,40).toUpperCase()
 if(!/^U[A-Z0-9]{6,}$/.test(id))return send({error:'Invalid Slack ID'},400)
 const m=get(id)
 if(!m)return send({error:'Member not found'},404)
 try{
 const res=await suggestGithubMatches(m)
 m.shipsMatch={...(m.shipsMatch||{}),suggestions:res.suggestions,checkedAt:now()}
 save(m)
 return send({ok:true,suggestions:res.suggestions,rateLimited:!!res.rateLimited})
 }catch(e){return send({error:e.message||'Suggestion lookup failed'},400)}
 }
 if(path==='/request-again'){
 if(!admin||demo)return deny()
 try{
 const res=await requests.reask(b.id,b.fields)
 if(res&&res.ok===false)return send({error:res.error||'Import failed'},400)
 const detail=res?' · '+res.customFields+' custom fields'+(res.warning?' '+res.warning:''):''
 return send({message:'Profile refreshed'+detail})
 }catch(e){return send({error:e.message},400)}
 }
 if(path==='/invite-preview'||path==='/invite-send'){
 if(!admin||demo)return deny()
 try{
 if(path==='/invite-preview')return send(await requests.preview(b))
 requests.send(b.key);return send({message:'Automatic import started. Refresh for progress.'})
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
 save({...(prev||{}),id:u.id,replyTs,...(b.retain===true&&prev?.extra?{extra:prev.extra}:{}),grant:binding(allowed({id:u.id})?u.id:u.email),name,handle,bio:clean(b.bio,280),hca:b.status?u.hca:'Not shared',trust:clean(b.trust,50)||'Not shared',links,share,token:uid(),projects:keep?prev.projects:[],updated:keep?prev.updated:0})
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
 const targetId=admin&&typeof b.id==='string'&&/^U[A-Z0-9]{6,}$/.test(b.id)?b.id:undefined
 if(targetId){
 const tm=get(targetId)
 if(tm)queue(tm)
 }
 audit(u,targetId?'Requested Ships sync · '+targetId:'Requested Ships sync')
 return send({message:await sync(true,targetId)})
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
