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
export function invitation(code,scope){
 return 'Vault is an independent directory. Optional request for the author of '+scope+'. Approving replaces your Vault profile. Current and future approved viewers can see shared fields until /vault leave. Email, real name, joined date, NDA and channel labels are owner-only. Ignore to skip. This request expires in 48 hours.\n'+
 'Example (fictional): @nova · Nova · UEXAMPLE1. Run /vault allow '+code+' to share your Slack ID, handle and display name once. Add details to include real name, email, joined date, bio, public links, HCA, trust, NDA and visible channel labels from your Slack profile and, for thread requests, your own SlackScan reply where available. Add ships to share public Ships projects and GitHub repository details with hourly refresh.\n'+
 'Example with both options: /vault allow '+code+' details ships · Decline future requests: /vault decline '+code
}
export function parseReply(m,id,bot){
 if(m.user!==bot||!m.thread_ts||m.thread_ts===m.ts||!/^\d{10}\.\d{6}$/.test(m.ts))return
 const chunks=[]
 function walk(x){if(!x||typeof x!=='object')return;if(typeof x.text==='string')chunks.push(x.text);for(const v of Object.values(x))if(typeof v==='object')walk(v)}
 walk(m.blocks);walk(m.attachments)
 const raw=[...new Set([m.text,...chunks].filter(Boolean))].join('\n').replace(/[*`]/g,'').replace(/<mailto:([^|>]+)(?:\|[^>]+)?>/g,'$1').replace(/<#[^|>]+\|([^>]+)>/g,'#$1')
 const ids=[...raw.matchAll(/Slack ID:\s*(U[A-Z0-9]+)/gi)]
 if(!ids.length||ids.some(x=>x[1]!==id))return
 const f=k=>(raw.match(new RegExp(k+':\\s*([^\\n]+)','i'))?.[1]||'').split(/Seen in \(/)[0].trim().slice(0,150)
 const name=f('Display Name')
 if(!name)return
 const channels=[...new Set((raw.split(/Seen in \(\d+\):/i)[1]||'').match(/#[\w-]+/g)||[])].slice(0,300)
 return {name:name.slice(0,60),handle:f('Username').slice(0,40),ts:m.ts.replace('.',''),trust:f('Hackatime Trust').replace(/^(:[\w+-]+:|\p{Extended_Pictographic})\s*/u,''),hca:f('HCA Status'),extra:{'Real name':f('Real Name'),Email:f('Email'),Joined:f('Joined'),NDA:f('NDA Status'),'Seen in':channels.join(', ')}}
}
export function consent({db,env,get,save,queue,audit,request=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
 const channel=env.VAULT_CHANNEL||'C0159TSJVH8',bot=env.SLACKSCAN_USER_ID||'U0912DSNWHF'
 db.exec('CREATE TABLE IF NOT EXISTS invitations(subject TEXT PRIMARY KEY,code TEXT UNIQUE,thread TEXT,state TEXT,at INTEGER,options TEXT);')
 const sql=q=>db.prepare(q),one=k=>sql('SELECT * FROM invitations WHERE subject=?').get(hash(k))
 let draft=null,busy=false,progress='Idle',next=0
 const ready=()=>!!(env.SLACK_BOT_TOKEN&&env.SLACK_APP_TOKEN&&env.SLACK_TEAM_ID)
 async function slack(method,args,token=env.SLACK_BOT_TOKEN){
 const read=method!=='chat.postMessage'
 for(let i=0;i<3;i++){
 const wait=Math.max(0,next-Date.now());next=Math.max(next,Date.now())+1300
 if(wait)await sleep(wait)
 const r=await request('https://slack.com/api/'+method+(read?'?'+new URLSearchParams(args):''),{method:read?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:read?undefined:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(20000)})
 if(r.status===429){next=Date.now()+1000*Math.max(1,Number(r.headers.get('retry-after'))||60);continue}
 const data=await r.json()
 if(!r.ok||!data.ok)throw Error(['missing_scope','not_in_channel','invalid_auth','not_allowed_token_type','channel_not_found'].includes(data.error)?data.error:'Slack request failed')
 return data
 }
 throw Error('Slack rate limited')
 }
 function eligible(id){
 const q=one(id)
 return !q||(!['blocked','processing'].includes(q.state)&&Date.now()-q.at>30*DAY)
 }
 async function preview(b){
 if(!ready()||busy)throw Error('Configure Slack or wait for the current job')
 busy=true;draft=null
 try{
 const people=new Map()
 if(b.target){
 let id=String(b.target).trim().replace(/^@/,'')
 if(!/^U[A-Z0-9]{6,}$/.test(id)){
 const rows=sql('SELECT data FROM roster').all().map(x=>JSON.parse(x.data)).filter(x=>x.handle.toLowerCase()===id.toLowerCase())
 if(rows.length!==1)throw Error('Use a Slack ID for an unknown or ambiguous username')
 id=rows[0].id
 }
 if(eligible(id))people.set(id,'')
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
 return {key:draft.key,count:people.size}
 }finally{busy=false}
 }
 function send(key){
 if(busy||!draft||draft.key!==key||draft.until<Date.now())throw Error('Preview again')
 const people=draft.people;draft=null;busy=true;progress='Sending invitations'
 ;(async()=>{
 let sent=0
 try{
 for(const [id,thread] of people){
 if(!eligible(id))continue
 const code=randomBytes(8).toString('hex')
 sql('INSERT OR REPLACE INTO invitations VALUES(?,?,?,?,?,?)').run(hash(id),hash(code),thread,'pending',Date.now(),'')
 try{await slack('chat.postMessage',{channel:thread?channel:id,...thread?{thread_ts:thread}:{},text:invitation(code,thread?'this thread':'this direct message'),unfurl_links:false,unfurl_media:false})}
 catch(e){sql("DELETE FROM invitations WHERE code=? AND state='pending'").run(hash(code));throw e}
 progress='Sent '+ ++sent+' of '+people.size
 }
 progress='Finished · '+sent+' invitations sent'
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
 if(q.thread&&details){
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
 const u=(await slack('users.info',{user:id})).user
 if(u?.id!==id||u.is_bot||u.deleted)throw Error('Invalid member')
 const p=u.profile||{},old=get(id)
 if(!valid())return
 if(record&&old?.replyTs&&record.ts<old.replyTs)throw Error('Newer profile already saved')
 const links=[]
 if(details)for(const v of Object.values(p.fields||{})){try{const url=new URL(v.value);if(url.protocol==='https:'&&!url.username&&!url.password&&links.length<10)links.push({title:String(v.alt||url.hostname).slice(0,60),url:url.href})}catch{}}
 const m={id,grant:hash(id),token:randomBytes(24).toString('hex'),name:String(record?.name||p.display_name||u.name||id).slice(0,60),handle:String(record?.handle||u.name||id).slice(0,40),bio:details?String(p.title||'').slice(0,280):'',links,replyTs:record?.ts||old?.replyTs||'',hca:details&&record?.hca||'Not shared',trust:details&&record?.trust||'Not shared',extra:details?{...record?.extra,'Real name':record?.extra?.['Real name']||String(p.real_name||'').slice(0,100)}:{},share,updated:share&&old?.share?old.updated:0,projects:share&&old?.share?old.projects:[]}
 save(m);if(share)queue(m)
 sql("UPDATE invitations SET state='approved',thread='' WHERE subject=?").run(hash(id))
 audit({id},'Approved profile imported · '+q.options)
 }catch(e){if(valid()){sql("UPDATE invitations SET state='failed' WHERE subject=?").run(hash(id));audit({id},'Import failed · '+e.message)}}
 }
 function answer(id,text){
 const [action,code,...opts]=text.trim().toLowerCase().split(/\s+/)
 const q=one(id)
 if(action==='status'&&q&&['processing','failed','pending'].includes(q.state))return 'Vault request: '+q.state+'. Use /vault leave to withdraw.'
 if(!['allow','decline'].includes(action))return null
 if(!q||!['pending','failed'].includes(q.state)||q.code!==hash(code||'')||Date.now()-q.at>2*DAY||opts.some(x=>!['ships','details'].includes(x)))return 'Invalid, expired or already used request.'
 if(action==='decline'){sql("UPDATE invitations SET state='blocked',thread='',code=NULL WHERE subject=?").run(hash(id));return 'Declined. Existing records are unchanged. /vault leave removes them.'}
 const options=opts.join(' ')
 sql("UPDATE invitations SET state='processing',options=? WHERE subject=?").run(options,hash(id))
 void collect(id,{...q,options})
 return 'Approved. Check /vault status shortly. /vault leave removes your record.'
 }
 sql("UPDATE invitations SET state='failed' WHERE state='processing'").run()
 function expire(){sql("UPDATE invitations SET state='expired',thread='',code=NULL WHERE state IN ('pending','failed') AND at<?").run(Date.now()-2*DAY)}
 expire();setInterval(expire,3600000).unref()
 return {preview,send,answer,leave,status:()=>({ready:ready(),busy,progress})}
}
