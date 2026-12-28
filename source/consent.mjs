import {randomBytes,createHash} from 'node:crypto'
const DAY=86400000,hash=x=>createHash('sha256').update(x).digest('hex')
export function dates(from,to){
 function parse(x){
 const m=/^(\d\d)\/(\d\d)\/(\d\d)$/.exec(x)
 if(!m)throw Error('Use DD/MM/YY')
 const [,d,b,y]=m.map(Number),t=Date.UTC(2000+y,b-1,d)
 if(new Date(t).getUTCDate()!==d||new Date(t).getUTCMonth()!==b-1)throw Error('Invalid calendar date')
 return t-19800000
 }
 const a=parse(from),b=parse(to)+DAY
 if(b<=a||b-a>184*DAY)throw Error('Select 1–184 days')
 return {oldest:String(a/1000),latest:String(b/1000)}
}
const choices=['details','scan','ships']
const RESERVED_GH=new Set(['orgs','topics','features','marketplace','settings','apps','sponsors','explore','about','pricing','login','join','search','notifications','pulls','issues','trending','collections','events','readme','security','enterprise','team','customer-stories','site','blog'])
const INVISIBLE_RE=/[\uFE00-\uFE0F\u200B-\u200D\uFEFF]/g
export function safeHttps(x){
 if(typeof x!=='string')return ''
 try{const u=new URL(x.trim());if(u.protocol==='https:'&&!u.username&&!u.password)return u.href}catch{}
 return ''
}
export function normalizeGithubRepo(raw){
 if(typeof raw!=='string')return ''
 let s=raw.trim()
 if(!s||/\s/.test(s))return ''
 // Allow bare owner/repo or github.com/owner/repo
 if(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/i.test(s)){
 s='https://github.com/'+s
 }else if(/^(?:www\.)?github\.com\//i.test(s)){
 s='https://'+s
 }
 let u
 try{u=new URL(s)}catch{return ''}
 if(u.protocol!=='https:'||u.username||u.password||!['github.com','www.github.com'].includes(u.hostname.toLowerCase()))return ''
 const parts=u.pathname.split('/').filter(Boolean)
 if(parts.length<2)return ''
 const owner=parts[0]
 const repo=parts[1].replace(/\.git$/i,'')
 if(!owner||!repo||repo==='.'||repo==='..')return ''
 if(!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner)||RESERVED_GH.has(owner.toLowerCase()))return ''
 if(!/^[a-z0-9._-]{1,100}$/i.test(repo))return ''
 return 'https://github.com/'+owner+'/'+repo
}
export function parseGithubInput(raw){
 if(typeof raw!=='string')return {repoUrl:'',username:'',email:''}
 let s=raw.trim()
 if(!s||/\s/.test(s))return {repoUrl:'',username:'',email:''}
 if(/^mailto:/i.test(s))s=s.slice(7).trim()
 if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)&&s.length<=254){
 return {repoUrl:'',username:'',email:s.toLowerCase()}
 }
 if(/^user:/i.test(s))s=s.slice(5).trim()
 const repoUrl=normalizeGithubRepo(s)
 if(repoUrl)return {repoUrl,username:extractGithubFromUrl(repoUrl),email:''}
 const fromUrl=extractGithubFromUrl(s)
 if(fromUrl)return {repoUrl:'',username:fromUrl,email:''}
 const plain=s.replace(/^@+/,'')
 if(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(plain)&&!RESERVED_GH.has(plain.toLowerCase())){
 return {repoUrl:'',username:plain,email:''}
 }
 return {repoUrl:'',username:'',email:''}
}
export function extractGithubFromUrl(raw){
 if(typeof raw!=='string')return ''
 let s=raw.trim()
 if(/^(?:www\.)?github\.com\//i.test(s))s='https://'+s
 try{
 const u=new URL(s)
 if(u.protocol!=='https:'||!['github.com','www.github.com'].includes(u.hostname.toLowerCase()))return ''
 const seg=u.pathname.split('/').filter(Boolean)[0]||''
 if(!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(seg)||RESERVED_GH.has(seg.toLowerCase()))return ''
 return seg
 }catch{return ''}
}
function cleanSlackValue(v){
 if(typeof v!=='string')return {text:'',url:''}
 const s=v.trim()
 const m=/^<(https:\/\/[^|>\s]+)(?:\|([^>]*))?>$/.exec(s)
 if(m){
 const url=safeHttps(m[1])
 return {text:(m[2]||m[1]).trim(),url}
 }
 const url=safeHttps(s)
 if(url)return {text:s,url}
 // Normalize bare github.com/owner or github.com/owner/repo
 const bareGh=s.match(/\b((?:www\.)?github\.com\/[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9._-]+)?)/i)
 if(bareGh){
 const norm=safeHttps('https://'+bareGh[1])
 if(norm)return {text:s,url:norm}
 }
 const embedded=s.match(/https:\/\/[^\s>|]+/)
 return {text:s.replace(/<(https:\/\/[^|>\s]+)\|([^>]+)>/g,'$2 ($1)'),url:embedded?safeHttps(embedded[0]):''}
}
export function isPrivateFieldLabel(label){
 return /^(e-?mail(\s+address)?|phone(\s+number)?|mobile|cell)$/i.test(String(label||'').trim())
}
export function extractProfileFields(profile,labelMap={}){
 const fields=[]
 const links=[]
 const seenLink=new Set()
 const githubRepos=[]
 const seenRepo=new Set()
 const privateExtras={}
 let githubUsername=''
 if(profile?.fields&&typeof profile.fields==='object'){
 for(const [fid,entry] of Object.entries(profile.fields)){
 if(!entry||typeof entry!=='object')continue
 const label=String(entry.label||labelMap[fid]||fid).trim().slice(0,120)
 const {text,url}=cleanSlackValue(entry.value||'')
 const alt=String(entry.alt||'').trim().slice(0,160)
 const cleanUrl=url||safeHttps(alt)
 if(!text&&!alt&&!cleanUrl)continue
 if(isPrivateFieldLabel(label)){
 if(text)privateExtras[label]=text.slice(0,254)
 continue
 }
 const gh=extractGithubFromUrl(cleanUrl||text)||(/git(hub|ty)/i.test(label)&&/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(text)?text:'')
 if(!githubUsername&&gh)githubUsername=gh
 const repoUrl=normalizeGithubRepo(cleanUrl||text)
 if(repoUrl&&!seenRepo.has(repoUrl.toLowerCase())&&githubRepos.length<20){
 seenRepo.add(repoUrl.toLowerCase())
 githubRepos.push(repoUrl)
 }
 fields.push({id:fid,label,value:(text||alt).slice(0,500),alt,url:cleanUrl})
 if(cleanUrl&&!seenLink.has(cleanUrl)&&links.length<30){
 seenLink.add(cleanUrl)
 links.push({title:(alt||label||new URL(cleanUrl).hostname).slice(0,80),url:cleanUrl})
 }
 }
 }
 if(profile?.start_date)fields.unshift({id:'start_date',label:'Start Date',value:String(profile.start_date).slice(0,80),alt:'',url:''})
 return {profileFields:fields,links,privateExtras,githubUsername,githubRepos}
}
export function mergeChannelRefs(existing=[],incoming=[]){
 const byId=new Map()
 const byName=new Map()
 for(const item of [...existing,...incoming]){
 if(!item)continue
 const id=String(item.id||'').trim().toUpperCase()
 const name=String(item.name||'').replace(INVISIBLE_RE,'').replace(/^#/,'').trim()
 if(id&&/^[CGD][A-Z0-9]{6,}$/.test(id)){
 const prev=byId.get(id)
 byId.set(id,{id,name:name||prev?.name||''})
 }else if(name){
 if(/^[CG][A-Z0-9]{7,}$/.test(name)){
 const prev=byId.get(name)
 byId.set(name,{id:name,name:prev?.name||''})
 }else{
 byName.set(name.toLowerCase(),{id:'',name})
 }
 }
 }
 return [...byId.values(),...byName.values()].slice(0,300)
}
export function parseChannelTokens(seenText=''){
 const refs=[]
 if(!seenText)return refs
 const cleanText=String(seenText).replace(INVISIBLE_RE,'')
 for(const m of cleanText.matchAll(/<#([CGD][A-Z0-9]+)(?:\|([^>]*))?>/g)){
 refs.push({id:m[1].toUpperCase(),name:(m[2]||'').trim()})
 }
 const stripped=cleanText.replace(/<#[^>]+>/g,' ')
 for(const m of stripped.matchAll(/#([\p{L}\p{N}_-]+)/gu)){
 const tok=m[1]
 if(/^[CG][A-Z0-9]{7,}$/.test(tok))refs.push({id:tok.toUpperCase(),name:''})
 else refs.push({id:'',name:tok})
 }
 return mergeChannelRefs([],refs)
}
export function parseReply(m,id,bot){
 if(m.user!==bot||!m.thread_ts||m.thread_ts===m.ts||!/^\d{10}\.\d{6}$/.test(m.ts))return
 const chunks=[]
 function walk(x){if(!x||typeof x!=='object')return;if(typeof x.text==='string')chunks.push(x.text);for(const v of Object.values(x))if(typeof v==='object')walk(v)}
 walk(m.blocks);walk(m.attachments)
 const combinedRaw=[...new Set([m.text,...chunks].filter(Boolean))].join('\n').replace(INVISIBLE_RE,'').replace(/[*`]/g,'').replace(/<mailto:([^|>]+)(?:\|[^>]+)?>/g,'$1')
 let raw=combinedRaw.replace(/<#([CGD][A-Z0-9]+)\|([^>]+)>/g,'#$2').replace(/<#([CGD][A-Z0-9]+)(?:\|)?>/g,'#$1')
 raw=raw.replace(/(Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status|Seen in \(\d+\)):/gi,'\n$1:').replace(/:\s*\n(?!\s*(?:Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status|Seen in)[: (])/gi,': ')
 const ids=[...raw.matchAll(/Slack ID:\s*(U[A-Z0-9]+)/gi)]
 if(!ids.length||ids.some(x=>x[1]!==id))return
 const f=k=>(raw.match(new RegExp(k+':[ \\t]*([^\\n]+)','i'))?.[1]||'').split(/Seen in \(/)[0].trim().slice(0,150)
 const name=f('Display Name')
 if(!name)return
 const count=raw.match(/Seen in \((\d+)\):/i)?.[1]
 const seenSlices=combinedRaw.split(/Seen in \(\d+\):/i).slice(1).map(t=>t.split(/\n(?:Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status):|slack:|\n\s*Profile\b/i)[0])
 const channelRefs=parseChannelTokens(seenSlices.join(' '))
 const channels=[...new Set(raw.split(/Seen in \(\d+\):/i).slice(1).flatMap(t=>t.split(/\n(?:Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status):|slack:|\n\s*Profile\b/i)[0].match(/#[\p{L}\p{N}_-]+/gu)||[]))].slice(0,300)
 return {name:name.slice(0,60),handle:f('Username').slice(0,40),ts:m.ts.replace('.',''),trust:f('Hackatime Trust').replace(/^(:[\w+-]+:|\p{Extended_Pictographic})\uFE0F?\s*/u,''),hca:f('HCA Status'),channelRefs,extra:{'Real name':f('Real Name'),Email:f('Email'),Joined:f('Joined'),NDA:f('NDA Status'),'Reported channel count':count,'Seen in':channels.join(', ')}}
}
export function consent({db,env,get,save,queue,audit,request=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
 const channel=env.VAULT_CHANNEL||'C0159TSJVH8',bot=env.SLACKSCAN_USER_ID||'U0912DSNWHF'
 db.exec(`CREATE TABLE IF NOT EXISTS invitations(subject TEXT PRIMARY KEY,code TEXT UNIQUE,thread TEXT,state TEXT,at INTEGER,options TEXT);
CREATE TABLE IF NOT EXISTS channel_cache(id TEXT PRIMARY KEY,name TEXT,updated INTEGER);
CREATE TABLE IF NOT EXISTS field_labels(id TEXT PRIMARY KEY,label TEXT,updated INTEGER);`)
 const sql=q=>db.prepare(q)
 let draft=null,busy=false,progress='Idle',next=0,listSyncedAt=0,listBackoffUntil=0,labelsSyncedAt=0,labelsBackoffUntil=0
 const ready=()=>!!(env.SLACK_BOT_TOKEN&&env.SLACK_APP_TOKEN&&env.SLACK_TEAM_ID)
 const READ_ONLY_METHODS=new Set([
 'conversations.history',
 'conversations.replies',
 'conversations.list',
 'conversations.info',
 'users.info',
 'users.profile.get',
 'team.profile.get'
 ])
 const SCOPE_HINT={
 'users.info':'users:read',
 'users.profile.get':'users.profile:read',
 'team.profile.get':'users.profile:read',
 'conversations.list':'channels:read',
 'conversations.info':'channels:read'
 }
 async function slack(method,args,token=env.SLACK_BOT_TOKEN){
 if(!READ_ONLY_METHODS.has(method))throw Error('Blocked non-read Slack method: '+method)
 const qs=new URLSearchParams(args||{}).toString()
 const endpoint='https://slack.com/api/'+method+(qs?'?'+qs:'')
 for(let i=0;i<3;i++){
 const wait=Math.max(0,next-Date.now());next=Math.max(next,Date.now())+1300
 if(wait)await sleep(wait)
 const r=await request(endpoint,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)})
 if(r.status===429){next=Date.now()+1000*Math.max(1,Number(r.headers.get('retry-after'))||60);continue}
 const data=await r.json()
 if(data.error==='missing_scope'){
 const needed=data.needed||SCOPE_HINT[method]||'channels:history'
 throw Error('missing_scope · '+method+' needs '+needed+' · reinstall Slack app')
 }
 if(!r.ok||!data.ok){
 const code=typeof data.error==='string'&&/^[a-z0-9_]+$/i.test(data.error)?data.error:'Slack request failed'
 throw Error(code)
 }
 return data
 }
 throw Error('Slack rate limited')
 }
 async function slackProfileRead(method,args){
 try{
 return await slack(method,args,env.SLACK_BOT_TOKEN)
 }catch(e){
 const userTok=typeof env.SLACK_USER_TOKEN==='string'&&env.SLACK_USER_TOKEN.startsWith('xoxp-')?env.SLACK_USER_TOKEN:''
 if(userTok&&/missing_scope|not_allowed_token_type/.test(String(e.message))){
 return await slack(method,args,userTok)
 }
 throw e
 }
 }
 async function getFieldLabelMap(){
 const cached=sql('SELECT id,label,updated FROM field_labels').all()
 const map=Object.fromEntries(cached.map(r=>[r.id,r.label]))
 if(Date.now()<labelsBackoffUntil)return map
 if(Date.now()-labelsSyncedAt<6*3600000&&cached.length)return map
 try{
 const res=await slackProfileRead('team.profile.get',{})
 const defs=res.profile?.fields||[]
 const ts=Date.now()
 const ins=sql('INSERT OR REPLACE INTO field_labels(id,label,updated) VALUES(?,?,?)')
 for(const d of defs){
 if(d?.id&&d?.label){
 map[d.id]=String(d.label).trim().slice(0,120)
 ins.run(d.id,map[d.id],ts)
 }
 }
 labelsSyncedAt=ts
 }catch{
 labelsBackoffUntil=Date.now()+10*60000
 }
 return map
 }
 function getCachedChannels(){
 return new Map(sql('SELECT id,name,updated FROM channel_cache').all().map(r=>[r.id,r]))
 }
 async function syncPublicChannelCache(){
 if(Date.now()<listBackoffUntil)return
 if(Date.now()-listSyncedAt<12*3600000)return
 let cursor='',pages=0
 const ts=Date.now()
 const ins=sql('INSERT OR REPLACE INTO channel_cache(id,name,updated) VALUES(?,?,?)')
 try{
 do{
 const r=await slack('conversations.list',{types:'public_channel',exclude_archived:'false',limit:1000,...(cursor?{cursor}:{})})
 for(const ch of r.channels||[]){
 if(ch?.id&&ch?.name)ins.run(String(ch.id).toUpperCase(),String(ch.name),ts)
 }
 cursor=r.response_metadata?.next_cursor||''
 }while(cursor&&++pages<5)
 listSyncedAt=ts
 }catch{
 listBackoffUntil=Date.now()+10*60000
 }
 }
 async function resolveChannelRefs(refs,maxLookups=20){
 const list=mergeChannelRefs([],refs)
 const missingIds=list.filter(c=>c.id&&!c.name).map(c=>c.id)
 if(!missingIds.length)return list
 let cache=getCachedChannels()
 const stillMissing=missingIds.filter(id=>!cache.get(id)?.name)
 if(stillMissing.length){
 await syncPublicChannelCache()
 cache=getCachedChannels()
 }
 const ins=sql('INSERT OR REPLACE INTO channel_cache(id,name,updated) VALUES(?,?,?)')
 let lookups=0
 for(const id of missingIds){
 const entry=cache.get(id)
 if(entry?.name)continue
 if(entry&&!entry.name&&Date.now()-entry.updated<DAY)continue
 if(lookups>=maxLookups)break
 lookups++
 try{
 const r=await slack('conversations.info',{channel:id})
 if(r.channel?.name)ins.run(id,String(r.channel.name),Date.now())
 else ins.run(id,'',Date.now())
 }catch(e){
 ins.run(id,'',Date.now())
 if(String(e.message).includes('missing_scope'))break
 }
 }
 cache=getCachedChannels()
 return list.map(c=>c.id?{id:c.id,name:c.name||cache.get(c.id)?.name||''}:c)
 }
 function formatSeenIn(refs){
 return refs.map(c=>'#'+(c.name||c.id)).filter(x=>x.length>1).join(', ')
 }
 async function resolveMemberChannels(id){
 if(!ready())throw Error('Missing Slack configuration')
 const m=get(id)
 if(!m)throw Error('Member not found')
 const legacyRefs=parseChannelTokens(m.extra?.['Seen in']||'')
 const combined=mergeChannelRefs(m.channelRefs||[],legacyRefs)
 const resolved=await resolveChannelRefs(combined,30)
 const seenText=formatSeenIn(resolved)
 const next={...m,channelRefs:resolved,extra:{...(m.extra||{}),'Seen in':seenText||m.extra?.['Seen in']||''}}
 save(next)
 const namedCount=resolved.filter(c=>c.name).length
 audit({id},'Channel names resolved · '+namedCount+'/'+resolved.length)
 return {total:resolved.length,resolved:namedCount,channelRefs:resolved}
 }
 async function preview(b){
 if(!ready())throw Error('Missing Slack configuration')
 if(busy)throw Error('A Slack request is running. Wait for it to finish.')
 busy=true;draft=null
 try{
 const people=new Map()
 if(b.target){
 let id=String(b.target).trim().replace(/^@/,'')
 if(!/^U[A-Z0-9]{6,}$/.test(id)){
 const rows=sql('SELECT data FROM roster').all().map(x=>JSON.parse(x.data)).filter(x=>[x.handle,x.name].some(v=>String(v||'').trim().replace(/^@/,'').toLowerCase()===id.toLowerCase()))
 if(!rows.length)throw Error('No shared profile matches. Choose a JSON contact or paste a Slack ID.')
 if(rows.length>1)throw Error('Multiple profiles match. Choose the intended Slack ID.')
 id=rows[0].id
 }
 people.set(id,'')
 }else{
 const range=dates(b.from,b.to)
 let cursor='',n=0
 do{
 const r=await slack('conversations.history',{channel,...range,limit:100,cursor,inclusive:true})
 for(const m of r.messages||[]){
 if(Number(m.ts)>=Number(range.latest)||m.bot_id||m.subtype||m.thread_ts&&m.thread_ts!==m.ts||!/^U[A-Z0-9]{6,}$/.test(m.user)||!m.reply_count||people.has(m.user))continue
 people.set(m.user,m.ts)
 if(people.size===50)break
 }
 cursor=r.response_metadata?.next_cursor
 }while(cursor&&people.size<50&&++n<5)
 }
 draft={key:randomBytes(16).toString('hex'),until:Date.now()+300000,people}
 return {key:draft.key,count:people.size,target:b.target?[...people.keys()][0]:undefined}
 }finally{busy=false}
 }
 function mergeProfileFields(oldFields=[],newFields=[]){
 const out=[]
 const manualByKey=new Map()
 for(const f of oldFields||[]){
 if(f?.manual)manualByKey.set((f.id||f.label||'').toLowerCase(),f)
 }
 const used=new Set()
 for(const nf of newFields||[]){
 const key=(nf.id||nf.label||'').toLowerCase()
 if(manualByKey.has(key)){
 out.push(manualByKey.get(key))
 used.add(key)
 }else{
 out.push(nf)
 }
 }
 for(const [key,mf] of manualByKey){
 if(!used.has(key))out.push(mf)
 }
 return out.slice(0,60)
 }
 async function collect(id,q){
 try{
 const opts=String(q.options||'details scan ships')
 const details=opts.includes('details'),share=opts.includes('ships'),scan=opts.includes('scan')
 let record
 let scanNote=''
 if(scan&&!q.thread){
 let cursor=''
 for(let i=0;i<5;i++){
 const r=await slack('conversations.history',{channel,limit:100,cursor})
 const parent=(r.messages||[]).find(m=>m.user===id&&!m.bot_id&&!m.subtype&&(!m.thread_ts||m.thread_ts===m.ts)&&m.reply_count>0)
 if(parent){q.thread=parent.ts;break}
 cursor=r.response_metadata?.next_cursor
 if(!cursor)break
 }
 if(!q.thread){
 if(!details&&!share)throw Error('No recent thread found in #what-is-my-slack-id')
 scanNote=' (no recent scan thread; kept saved scan)'
 }
 }
 if(scan&&q.thread){
 let cursor='',pages=0
 do{
 const r=await slack('conversations.replies',{channel,ts:q.thread,limit:100,cursor},env.SLACK_BOT_TOKEN)
 for(const m of r.messages||[]){if(m.thread_ts!==q.thread)continue;const v=parseReply(m,id,bot);if(v&&(!record||v.ts>record.ts))record=v}
 cursor=r.response_metadata?.next_cursor
 }while(cursor&&++pages<10)
 if(!record){
 if(!details&&!share)throw Error('No complete matching SlackScan reply')
 scanNote=' (no matching scan reply; kept saved scan)'
 }
 }
 const u=(await slack('users.info',{user:id})).user
 if(u?.id!==id||u.is_bot||u.deleted)throw Error('Invalid member')
 let p=u.profile||{}
 let fullProfileWarning=''
 if(details){
 // Omit include_labels=true (Slack heavily rate-limits it); labels are cached via team.profile.get
 try{
 const profRes=await slackProfileRead('users.profile.get',{user:id})
 if(profRes.profile)p={...p,...profRes.profile,fields:profRes.profile.fields||p.fields}
 }catch(e){
 fullProfileWarning=' (profile API: '+String(e.message||'failed')+')'
 }
 }
 const old=get(id)
 // If SlackScan returned an older reply than already saved, keep newer SlackScan data
 // while still updating Slack profile details and channel name resolution.
 const useScan=!!(scan&&record&&(!old?.replyTs||record.ts>=old.replyTs))
 const labelMap=details&&p.fields?await getFieldLabelMap():{}
 const extracted=details?extractProfileFields(p,labelMap):{profileFields:[],links:[],privateExtras:{},githubUsername:'',githubRepos:[]}
 const incomingRefs=useScan?(record?.channelRefs||[]):[]
 const rawRefs=mergeChannelRefs(old?.channelRefs||[],incomingRefs.length?incomingRefs:parseChannelTokens(old?.extra?.['Seen in']||''))
 const resolvedRefs=rawRefs.length?await resolveChannelRefs(rawRefs,20):[]
 let mergedLinks=[]
 if(old?.manualEdits?.links){
 // Preserve owner-curated links (including manual deletions)
 mergedLinks=(old.links||[]).map(l=>({title:String(l?.title||'').slice(0,80),url:safeHttps(l?.url)})).filter(l=>l.title&&l.url).slice(0,30)
 }else{
 const seenHref=new Set()
 for(const l of [...extracted.links,...(old?.links||[])]){
 const u=safeHttps(l?.url)
 if(u&&!seenHref.has(u)&&mergedLinks.length<30){seenHref.add(u);mergedLinks.push({title:String(l.title||new URL(u).hostname).slice(0,80),url:u})}
 }
 }
 let mergedRepos=[]
 if(old?.manualEdits?.githubRepos){
 mergedRepos=[...(old.githubRepos||[])].map(normalizeGithubRepo).filter(Boolean).slice(0,20)
 }else{
 const seenRepo=new Set()
 for(const rUrl of [...(old?.githubRepos||[]),...(extracted.githubRepos||[])]){
 const norm=normalizeGithubRepo(rUrl)
 if(norm&&!seenRepo.has(norm.toLowerCase())&&mergedRepos.length<20){
 seenRepo.add(norm.toLowerCase())
 mergedRepos.push(norm)
 }
 }
 }
 const mergedExtra={
 ...(old?.extra||{}),
 ...(useScan?record.extra:{}),
 ...(resolvedRefs.length?{'Seen in':formatSeenIn(resolvedRefs)}:{}),
 ...extracted.privateExtras,
 Email:(useScan&&record?.extra?.Email)||(details?String(p.email||old?.extra?.Email||'').slice(0,254):old?.extra?.Email||''),
 'Real name':(useScan&&record?.extra?.['Real name'])||(details?String(p.real_name||old?.extra?.['Real name']||'').slice(0,100):old?.extra?.['Real name']||''),
 ...(details&&p.phone?{Phone:String(p.phone).slice(0,60)}:{})
 }
 const keepGh=old?.manualEdits?.githubUsername&&old?.githubUsername
 const githubUsername=keepGh?old.githubUsername:(extracted.githubUsername||old?.githubUsername||'')
 const profileFields=details?mergeProfileFields(old?.profileFields||[],extracted.profileFields):(old?.profileFields||[])
 const m={
 ...(old||{}),
 id,
 grant:hash(id),
 token:randomBytes(24).toString('hex'),
 name:String(old?.manualEdits?.name?old.name:((useScan?record.name:'')||p.display_name||u.name||old?.name||id)).slice(0,60),
 handle:String(old?.manualEdits?.handle?old.handle:((useScan?record.handle:'')||u.name||old?.handle||id)).slice(0,40),
 bio:details?String(old?.manualEdits?.bio?old.bio:(p.title||'')).slice(0,280):(old?.bio||''),
 pronouns:details?String(old?.manualEdits?.pronouns?old.pronouns:(p.pronouns||'')).slice(0,60):(old?.pronouns||''),
 statusText:details?String(p.status_text||'').slice(0,140):(old?.statusText||''),
 statusEmoji:details?String(p.status_emoji||'').slice(0,40):(old?.statusEmoji||''),
 tz:details?String(u.tz_label||u.tz||'').slice(0,80):(old?.tz||''),
 avatar:safeHttps(p.image_192||p.image_72||old?.avatar||''),
 startDate:String(p.start_date||old?.startDate||'').slice(0,80),
 githubUsername,
 githubRepos:mergedRepos,
 links:details?mergedLinks:(old?.links||[]),
 profileFields,
 channelRefs:resolvedRefs,
 replyTs:useScan?record.ts:(old?.replyTs||''),
 hca:useScan&&record.hca?record.hca:(old?.hca||'Not shared'),
 trust:useScan&&record.trust?record.trust:(old?.trust||'Not shared'),
 extra:(details||useScan)?mergedExtra:(old?.extra||{}),
 share:share||!!old?.share,
 updated:share&&old?.share?old.updated:0,
 projects:share&&old?.share?(old.projects||[]):[]
 }
 db.exec('BEGIN IMMEDIATE')
 try{
 sql('DELETE FROM sync_queue WHERE id=?').run(id)
 save(m);if(m.share)queue(m)
 sql("INSERT OR REPLACE INTO invitations VALUES(?,NULL,'','approved',?,?)").run(hash(id),Date.now(),opts)
 const noteSuffix=(scan&&record&&!useScan?' (kept newer scan)':'')+scanNote+fullProfileWarning
 audit({id},'Approved profile imported · '+opts+' · '+profileFields.length+' custom fields'+noteSuffix)
 db.exec('COMMIT')
 return {ok:true,customFields:profileFields.length,channels:resolvedRefs.length,warning:(scanNote+fullProfileWarning).trim()}
 }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){
 sql("INSERT OR REPLACE INTO invitations VALUES(?,NULL,'','failed',?,?)").run(hash(id),Date.now(),String(q.options||''))
 audit({id},'Import failed · '+e.message)
 return {ok:false,error:e.message}
 }
 }
 async function reask(id,fields){
 if(!ready()||busy)throw Error('Configure Slack or wait for the current job')
 if(typeof id!=='string'||!/^U[A-Z0-9]{6,}$/.test(id))throw Error('Select an existing member')
 const selected=Array.isArray(fields)&&fields.length?fields.filter(f=>choices.includes(f)):choices
 busy=true
 try{return await collect(id,{thread:'',options:[...new Set(selected)].join(' ')})}
 finally{busy=false}
 }
 function send(key){
 if(busy||!draft||draft.key!==key||draft.until<Date.now())throw Error('Preview again')
 const people=draft.people;draft=null;busy=true;progress='Importing profiles automatically'
 ;(async()=>{
 let done=0
 try{
 for(const [id,thread] of people){
 await collect(id,{thread,options:choices.join(' ')})
 progress='Imported '+ ++done+' of '+people.size
 }
 progress='Automatic import complete · '+done+' processed'
 }catch(e){progress='Stopped after '+done+' · '+e.message}
 finally{busy=false;audit({id:env.ADMIN_SLACK_ID},progress)}
 })()
 }
 function leave(id){
 sql('DELETE FROM invitations WHERE subject=?').run(hash(id))
 sql('DELETE FROM sync_queue WHERE id=?').run(id)
 sql('DELETE FROM roster WHERE id=?').run(id)
 }
 function answer(){return null}
 function status(){
 const counts=Object.fromEntries(sql('SELECT state,count(*) AS n FROM invitations GROUP BY state').all().map(r=>[r.state,r.n]))
 const events=sql("SELECT at,actor,action FROM audit WHERE action LIKE 'Approved profile imported%' OR action LIKE 'Import failed%' OR action LIKE 'Channel names resolved%' ORDER BY rowid DESC LIMIT 10").all()
 return {ready:ready(),busy,progress,counts,events}
 }
 return {preview,send,reask,resolveMemberChannels,answer,leave,status,isBusy:()=>busy,isReady:ready}
}
