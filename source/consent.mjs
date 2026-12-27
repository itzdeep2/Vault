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
export function invitation(code,scope,fields=choices){
 return [
 'Vault • Optional sharing request for the author of '+scope+'. Expires in 48 hours. Approval replaces your profile, including clearing omitted fields. Ignore to skip.',
 'Basic sharing gives current and future approved viewers your Slack ID, handle and display name. Example (fictional) @nova · Nova · UEXAMPLE1.',
 fields.includes('details')?'details — '+'Slack bio and public profile links for viewers. Real name and available email for you and the Vault owner only.':'',
 fields.includes('scan')?'scan — read your own SlackScan result in '+(scope==='this thread'?'this thread':'your latest matching thread among recent posts in #what-is-my-slack-id')+'. Share HCA and Hackatime trust with status viewers. Only you and the owner can see real name, email, joined date, NDA and visible Seen in labels. These may be historical.':'',
 fields.includes('ships')?'ships — public Ships projects and repository details for project viewers, refreshed hourly.':'',
 'Basic only: /vault allow '+code+'. Or append any of these words separated by spaces: '+fields.join(' '),
 'Allow everything listed: /vault allow '+code+' all',
 'Decline future requests: /vault decline '+code+' • Check: /vault status • Remove: /vault leave'
 ].filter(Boolean).join('\n')
}
function message(code,thread,fields){
 const text=invitation(code,thread?'this thread':'this direct message',fields)
 const button=(label,id,style)=>({type:'button',text:{type:'plain_text',text:label},action_id:id,value:code,style})
 return {text,blocks:[{type:'section',text:{type:'plain_text',text}},{type:'actions',elements:[
 {...button('Allow everything listed','vault_all','primary'),confirm:{title:{type:'plain_text',text:'Replace your profile?'},text:{type:'plain_text',text:'Share basic fields and '+fields.join(', ')+' as described above. Check /vault status after approval.'},confirm:{type:'plain_text',text:'Allow'},deny:{type:'plain_text',text:'Cancel'}}},
 button('Decline future requests','vault_decline','danger')
 ]}],unfurl_links:false,unfurl_media:false}
}
export function parseReply(m,id,bot){
 if(m.user!==bot||!m.thread_ts||m.thread_ts===m.ts||!/^\d{10}\.\d{6}$/.test(m.ts))return
 const chunks=[]
 function walk(x){if(!x||typeof x!=='object')return;if(typeof x.text==='string')chunks.push(x.text);for(const v of Object.values(x))if(typeof v==='object')walk(v)}
 walk(m.blocks);walk(m.attachments)
 let raw=[...new Set([m.text,...chunks].filter(Boolean))].join('\n').replace(/[*`]/g,'').replace(/<mailto:([^|>]+)(?:\|[^>]+)?>/g,'$1').replace(/<#[^|>]+\|([^>]+)>/g,'#$1')
 raw=raw.replace(/(Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status|Seen in \(\d+\)):/gi,'\n$1:').replace(/:\s*\n(?!\s*(?:Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status|Seen in)[: (])/gi,': ')
 const ids=[...raw.matchAll(/Slack ID:\s*(U[A-Z0-9]+)/gi)]
 if(!ids.length||ids.some(x=>x[1]!==id))return
 const f=k=>(raw.match(new RegExp(k+':[ \\t]*([^\\n]+)','i'))?.[1]||'').split(/Seen in \(/)[0].trim().slice(0,150)
 const name=f('Display Name')
 if(!name)return
 const count=raw.match(/Seen in \((\d+)\):/i)?.[1]
 const channels=[...new Set(raw.split(/Seen in \(\d+\):/i).slice(1).flatMap(t=>t.split(/\n(?:Slack ID|Display Name|Real Name|Username|Email|Joined|HCA Status|Hackatime Trust|NDA Status):|slack:|\n\s*Profile\b/i)[0].match(/#[\p{L}\p{N}_-]+/gu)||[]))].slice(0,300)
 return {name:name.slice(0,60),handle:f('Username').slice(0,40),ts:m.ts.replace('.',''),trust:f('Hackatime Trust').replace(/^(:[\w+-]+:|\p{Extended_Pictographic})\uFE0F?\s*/u,''),hca:f('HCA Status'),extra:{'Real name':f('Real Name'),Email:f('Email'),Joined:f('Joined'),NDA:f('NDA Status'),'Reported channel count':count,'Seen in':channels.join(', ')}}
}
export function consent({db,env,get,save,queue,audit,request=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
 const channel=env.VAULT_CHANNEL||'C0159TSJVH8',bot=env.SLACKSCAN_USER_ID||'U0912DSNWHF'
 db.exec('CREATE TABLE IF NOT EXISTS invitations(subject TEXT PRIMARY KEY,code TEXT UNIQUE,thread TEXT,state TEXT,at INTEGER,options TEXT);')
 const sql=q=>db.prepare(q),one=k=>sql('SELECT * FROM invitations WHERE subject=?').get(hash(k))
 let draft=null,busy=false,progress='Idle',next=0
 const ready=()=>!!(env.SLACK_BOT_TOKEN&&env.SLACK_APP_TOKEN&&env.SLACK_TEAM_ID)
 async function slack(method,args,token=env.SLACK_BOT_TOKEN){
 const read=!method.startsWith('chat.')
 for(let i=0;i<3;i++){
 const wait=Math.max(0,next-Date.now());next=Math.max(next,Date.now())+1300
 if(wait)await sleep(wait)
 const r=await request('https://slack.com/api/'+method+(read?'?'+new URLSearchParams(args):''),{method:read?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:read?undefined:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(20000)})
 if(r.status===429){next=Date.now()+1000*Math.max(1,Number(r.headers.get('retry-after'))||60);continue}
 const data=await r.json()
 if(data.error==='missing_scope')throw Error('missing_scope · '+method+' needs '+(method==='users.info'?'users:read':read?'channels:history':'chat:write')+' · reinstall Slack app')
 if(!r.ok||!data.ok)throw Error(['missing_scope','not_in_channel','invalid_auth','not_allowed_token_type','channel_not_found'].includes(data.error)?data.error:'Slack request failed')
 return data
 }
 throw Error('Slack rate limited')
 }
 function eligible(id,direct=false){
 const q=one(id)
 if(direct&&id===env.ADMIN_SLACK_ID&&q?.state==='failed')return true
 return !q||(!['blocked','processing'].includes(q.state)&&Date.now()-q.at>30*DAY)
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
 if(eligible(id,true))people.set(id,'')
 }else{
 const range=dates(b.from,b.to)
 let cursor='',n=0
 do{
 const r=await slack('conversations.history',{channel,...range,limit:100,cursor,inclusive:true})
 for(const m of r.messages){
 if(Number(m.ts)>=Number(range.latest)||m.bot_id||m.subtype||m.thread_ts&&m.thread_ts!==m.ts||!/^U[A-Z0-9]{6,}$/.test(m.user)||!m.reply_count||people.has(m.user)||!eligible(m.user))continue
 people.set(m.user,m.ts)
 if(people.size===20)break
 }
 cursor=r.response_metadata?.next_cursor
 }while(cursor&&people.size<20&&++n<5)
 }
 draft={key:randomBytes(16).toString('hex'),until:Date.now()+300000,people}
 return {key:draft.key,count:people.size,target:b.target?[...people.keys()][0]:undefined}
 }finally{busy=false}
 }
 async function issue(id,thread,fields){
 const prev=one(id),code=randomBytes(16).toString('hex')
 const put=sql('INSERT OR REPLACE INTO invitations VALUES(?,?,?,?,?,?)')
 put.run(hash(id),hash(code),thread,'pending',Date.now(),'offer:'+fields.join(' '))
 try{await slack('chat.postMessage',{channel:thread?channel:id,...thread?{thread_ts:thread}:{},...message(code,thread,fields)})}
 catch(e){
 if(sql("DELETE FROM invitations WHERE code=? AND state='pending'").run(hash(code)).changes&&prev)
 put.run(prev.subject,prev.code,prev.thread,prev.state,prev.at,prev.options)
 throw e
 }
 }
 async function reask(id,fields){
 if(!ready()||busy)throw Error('Configure Slack or wait for the current job')
 if(typeof id!=='string'||!/^U[A-Z0-9]{6,}$/.test(id)||!get(id))throw Error('Select an existing member')
 if(!Array.isArray(fields)||!fields.length||fields.length>3||fields.some(f=>!choices.includes(f)))throw Error('Choose permissions')
 const q=one(id)
 if(q&&(['blocked','processing','pending'].includes(q.state)||(id!==env.ADMIN_SLACK_ID&&Date.now()-q.at<30*DAY)))throw Error('Request unavailable. Check pending requests, opt-outs and the 30-day cooldown.')
 busy=true
 try{await issue(id,'',[...new Set(fields)]);audit({id:env.ADMIN_SLACK_ID},'Permission request sent · '+fields.join(' '))}
 finally{busy=false}
 }
 function send(key){
 if(busy||!draft||draft.key!==key||draft.until<Date.now())throw Error('Preview again')
 const people=draft.people;draft=null;busy=true;progress='Sending invitations'
 ;(async()=>{
 let sent=0
 try{
 for(const [id,thread] of people){
 if(!eligible(id,!thread))continue
 await issue(id,thread,choices)
 progress='Sent '+ ++sent+' of '+people.size
 }
 progress='Slack delivery complete · '+sent+' sent'
 }catch(e){progress='Stopped after '+sent+' · '+e.message}
 finally{busy=false;audit({id:env.ADMIN_SLACK_ID},progress)}
 })()
 }
 function leave(id){
 sql('INSERT OR REPLACE INTO invitations VALUES(?,NULL,?,?,?,?)').run(hash(id),'','blocked',Date.now(),'')
 sql('DELETE FROM sync_queue WHERE id=?').run(id)
 sql('DELETE FROM roster WHERE id=?').run(id)
 }
 async function collect(id,q){
 const valid=()=>{const x=one(id);return x?.state==='processing'&&x.code===q.code}
 try{
 const details=q.options.includes('details'),share=q.options.includes('ships')
 let record
 const scan=q.options.includes('scan')
 if(scan&&!q.thread){
 let cursor=''
 for(let i=0;i<5&&valid();i++){
 const r=await slack('conversations.history',{channel,limit:100,cursor})
 const parent=r.messages.find(m=>m.user===id&&!m.bot_id&&!m.subtype&&(!m.thread_ts||m.thread_ts===m.ts)&&m.reply_count>0)
 if(parent){q.thread=parent.ts;break}
 cursor=r.response_metadata?.next_cursor
 if(!cursor)break
 }
 if(!q.thread)throw Error('No recent thread. Post your own ID request and retry this command.')
 }
 if(scan){
 let cursor='',pages=0
 do{
 if(!valid())return
 const r=await slack('conversations.replies',{channel,ts:q.thread,limit:100,cursor},env.SLACK_BOT_TOKEN)
 if(!pages&&(!r.messages[0]||r.messages[0].user!==id||r.messages[0].ts!==q.thread))throw Error('Thread author mismatch')
 for(const m of r.messages){if(m.thread_ts!==q.thread)continue;const v=parseReply(m,id,bot);if(v&&(!record||v.ts>record.ts))record=v}
 cursor=r.response_metadata?.next_cursor
 }while(cursor&&++pages<10)
 if(cursor||!record)throw Error('No complete matching reply')
 }
 if(!valid())return
 if(!valid())return
 if(scan&&(!record?.hca||!record?.trust))throw Error('SlackScan reply lacks HCA or trust. Request a fresh result and retry.')
 const u=(await slack('users.info',{user:id})).user
 if(u?.id!==id||u.is_bot||u.deleted)throw Error('Invalid member')
 const p=u.profile||{},old=get(id)
 if(!valid())return
 if(record&&old?.replyTs&&record.ts<old.replyTs)throw Error('Newer profile already saved')
 const links=[]
 if(details)for(const v of Object.values(p.fields||{})){try{const url=new URL(v.value);if(url.protocol==='https:'&&!url.username&&!url.password&&links.length<10)links.push({title:String(v.alt||url.hostname).slice(0,60),url:url.href})}catch{}}
 const m={id,grant:hash(id),token:randomBytes(24).toString('hex'),name:String(record?.name||p.display_name||u.name||id).slice(0,60),handle:String(record?.handle||u.name||id).slice(0,40),bio:details?String(p.title||'').slice(0,280):'',links,replyTs:record?.ts||old?.replyTs||'',hca:scan&&record?.hca||'Not shared',trust:scan&&record?.trust||'Not shared',extra:(details||scan)?{...record?.extra,Email:record?.extra?.Email||(details?String(p.email||'').slice(0,254):''),'Real name':record?.extra?.['Real name']||(details?String(p.real_name||'').slice(0,100):'')}:{},share,updated:share&&old?.share?old.updated:0,projects:share&&old?.share?old.projects:[]}
 db.exec('BEGIN IMMEDIATE')
 try{
 sql('DELETE FROM sync_queue WHERE id=?').run(id)
 save(m);if(share)queue(m)
 sql("UPDATE invitations SET state='approved',thread='' WHERE subject=?").run(hash(id))
 audit({id},'Approved profile imported · '+q.options)
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){if(valid()){sql("UPDATE invitations SET state='failed' WHERE subject=?").run(hash(id));audit({id},'Import failed · '+e.message)}}
 }
 function answer(id,text){
 const [action,code,...opts]=text.trim().toLowerCase().split(/\s+/)
 const q=one(id)
 if(action==='status'&&q?.state==='approved'&&get(id)){
 const m=get(id)
 return 'Saved in Vault. HCA '+(m.hca==='Not shared'?'absent':'present')+' · Trust '+(m.trust==='Not shared'?'absent':'present')+' · Ships '+(m.share?'enabled':'off')+'. /vault leave removes your profile.'
 }
 if(action==='status'&&q?.state==='failed')return 'Import failed. Ask the owner to check Activity History. You can retry your original command before it expires.'
 if(action==='status'&&q&&['processing','failed','pending'].includes(q.state))return 'Vault request: '+q.state+'. Use /vault leave to withdraw.'
 if(!['allow','decline'].includes(action))return null
 if(!q||!['pending','failed'].includes(q.state)||q.code!==hash(code||'')||Date.now()-q.at>2*DAY)return 'Invalid, expired or already used request.'
 if(action==='decline'){sql("UPDATE invitations SET state='blocked',thread='',code=NULL WHERE subject=?").run(hash(id));return 'Declined. Existing records are unchanged. /vault leave removes them.'}
 const modern=q.options.startsWith('offer:')
 const allowed=modern?q.options.slice(6).split(' '):['details','ships']
 const selected=modern&&opts.length===1&&opts[0]==='all'?allowed:opts
 if(selected.some(x=>!allowed.includes(x)))return 'Invalid permission for this request.'
 const options=[...new Set([...selected,...(q.thread&&selected.includes('details')&&!modern?['scan']:[])])].join(' ')
 sql("UPDATE invitations SET state='processing' WHERE subject=?").run(hash(id))
 void collect(id,{...q,options})
 return 'Consent received. Saving your profile now. Use /vault status to check the result.'
 }
 sql("UPDATE invitations SET state='failed' WHERE state='processing'").run()
 function expire(){sql("UPDATE invitations SET state='expired',thread='',code=NULL WHERE state IN ('pending','failed') AND at<?").run(Date.now()-2*DAY)}
 expire();setInterval(expire,3600000).unref()
 function status(){
 const counts=Object.fromEntries(sql('SELECT state,count(*) AS n FROM invitations GROUP BY state').all().map(r=>[r.state,r.n]))
 const events=sql("SELECT at,actor,action FROM audit WHERE action LIKE 'Approved profile imported%' OR action LIKE 'Import failed%' ORDER BY rowid DESC LIMIT 10").all()
 return {ready:ready(),busy,progress,counts,events}
 }
 const feedback=(channel,user,text)=>slack('chat.postEphemeral',{channel,user,text})
 return {preview,send,reask,answer,leave,status,feedback}
}
