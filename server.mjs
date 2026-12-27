import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
process.umask(0o077)
const env=process.env,demo=process.argv.includes('--demo'),port=Number(env.PORT||3000)
const origin=demo?'http://localhost:'+port:env.ORIGIN,owner=demo?'UDEMO001':env.ADMIN_SLACK_ID
if(!demo&&(!env.CLIENT_ID||!env.CLIENT_SECRET||!/^U[A-Z0-9]{6,}$/.test(owner)||!origin?.startsWith('https://')||new URL(origin).origin!==origin))throw Error('Check .env configuration')
const dbPath=demo?':memory:':'vault.sqlite'
const db=new DatabaseSync(dbPath)
db.exec(`PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS roster(id TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS access(key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS labels(key TEXT PRIMARY KEY,label TEXT);
CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,until INTEGER);
CREATE TABLE IF NOT EXISTS grants(key TEXT PRIMARY KEY, flags TEXT);
CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, expiry INTEGER);
CREATE TABLE IF NOT EXISTS audit(at INTEGER, actor TEXT, action TEXT);`)
const run=(sql,...p)=>db.prepare(sql).run(...p), rows=(sql,...p)=>db.prepare(sql).all(...p)
const list=()=>rows('SELECT data FROM roster').map(r=>JSON.parse(r.data))
const get=id=>JSON.parse(rows('SELECT data FROM roster WHERE id=?',id)[0]?.data||'null')
const save=m=>run('INSERT OR REPLACE INTO roster VALUES(?,?)',m.id,JSON.stringify(m))
const keys=()=>rows('SELECT key FROM access').map(x=>x.key)
const allowed=u=>u.id===owner||!!rows('SELECT 1 FROM grants WHERE key IN (?,?)',u.id,u.email||'').length
const binding=k=>createHash('sha256').update(k).digest('hex')
const rights=['directory','projects','status','sync','categories']
const permissions=u=>u.id===owner?rights:JSON.parse(rows('SELECT flags FROM grants WHERE key IN (?,?) ORDER BY key=? DESC LIMIT 1',u.id,u.email||'',u.id)[0]?.flags||'[]')
const audit=(u,action)=>{
  run('INSERT INTO audit VALUES(?,?,?)',now(),u.id,action)
  run('DELETE FROM audit WHERE rowid NOT IN (SELECT rowid FROM audit ORDER BY rowid DESC LIMIT 200)')
}
const uid=()=>randomBytes(32).toString('base64url'), sessions=new Map()
const now=()=>Date.now(),hour=3600000
setInterval(()=>{for(const [k,v] of sessions)if(v.end<now())sessions.delete(k)},60000).unref()
if(demo){
  const names=['Nova Finch','Milo Reed','Aria Lake','Sol Park','Luna Ray','Kai Stone','Tess Moss','Ivy West']
  names.forEach((name,i)=>{
    const id='UDEMO00'+(i+1)
    if(i){run('INSERT INTO access VALUES(?)',id);run('INSERT INTO grants VALUES(?,?)',id,'[]')}
    save({id,name,handle:name.split(' ')[0].toLowerCase(),links:[],hca:['verified_eligible','needs_submission','verified','pending_review'][i%4],trust:['Trusted','Banned','Not shared'][i%3],nda:i%2?'Signed':'Not signed',channels:['#hq','#ship'],share:true,updated:now()-hour*(i+1),projects:Array.from({length:1+(i*3)%5},(_,j)=>({ysws:['Blueprint','Stardance','Advent'][j%3],description:['Pocket weather station','A tiny pixel editor','Circuit journal','Custom macro pad','Cloud sketches'][j],hours:j+2,github_username:'demo-'+i}))})
  })
}
const clean=(x,n=100)=>typeof x==='string'?x.trim().slice(0,n):''
function safe(x){try{const u=new URL(x);if(u.protocol==='https:'&&!u.username&&!u.password)return u.href}catch{}return ''}
const until=id=>rows('SELECT until FROM limits WHERE id=?',id)[0]?.until||0
const delay=(id,t)=>run('INSERT OR REPLACE INTO limits VALUES(?,?)',id,Math.max(until(id),t))

export function extractSlackText(msg) {
  const parts = []
  if (msg?.text) parts.push(msg.text)
  if (Array.isArray(msg?.blocks)) {
    for (const b of msg.blocks) {
      if (b.text?.text) parts.push(b.text.text)
      if (Array.isArray(b.fields)) for (const f of b.fields) if (f?.text) parts.push(f.text)
      if (Array.isArray(b.elements)) for (const el of b.elements) if (el?.text) parts.push(el.text)
    }
  }
  return parts.join('\n')
}

export function parseSlackScan(text, ts = String(now() / 1000)) {
  if (!text || !/Slack ID:/i.test(text)) return null
  const strip = v => v
    ? v.replace(/:[a-z0-9_+-]+:/gi, '').replace(/<[^>]+>/g, '').replace(/[\uFE00-\uFE0F]/g, '').trim()
    : ''
  const field = label => {
    const m = text.match(new RegExp(`\\*?${label}:\\*?\\s*([^\\n]+)`, 'i'))
    return m ? strip(m[1]) : ''
  }

  const idMatch = text.match(/Slack ID:\*?\s*`?([UW][A-Z0-9]+)`?/i)
  if (!idMatch) return null

  const emailMatch = text.match(/Email:\*?\s*(?:<mailto:([^|>]+)|([^\s\n]+))/i)

  const channels = [...text.matchAll(/<#([C][A-Z0-9]+)\|([^>]+)>/g)].map(m => '#' + m[2].replace(/[\uFE00-\uFE0F]/g, ''))
  if (!channels.length) {
    const seenBlock = text.split(/Seen in\s*\(\d+\):/i)[1] || ''
    channels.push(...[...seenBlock.matchAll(/#([a-z0-9_-]+)/gi)].map(m => '#' + m[1]))
  }

  return {
    id: idMatch[1].trim(),
    name: field('Real Name') || field('Display Name') || idMatch[1].trim(),
    handle: field('Display Name') || field('Username') || idMatch[1].trim(),
    username: field('Username'),
    email: emailMatch ? (emailMatch[1] || emailMatch[2]).trim() : '',
    joined: field('Joined'),
    hca: field('HCA Status') || 'Uncategorised',
    trust: field('Hackatime Trust') || 'Uncategorised',
    nda: field('NDA Status') || 'Uncategorised',
    channels: [...new Set(channels)],
    sourceTs: Math.floor(Number(ts) * 1000)
  }
}

function saveParsedMember(p) {
  const prev = get(p.id)
  if (prev?.sourceTs && prev.sourceTs > p.sourceTs) return false
  save({
    ...(prev || {}),
    id: p.id,
    name: p.name || prev?.name || p.id,
    handle: p.handle || prev?.handle || p.id,
    username: p.username || prev?.username || '',
    email: p.email || prev?.email || '',
    joined: p.joined || prev?.joined || '',
    hca: p.hca || prev?.hca || 'Uncategorised',
    trust: p.trust || prev?.trust || 'Uncategorised',
    nda: p.nda || prev?.nda || 'Uncategorised',
    channels: p.channels.length ? p.channels : (prev?.channels || []),
    links: prev?.links || [],
    projects: prev?.projects || [],
    share: true,
    sourceTs: p.sourceTs,
    updated: now()
  })
  return true
}

function getSlackToken() {
  return env.SLACK_USER_TOKEN || env.SLACK_BOT_TOKEN || ''
}

async function sendSlackScans(usernames) {
  const token = getSlackToken()
  const dmChannel = env.SLACKSCAN_DM_CHANNEL || 'D0D05ENV7K5'
  if (!token) return { sent: 0, failed: usernames.length, errors: ['Missing SLACK_USER_TOKEN'] }
  let sent = 0, failed = 0
  const errors = []
  for (const raw of usernames.slice(0, 100)) {
    const cleanUser = clean(String(raw), 60).replace(/^@+/, '')
    if (!cleanUser) continue
    const res = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: dmChannel, text: `/scan @${cleanUser}` }),
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (data.ok) sent++
    else { failed++; errors.push(`@${cleanUser}: ${data.error}`) }
    await new Promise(r => setTimeout(r, 1500))
  }
  return { sent, failed, errors }
}

async function syncSlackChannelThreads(limit = 25) {
  const token = getSlackToken()
  const channel = env.SLACK_CHANNEL_ID || 'C0159TSJVH8'
  if (!token) return { saved: 0, error: 'Missing SLACK_USER_TOKEN' }
  const headers = { Authorization: 'Bearer ' + token }

  const histUrl = new URL('https://slack.com/api/conversations.history')
  histUrl.searchParams.set('channel', channel)
  histUrl.searchParams.set('limit', String(limit))

  const hRes = await fetch(histUrl, { headers, signal: AbortSignal.timeout(15000) })
  const hData = await hRes.json()
  if (!hData.ok) return { saved: 0, error: 'Slack channel: ' + hData.error }

  let saved = 0
  for (const parent of hData.messages || []) {
    if (!parent.reply_count) continue
    const rUrl = new URL('https://slack.com/api/conversations.replies')
    rUrl.searchParams.set('channel', channel)
    rUrl.searchParams.set('ts', parent.ts)
    rUrl.searchParams.set('limit', '50')

    const rRes = await fetch(rUrl, { headers, signal: AbortSignal.timeout(15000) })
    const rData = await rRes.json()
    if (!rData.ok) continue

    for (const reply of rData.messages || []) {
      if (reply.ts === parent.ts) continue
      const p = parseSlackScan(extractSlackText(reply), reply.ts)
      if (p && saveParsedMember(p)) saved++
    }
    await new Promise(r => setTimeout(r, 250))
  }
  return { saved, error: '' }
}

async function syncSlackScanDm(limit = 50) {
  const token = getSlackToken()
  const dmChannel = env.SLACKSCAN_DM_CHANNEL || 'D0D05ENV7K5'
  if (!token) return { saved: 0, error: 'Missing SLACK_USER_TOKEN' }

  const url = new URL('https://slack.com/api/conversations.history')
  url.searchParams.set('channel', dmChannel)
  url.searchParams.set('limit', String(limit))

  const r = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(15000)
  })
  const data = await r.json()
  if (!data.ok) return { saved: 0, error: 'Slack DM: ' + data.error }

  let saved = 0
  for (const msg of data.messages || []) {
    const p = parseSlackScan(extractSlackText(msg), msg.ts)
    if (p && saveParsedMember(p)) saved++
  }
  return { saved, error: '' }
}

async function syncShipsV2ForMember(m) {
  if (!m?.id || m.id.startsWith('UDEMO')) return 0
  const r = await fetch(`https://ships.hackclub.com/api/v2/users/${encodeURIComponent(m.id)}/ships?limit=50`, {
    signal: AbortSignal.timeout(15000)
  })
  if (r.status === 404) return 0
  if (r.status === 429) {
    const reset = Number(r.headers.get('x-ratelimit-reset'))
    delay('*', Math.max(now() + 60000, reset > 1e12 ? reset : reset * 1000 || 0))
    throw Error('Ships rate limited')
  }
  if (!r.ok) throw Error('Ships v2: ' + r.status)
  const payload = await r.json()
  const items = Array.isArray(payload?.data) ? payload.data : []
  const current = get(m.id)
  if (!current) return 0
  current.projects = items.map(p => ({
    ysws: clean(p.program?.name || p.program?.id || p.name || 'Ship'),
    hours: Number(p.hours) || 0,
    description: clean(p.description, 6000),
    code_url: safe(p.code_url),
    demo_url: safe(p.demo_url),
    github_username: clean(p.author?.github_username),
    approved_at: p.approved_at ? Date.parse(p.approved_at) : null,
    screenshot_url: safe(p.screenshots?.[0]?.url)
  }))
  current.updated = now()
  current.error = false
  save(current)
  return items.length
}

let active=false
async function sync(manual){
  if(active)return 'Sync already running'
  if(!manual&&until('*')>now())return 'Next sync available '+new Date(until('*')).toISOString()
  active=true
  let channelSaved=0,dmSaved=0,shipsCount=0,errors=[]
  try{
    if(!demo&&getSlackToken()){
      const ch=await syncSlackChannelThreads(manual?25:10)
      channelSaved=ch.saved
      if(ch.error)errors.push(ch.error)
      const dm=await syncSlackScanDm(manual?50:20)
      dmSaved=dm.saved
      if(dm.error)errors.push(dm.error)
    }
    for(const m of list().sort((a,b)=>(a.updated||0)-(b.updated||0))){
      if(!m.share||until(m.id)>now()||(!manual&&now()-m.updated<hour))continue
      if(demo){m.updated=now();save(m);shipsCount++;continue}
      delay(m.id,now()+600000)
      try{
        await syncShipsV2ForMember(m)
        shipsCount++
      }catch(e){errors.push(e.message)}
      if(!manual)break
      if(shipsCount>=10)break
    }
    const parts=[]
    if(channelSaved)parts.push(`${channelSaved} from #what-is-my-slack-id`)
    if(dmSaved)parts.push(`${dmSaved} from SlackScan DM`)
    if(shipsCount)parts.push(`${shipsCount} Ships v2 profiles`)
    if(parts.length)return 'Synced '+parts.join(', ')
    if(errors.length)return errors[0]
    return 'No new SlackScan or Ships v2 updates found'
  }finally{active=false}
}
setInterval(()=>sync(false),65000).unref()

if(!demo&&env.SLACK_APP_TOKEN&&env.SLACK_TEAM_ID){
  const {connect}=await import('./slack.mjs')
  const start=()=>connect(env.SLACK_APP_TOKEN,{
    origin,team:env.SLACK_TEAM_ID,lookup:get,canJoin:id=>allowed({id}),
    publish:m=>save({...m,grant:binding(m.id),token:uid()}),
    remove:id=>run('DELETE FROM roster WHERE id=?',id),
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
const assets={'/':'index.html','/app.js':'app.js','/style.css':'style.css'}
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost'),path=url.pathname,q=url.searchParams
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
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
    sessions.delete(sid);const k=uid();sessions.set(k,{...data,end:now()+ttl})
    res.setHeader('Set-Cookie',cookie+'='+k+'; HttpOnly; SameSite=Lax; Path=/'+(demo?'':'; Secure'))
  }
  try{
    if(req.headers.host!==new URL(origin).host)return deny()
    if(Object.hasOwn(assets,path)){
      const file=assets[path]
      if(!existsSync(file))return deny()
      res.setHeader('Content-Type',path==='/'?'text/html; charset=utf-8':path.endsWith('js')?'text/javascript':'text/css')
      return res.end(readFileSync(file))
    }
    if(!demo&&path==='/login'){
      const state=uid(),verifier=uid()
      session({state,verifier},600000)
      return go(auth+'authorize?'+new URLSearchParams({client_id,redirect_uri,state,response_type:'code',scope:'openid email slack_id verification_status',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}))
    }
    if(!demo&&path==='/auth/callback'){
      if(!s?.state||s.end<now()||s.state!==q.get('state')||!q.get('code'))return deny()
      sessions.delete(sid)
      const post=await fetch(auth+'token',{method:'POST',redirect:'error',body:new URLSearchParams({client_id,redirect_uri,client_secret:env.CLIENT_SECRET,grant_type:'authorization_code',code:q.get('code'),code_verifier:s.verifier})})
      const token=(await post.json()).access_token
      if(!post.ok||!token)return deny()
      const info=await fetch(auth+'userinfo',{redirect:'error',headers:{Authorization:'Bearer '+token}})
      const p=await info.json()
      if(!info.ok||!p.sub||!/^U[A-Z0-9]{6,}$/.test(p.slack_id))return deny()
      const user={id:p.slack_id,email:p.email_verified===true?clean(p.email,254).toLowerCase():'',hca:clean(p.verification_status)||'Unknown'}
      if(!allowed(user))return deny()
      session({user},8*hour);return go('/')
    }
    const u=demo?{id:owner,hca:'verified_eligible'}:s?.end>now()&&s.user
    if(!u||!allowed(u))return send({login:true},401)
    const admin=u.id===owner
    if(path==='/api'&&req.method==='GET'){
      const flags=permissions(u),can=x=>flags.includes(x)
      const people=list().filter(m=>m.id===u.id||can('directory')).map(({token,grant,...m})=>{
        if(m.id!==u.id){
          if(!can('projects')){m.projects=[];m.updated=0;m.error=false;m.share=false}
          if(!can('status')){m.trust=m.hca='Not shared'}
        }
        return m
      })
      return send({admin,flags,demo,id:u.id,hca:u.hca,connected:demo||true,people,
        labels:can('status')?Object.fromEntries(rows('SELECT * FROM labels').map(r=>[r.key,r.label])):{},
        keys:admin?keys():[],grants:admin?Object.fromEntries(rows('SELECT * FROM grants').map(r=>[r.key,JSON.parse(r.flags)])):{},
        audit:admin?rows('SELECT * FROM audit ORDER BY rowid DESC LIMIT 20'):[]})
    }
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return deny()
    let body=''
    req.setEncoding('utf8')
    for await(const chunk of req){body+=chunk;if(body.length>64000)return deny()}
    const b=JSON.parse(body)
    if(!allowed(u))return deny()
    if(path==='/logout')sessions.delete(sid)
    else if(path==='/remove')run('DELETE FROM roster WHERE id=?',u.id)
    else if(path==='/publish'){
      const prev=get(u.id),name=clean(b.name,60),handle=clean(b.handle,40),share=b.share===true
      if(!name||!handle||b.agree!==true)return deny()
      const links=b.links.slice(0,10).map(l=>({title:clean(l.title,60),url:safe(l.url)}))
      if(links.some(l=>!l.title||!l.url))return send({error:'Each link needs a title and HTTPS URL'},400)
      const keep=share&&prev?.share
      save({id:u.id,grant:binding(allowed({id:u.id})?u.id:u.email),name,handle,hca:b.status?u.hca:'Not shared',trust:clean(b.trust,50)||'Not shared',links,share,token:uid(),projects:keep?prev.projects:[],updated:keep?prev.updated:0})
    }else if(path==='/sync'){
      if(!permissions(u).includes('sync'))return deny()
      audit(u,'Requested sync')
      return send({message:await sync(true)})
    }else if(path==='/scan-import'){
      if(!permissions(u).includes('sync'))return deny()
      audit(u,'SlackScan import')
      if(b.fromDm===true){
        const r=await syncSlackScanDm(Number(b.limit)||50)
        return send({ok:!r.error,message:r.error||`Imported ${r.saved} profiles from SlackScan DM`})
      }
      if(b.fromChannel===true){
        const r=await syncSlackChannelThreads(Number(b.limit)||40)
        return send({ok:!r.error,message:r.error||`Imported ${r.saved} profiles from #what-is-my-slack-id`})
      }
      if(Array.isArray(b.usernames)&&b.usernames.length){
        const r=await sendSlackScans(b.usernames)
        return send({ok:r.sent>0,message:`Sent ${r.sent} /scan commands (${r.failed} failed)`+(r.errors.length?' · '+r.errors[0]:'')})
      }
      if(typeof b.text==='string'&&b.text.trim()){
        const p=parseSlackScan(clean(b.text,60000))
        if(!p)return send({error:'No valid SlackScan profile found in text'},400)
        saveParsedMember(p)
        return send({ok:true,id:p.id,name:p.name,channels:p.channels.length,message:`Saved ${p.name} (${p.id}) · ${p.channels.length} channels`})
      }
      return send({error:'Provide usernames, text, fromDm: true, or fromChannel: true'},400)
    }else if(path==='/label'){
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
        for(const m of list())if(m.grant===binding(key)||m.id===key)run('DELETE FROM roster WHERE id=?',m.id)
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
})
export {server}
if(import.meta.url==='file://'+process.argv[1]){
  server.listen(port,'127.0.0.1',()=>console.log('Vault',origin))
}
