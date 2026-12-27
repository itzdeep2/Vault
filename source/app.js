const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let d,page='Directory',search='',filters={hca:[],trust:[]},timer
const known={hca:['verified','verified_eligible','needs_submission'],trust:['Trusted','Banned']}
const group=(m,f)=>d.labels[f+':'+m[f]]||(known[f].includes(m[f])||m[f]==='Not shared'?m[f]:'Uncategorised')
const btn=(text,cmd,c='')=>'<button type="button" class="'+c+'" data-do="'+esc(cmd)+'">'+esc(text)+'</button>'
const link=(title,url)=>/^https:\/\//i.test(url||'')?'<a rel="noopener noreferrer" target="_blank" href="'+esc(url)+'">'+esc(title)+' ↗</a>':''
const date=t=>t?new Date(t).toLocaleString():'Never'
function note(t){$('aside').textContent=t;$('aside').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('aside').hidden=true,4300)}
async function load(){
 try {
 const r=await fetch('/api')
 if(r.status===401){document.body?.classList.add('locked');$('nav').innerHTML='';$('#mode').textContent='';modal.close();d=null;return main.innerHTML='<div class="box narrow gate"><div class="gate-symbol"><img class="flag" src="/flag.png" alt="Hack Club"></div><div class="eye">VAULT / RESTRICTED</div><h1>IDENTITY REQUIRED</h1><p>Authenticate with your approved Hack Club account.</p><a class="btn" href="/login">AUTHENTICATE →</a><div class="gate-foot">PRIVATE ACCESS · NO PUBLIC REGISTRATION</div></div>'}
 if(!r.ok)throw Error('Unavailable')
 d=await r.json();if(!Array.isArray(d.flags)||!Array.isArray(d.people))throw Error('Invalid response');if(!d.flags.includes('directory')&&page==='Directory'&&!d.flags.includes('sync'))page='My profile';render()
 }catch{
 d=null;modal.close();modal.innerHTML='';$('nav').innerHTML='';$('#mode').textContent=''
 main.innerHTML='<section class="box narrow gate"><h1>Vault unavailable</h1><p>The dashboard could not load. Try again or check the service logs.</p><a class="btn" href="/">Retry</a></section>'
 }
}
async function post(path,b={}){
 try {
 const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})
 const data=await r.json()
 if(r.status===401)return location.reload()
 if(!r.ok){if(path.startsWith('sync'))render();return note(data.error||'Please sign in again')}
 if(path==='logout')return location.reload()
 note(data.message||'Changes saved');await load()
 }catch{if(path.startsWith('sync')&&d)render();note('Connection failed. Retry when the service is available.')}
}
function pages(){
 return [...d.flags.includes('directory')?['Directory','Individual Lookup']:[],...d.flags.includes('projects')?['Projects']:[],'My profile','JSON Import','SlackScan Import','Ships Sync',...d.admin?['Consent requests','Activity History','Access Control']:[],...d.flags.includes('categories')?['Categories']:[],'Settings',...d.demo?[]:['Sign out']]
}
function render(){
 main.onchange=null
 if(!pages().includes(page))page='My profile'
 $('nav').innerHTML=pages().map(x=>btn(x,'page '+x,page===x?'on':'')).join('')
 $('#mode').textContent=d.demo?'DEMO / FICTIONAL DATA':d.admin?'OWNER SESSION':'MEMBER SESSION'
 document.body?.classList.remove('locked')
 if(page==='Directory')directory()
 else if(page==='Projects')projectsPage()
 else if(['My profile','JSON Import','SlackScan Import'].includes(page))profile(page)
 else if(page==='Individual Lookup')lookupPage()
 else if(page==='Ships Sync')shipsPage()
 else if(page==='Activity History')activityPage()
 else if(page==='Consent requests')invitationPage()
 else if(page==='Settings')settingsPage()
 else admin()
}
function matchSharedRecord(term,people){
 const q=term.trim().replace(/^@/,'').toLowerCase()
 return q?people.filter(m=>[m.id,m.handle,m.name].some(v=>String(v||'').toLowerCase()===q)):[]
}
function lookupPage(){
 main.innerHTML='<div class="eye">Directory / Lookup</div><h1>Individual lookup</h1><section class="box"><p>Search exact username, display name or Slack ID among published profiles you can access.</p><form class="row"><input class="grow" id="lookup" required maxlength="100" placeholder="@username or Slack ID" aria-label="Username or Slack ID"><button class="primary">Find member</button></form><div id="lookupresults" aria-live="polite"></div></section>'
 $('form').onsubmit=e=>{
 e.preventDefault()
 const matches=matchSharedRecord($('#lookup').value,d.people)
 $('#lookupresults').innerHTML=matches.map(m=>'<article class="row spread"><div><b>'+esc(m.name)+'</b><small>@'+esc(m.handle)+' · '+esc(m.id)+'</small></div>'+btn('Open shared record','view '+m.id)+'</article>').join('')||'<p>No matching shared profile.</p>'
 if(d.admin){$('#lookupresults').insertAdjacentHTML('beforeend',btn('Request consent','request-consent'))}
 }
}
function contactsFromJSON(text){
 if(text.length>64000)throw Error('Choose a file under 64 KB.')
 const arr=JSON.parse(text),rows=Array.isArray(arr)?arr:[arr],ids=new Set()
 if(!rows.length||rows.length>200)throw Error('Use 1 to 200 contacts.')
 return rows.map((v,i)=>{
 const name=String(v?.username||'').trim().replace(/^@/,'')
 const id=String(v?.slack_id||'').trim().toUpperCase()
 if(typeof v?.username!=='string'||!name||name.length>80||/[\x00-\x1f]/.test(name)||!/^U[A-Z0-9]{6,}$/.test(id)||ids.has(id))throw Error('Invalid contact or repeated Slack ID at row '+(i+1))
 ids.add(id);return {name,id}
 })
}
function paintDelivery(){
 const info=d.invites||{},counts=info.counts||{}
 const out=$('#delivery')
 if(!out)return
 out.innerHTML='<h3>'+esc(info.ready?info.progress:'Missing Slack credentials')+'</h3><p>All requests · '+Number(counts.pending||0)+' pending · '+Number(counts.processing||0)+' saving · '+Number(counts.approved||0)+' approved · '+Number(counts.failed||0)+' failed</p><h3>Recent import results</h3>'+((info.events||[]).map(x=>{
 const m=d.people.find(p=>p.id===x.actor)
 return '<article>'+esc(x.action)+'<small>'+esc(date(x.at))+' · '+esc(x.actor)+'</small>'+(m?btn('View saved profile','view '+m.id):'')+'</article>'
 }).join('')||'<p>No saved or failed imports recorded yet.</p>')
}
let checking=false
async function refreshDelivery(){
 if(checking||page!=='Consent requests'||!d?.admin||document.hidden)return
 checking=true
 const previous=d
 try{
 const r=await fetch('/api',{cache:'no-store'})
 if(r.status===401)return lockScreen()
 if(!r.ok)throw Error()
 const current=await r.json()
 if(previous!==d||page!=='Consent requests')return
 if(!current.admin||current.id!==previous.id)return lockScreen()
 d=current;paintDelivery()
 }catch{if(page==='Consent requests'&&$('#delivery'))$('#delivery').textContent='Status unavailable. Retrying…'}finally{checking=false}
}
function invitationPage(){
 main.innerHTML=`<div class="eye">Owner / Slack</div><h1>Consent requests</h1><section class="box"><p>Preview up to 20 recent thread authors per batch. A preview sends nothing. Each person can decline or approve for 48 hours. No replies are read before approval.</p><form><div class="row"><label>From · IST<input id="startinvite" placeholder="DD/MM/YY"></label><label>Through · IST<input id="endinvite" placeholder="DD/MM/YY"></label></div><label>Or send one direct request instead<input id="targetinvite" placeholder="Slack ID, shared name or @handle"></label><label>Optional local contacts JSON<input id="contacts" type="file" accept=".json,application/json"></label><small>Username and Slack ID pairs stay in this tab. Choose one recipient and verify the ID before sending.</small><label>Choose recipient<select id="contactpick"><option value="">Select a contact</option></select></label><button class="primary">Preview recipients</button></form><article id="sendpanel" role="status"></article><div id="delivery" aria-live="polite"></div>${btn('Refresh progress','delivery-refresh')}</section>`
 const form=$('form'),panel=$('#sendpanel')
 paintDelivery()
 let contacts=[]
 const pick=$('#contactpick'),target=$('#targetinvite')
 $('#contacts').onchange=async e=>{
 const file=e.target.files[0]
 contacts=[];pick.length=1;target.value='';revision++;panel.textContent=''
 if(!file)return
 try{
 if(file.size>64000)throw Error('Choose a file under 64 KB.')
 contacts=contactsFromJSON(await file.text())
 for(const c of contacts)pick.add(new Option('@'+c.name+' · '+c.id,c.id))
 panel.textContent='Choose a contact or type a username.'
 }catch(err){panel.textContent=err instanceof SyntaxError?'Invalid JSON':err.message}
 }
 pick.onchange=()=>{target.value=pick.value;revision++;panel.textContent=''}
 target.oninput=()=>{pick.value=''}
 let revision=0
 form.oninput=()=>{revision++;panel.textContent=''}
 form.onsubmit=async e=>{
 e.preventDefault()
 const current=++revision
 panel.textContent='Preparing preview…'
 try{
 let chosen=target.value.trim()
 if(contacts.length&&!chosen)throw Error('Select one contact before previewing.')
 const matches=contacts.filter(c=>c.name.toLowerCase()===chosen.replace(/^@/,'').toLowerCase())
 if(!/^U[A-Z0-9]{6,}$/.test(chosen)&&matches.length>1)throw Error('Multiple contacts match. Choose the intended ID in the dropdown.')
 if(matches.length===1&&!/^U[A-Z0-9]{6,}$/.test(chosen))chosen=matches[0].id
 const r=await fetch('/invite-preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({from:$('#startinvite').value.trim(),to:$('#endinvite').value.trim(),target:chosen})})
 const result=await r.json()
 if(current!==revision)return
 panel.textContent=r.ok?(result.count?(result.target?'Confirm Slack ID '+result.target+' ':result.count+' eligible recipients. '):'No eligible recipients. Check pending requests, opt-outs and the 30-day cooldown.'):result.error||'Sign in again.'
 if(result.count){
 const b=document.createElement('button');b.textContent='Send '+result.count+' requests';panel.append(b)
 b.onclick=()=>{if(confirm('Send these Slack invitations now?')){b.disabled=true;post('invite-send',{key:result.key})}}
 }
 }catch(e){panel.textContent=e.message||'Preview failed. Try again.'}
 }
}
function shipsPage(){
 const m=d.people.find(x=>x.id===d.id)
 main.innerHTML='<div class="eye">Integrations / Ships</div><h1>Ships sync</h1>'+syncPanel()+'<section class="box"><h3>My projects</h3><p>'+esc(d.connected?'Ships v2 · public projects':'Own Ships key not configured')+' · '+(m?.projects?.length||0)+' saved</p><p>Last successful sync: '+esc(date(m?.updated))+'</p>'+(m?.error?'<p>Previous sync failed; saved projects retained.</p>':'')+(m?.share&&d.connected?btn('Check & save my Ships projects','sync-own','primary'):btn('Configure sharing','page My profile'))+' '+btn('Refresh status','refresh')+'</section>'
}
function activityPage(){
 main.innerHTML='<div class="eye">Operations / Audit</div><h1>Activity history</h1><section class="box"><div class="row spread"><h3>Recent activity</h3>'+btn('Refresh','refresh')+'</div>'+d.audit.map(x=>'<article>'+esc(x.action)+'<small>'+esc(date(x.at))+' · '+esc(x.actor)+'</small></article>').join('')+(!d.audit.length?'<p>No activity recorded.</p>':'')+'</section>'
}
function settingsPage(){
 main.innerHTML='<div class="eye">System / Settings</div><h1>Settings</h1><section class="box narrow"><h3>Session security</h3><p>New sessions last '+esc(d.sessionHours||72)+' hours at most. Restarts and revocations end sessions independently.</p>'+ (d.admin?'<form><label>Maximum session duration<select id="sessionhours">'+[12,24,48,72].map(n=>'<option value="'+n+'"'+(n===(d.sessionHours||72)?' selected':'')+'>'+n+' hours</option>').join('')+'</select></label><button class="primary">Save settings</button></form><article>'+btn('End other sessions','lock','danger')+'</article>':'')+btn('Sign out','page Sign out')+'<article><h3>Integrations</h3><p>Ships: '+(d.connected?'Configured for this account':'Not configured for this account')+'</p><p>Cloudflare Access is managed separately. Credentials are configured on the server, never in this dashboard.</p></article></section>'
 if(d.admin)$('form').onsubmit=e=>{e.preventDefault();post('settings',{hours:Number($('#sessionhours').value)})}
}
function parseOwnJson(raw,id){
 if(typeof raw!=='string'||raw.length>20000)throw Error('Use a JSON file under 20 KB.')
 const p=JSON.parse(raw)
 if(!p||typeof p!=='object'||Array.isArray(p)||p.id!==id)throw Error('Use one profile object with your own signed-in Slack ID.')
 const limits={name:60,handle:40,bio:280}
 for(const [k,n] of Object.entries(limits))if(k in p&&(typeof p[k]!=='string'||p[k].length>n||((k==='name'||k==='handle')&&!p[k].trim())))throw Error('Invalid '+k)
 if('links' in p&&(!Array.isArray(p.links)||p.links.length>10||p.links.some(l=>{try{return !l||typeof l.title!=='string'||!l.title.trim()||l.title.length>60||l.title.includes('|')||/[\r\n]/.test(l.title)||typeof l.url!=='string'||/[\r\n|]/.test(l.url)||new URL(l.url).protocol!=='https:'||new URL(l.url).username||new URL(l.url).password}catch{return true}})))throw Error('Use up to 10 valid titled HTTPS links.')
 if(!Object.keys(limits).some(k=>k in p)&&!('links' in p))throw Error('No supported profile fields found.')
 return Object.fromEntries([...Object.keys(limits),'links'].filter(k=>Object.hasOwn(p,k)).map(k=>[k,p[k]]))
}
function syncPanel(){
 const q=d.syncState||{}
 if(!d.flags.includes('sync'))return ''
 return '<section class="sync-panel"><div><h3>Ships synchronisation</h3><p>'+Number(q.connected||0)+' connected · '+Number(q.queued||0)+' queued'+(q.active?' · Running':'')+(q.next>Date.now()?' · Next request after '+esc(date(q.next)):'')+'</p></div><div class="row">'+btn('Refresh status','refresh')+btn('Queue all shared projects','sync-all','primary')+'</div></section>'
}
function projectsPage(){
 const all=d.people.flatMap(m=>m.projects.map(p=>({...p,m})))
 main.innerHTML=`<div class="eye">Restricted / Ships</div><h1>Project archive</h1>${syncPanel()}
 <div class="row tools box"><input id="findproject" aria-label="Search projects" placeholder="Search project, member or repository"><select id="program" aria-label="Program"><option value="">All programs</option>${unique(all.map(p=>p.ysws).filter(Boolean)).map(v=>'<option>'+esc(v)+'</option>').join('')}</select><select id="order" aria-label="Order"><option>Newest</option><option>Most hours</option></select></div><p id="total"></p><div class="cards"></div>`
 function draw(){
 const term=$('#findproject').value.toLowerCase().trim()
 const subset=all.filter(p=>(!$('#program').value||p.ysws===$('#program').value)&&[p.m.name,p.m.handle,p.description,p.code_url,p.github_username,p.ysws].join(' ').toLowerCase().includes(term))
 subset.sort((a,b)=>$('#order').value==='Newest'?b.approved_at-a.approved_at:b.hours-a.hours)
 $('#total').textContent=subset.length+' projects  /  '+Number(subset.reduce((v,p)=>v+p.hours,0).toFixed(1))+' hours'
 $('.cards').innerHTML=subset.map(p=>`<section class="box"><div class="row spread"><span class="eye">${esc(p.ysws||'Ships')}</span><b>${p.hours} h</b></div><h3>${esc(p.description||'Untitled project')}</h3><p>${p.approved_at?date(p.approved_at*1000):'No approval date'}</p><div class="row">${btn('@'+p.m.handle,'view '+p.m.id)} ${link('Code',p.code_url)} ${link('Demo',p.demo_url)}</div></section>`).join('')||'<p>No matching shared projects.</p>'
 }
 $('#findproject').oninput=draw
 $('#program').onchange=draw
 $('#order').onchange=draw
 draw()
}
const title=f=>f==='hca'?'HCA status':'Trust · shared'
const unique=a=>[...new Set(a)].sort()
function directory(){
 const projects=d.people.flatMap(m=>m.projects)
 const menus=(d.flags.includes('status')?['hca','trust']:[]).map(f=>{
 const opts=unique(d.people.map(m=>group(m,f)))
 filters[f]=filters[f].filter(x=>opts.includes(x))
 return '<details><summary>'+title(f)+'</summary><div class="box">'+opts.map(o=>'<label><input type="checkbox" data-filter="'+f+'" value="'+esc(o)+'" '+(filters[f].includes(o)?'checked':'')+'> '+esc(o)+'</label>').join('')+'</div></details>'
 }).join('')
 main.innerHTML='<div class="row spread"><div><div class="eye">Restricted / Records</div><h1>Member files</h1><p>Shared profiles · Slack, Hack Club Auth and Ships</p></div>'+'</div>'+syncPanel()+'<div class="stats">'+['Shared profiles','Projects shipped','Hours logged'].map((x,i)=>'<div><small>'+x+'</small><strong>'+[d.people.length,projects.length,+projects.reduce((a,p)=>a+p.hours,0).toFixed(1)][i]+'</strong></div>').join('')+'</div><section class="box table"><div class="row tools"><input aria-label="Search" id="q" placeholder="Search name, @handle, Slack ID or project…" value="'+esc(search)+'">'+menus+'<select aria-label="Sort members" id="sort"><option>Name A–Z</option><option>Most projects</option><option>Last sync</option></select>'+btn('Reset' ,'reset')+'</div><div class="scroll"><table><thead><tr><th>Member</th><th>HCA status</th><th>Trust · shared</th><th>Ships</th><th>Last sync</th><th></th></tr></thead><tbody></tbody></table></div><div class="tools muted" id="count"></div></section>'
 $('#sort').onchange=table
 $('#q').oninput=e=>{search=e.target.value;table()}
 main.onchange=e=>{if(e.target.dataset.filter){for(const f in filters)filters[f]=[...document.querySelectorAll('[data-filter='+f+']:checked')].map(x=>x.value);table()}}
 table()
}
function tag(m,f){
 const value=group(m,f),raw=m[f],tone=['Trusted','verified','verified_eligible'].includes(raw)?'good':raw==='Banned'?'bad':raw==='Not shared'?'':'wait'
 return '<span class="tag '+tone+'">'+esc(value)+'</span>'+(raw===value?'':'<small>'+esc(raw)+'</small>')
}
function table(){
 const matches=d.people.filter(m=>[m.id,m.name,m.handle,m.bio,...m.projects.flatMap(p=>[p.description,p.ysws,p.github_username])].join(' ').toLowerCase().includes(search.trim().replace(/^@/,'').toLowerCase())&&Object.keys(filters).every(f=>!filters[f].length||filters[f].includes(group(m,f))))
 const sort=$('#sort').value
 matches.sort((a,b)=>sort==='Most projects'?b.projects.length-a.projects.length:sort==='Last sync'?b.updated-a.updated:a.name.localeCompare(b.name))
 $('tbody').innerHTML=matches.map(m=>'<tr data-do="view '+m.id+'"><td><button class="person"><span class="avatar">'+esc(m.name.split(/\s+/).map(s=>s[0]).join('').slice(0,2))+'</span><span>'+esc(m.name)+'<small>@'+esc(m.handle)+'</small></span></button></td><td>'+tag(m,'hca')+'</td><td>'+tag(m,'trust')+'</td><td>'+m.projects.length+'</td><td class="muted">'+(m.error?'Retry pending':m.share?date(m.updated):'Off')+'</td><td>›</td></tr>').join('')
 $('#count').textContent=matches.length+' of '+d.people.length+' members'+(matches.length?'':' · No matches')+'   ·   '+Object.values(filters).flat().length+' filters selected'
}
function repos(projects){
 const found=new Map()
 for(const p of projects){
 if(!p.code_url)continue
 let u;try{u=new URL(p.code_url)}catch{continue}
 const [owner,repo]=u.pathname.split('/').slice(1,3)
 if(u.hostname!=='github.com'||!owner||!repo)continue
 const name=owner+'/'+repo
 found.set(name,'https://github.com/'+name)
 }
 return found.size?'<h3>GitHub repositories</h3><div class="repos">'+[...found].map(([name,url])=>link(name,url)).join('')+'</div>':''
}
function view(m){
 modal.innerHTML='<div class="eye">Restricted / Member file</div><div class="row spread"><h2>'+esc(m.name)+'</h2>'+btn('Close','close')+'</div><p>@'+esc(m.handle)+' · '+m.id+'</p><p>'+esc(m.bio)+'</p><div class="row">HCA '+tag(m,'hca')+' Shared trust '+tag(m,'trust')+'</div><br><div class="row">'+m.links.map(l=>link(l.title,l.url)).join(' ')+'</div><br>'+repos(m.projects)+'<h3>Ships history ('+m.projects.length+')</h3>'+m.projects.map(p=>'<article><b>'+esc(p.ysws)+'</b> · '+Number(p.stars||0)+' GitHub stars · '+p.hours+' h '+(p.approved_at?' · '+date(p.approved_at*1000):'')+'<p>'+esc(p.description)+'</p><div class="row">'+[link('Code',p.code_url),link('Demo',p.demo_url),link('Screenshot',p.screenshot_url),/^[a-z0-9-]+$/i.test(p.github_username)?link('@'+p.github_username,'https://github.com/'+p.github_username):''].join(' ')+'</div></article>').join('')
 if(m.extra)modal.insertAdjacentHTML('beforeend',Object.entries(m.extra).filter(([,v])=>v).map(([k,v])=>'<article><b>'+esc(k)+'</b><p>'+esc(v)+'</p></article>').join(''))
 if(d.admin&&!d.demo)modal.insertAdjacentHTML('beforeend','<section class="box"><h3>Request permission again</h3><p>Choose what to request. The member decides what to share. Approval replaces their profile and clears omitted fields.</p>'+[['details','Slack details including email and bio'],['scan','Own SlackScan reply including HCA, trust, NDA and visible channel labels'],['ships','Ships projects and repository refresh']].map(([key,label])=>'<p><label><input type="checkbox" name="askField" value="'+key+'"> '+label+'</label></p>').join('')+btn('Request permission again','reask '+m.id)+'<p id="askResult" role="status"></p></section>')
 modal.showModal()
}
function checkRange(from,to,ts){
 function midnight(value){
 const match=/^(\d{2})\/(\d{2})\/(\d{2})$/.exec(value.trim())
 if(!match)throw Error('Enter both dates in DD/MM/YY format.')
 const [,day,month,year]=match.map(Number)
 const time=Date.UTC(2000+year,month-1,day)
 const d=new Date(time)
 if(d.getUTCDate()!==day||d.getUTCMonth()!==month-1)throw Error('Enter a valid calendar date.')
 return time-19800000
 }
 const start=midnight(from),end=midnight(to)
 if(start>end)throw Error('From must be on or before To.')
 const instant=Math.floor(Number(ts)/1000)
 if(instant<start||instant>=end+86400000)throw Error('This reply falls outside your selected dates in India.')
 return new Date(instant).toLocaleString('en-GB',{timeZone:'Asia/Kolkata'})+' IST'
}
function ownReply(raw,link,id){
 let url
 try{url=new URL(link)}catch{throw Error('Copy the link to your individual SlackScan reply.')}
 const ts=url.pathname.match(/^\/archives\/C0159TSJVH8\/p(\d{16})\/?$/)?.[1]
 if(!ts||url.protocol!=='https:'||!['hackclub.slack.com','hackclub.enterprise.slack.com'].includes(url.hostname))throw Error('Use the SlackScan reply link from #what-is-my-slack-id.')
 const lines=raw.replace(/[*_`]/g,c=>c==='_'?'_':'').split(/\r?\n/).map(s=>s.trim())
 function field(label){
 const found=lines.filter(l=>l.toLowerCase().startsWith(label.toLowerCase()+':'))
 if(found.length>1)throw Error('Paste just one reply.')
 return found[0]?.slice(label.length+1).trim()||''
 }
 if(field('Slack ID')!==id)throw Error('Use a reply with your signed-in Slack ID.')
 const name=field('Display Name')
 const trust=field('Hackatime Trust').replace(/^(:[\w+-]+:|[🟥🟩🟨🟧🔴🟢🟡])\s*/u,'').trim()
 if(!name||name.length>60||trust.length>50)throw Error('Check the display name and trust label in the pasted reply.')
 return {name,trust,ts}
}
function profile(mode='My profile'){
 const m=d.people.find(x=>x.id===d.id)
 main.innerHTML=`<section class="narrow box"><h1>${esc(mode)}</h1><p>Only invited viewers can see what you publish. Your Slack ID (${d.id}) is included. Email stays private.</p>
 <article><h3>My Ships projects</h3><p>${d.connected?'Ships v2 available':'No Ships v2 available'} · ${m?.projects?.length||0} saved · ${d.syncState?.ownQueued?'Queued':'Last sync: '+esc(date(m?.updated))}</p>${m?.share&&d.connected?btn('Check & save my Ships projects','sync-own','primary'):'<p>Publish your profile with project sharing enabled.</p>'}</article>
 ${mode==='JSON Import'?'<article><h3>Import my JSON profile</h3><p>Drop a JSON file or paste a single profile object with your own Slack ID. Only name, handle, bio and links are accepted. Review before publishing.</p><label class="dropzone" id="jsondrop">Choose or drop a JSON file<input id="jsonfile" type="file" accept=".json,application/json"></label><label>Profile JSON<textarea id="jsonraw" rows="5" maxlength="20000" placeholder="'+esc(JSON.stringify({id:d.id,name:'Display name',handle:'username',bio:'About me',links:[]},null,2))+'"></textarea></label><button id="jsonpreview" type="button">Preview JSON</button><p id="jsonresult" role="status"></p></article>':''}
 ${mode==='SlackScan Import'?`<article><h3>Import my SlackScan reply</h3>
 <p>Paste one reply and its link. The text and link stay in this browser. Review the display name and optional self-reported trust before publishing.</p>
 <div class="row"><label class="grow">From (DD/MM/YY)<input id="fromday" placeholder="01/12/26" maxlength="8"></label>
 <label class="grow">To (DD/MM/YY)<input id="todayend" placeholder="26/12/26" maxlength="8"></label></div>
 <small>Both days included · India Standard Time · years 2000–2099</small>
 <label>Reply link<input id="replylink" autocomplete="off"></label>
 <textarea id="reply" aria-label="SlackScan reply" spellcheck="false" autocomplete="off" rows="4" maxlength="30000" placeholder="Paste your reply here"></textarea>
 <label><input type="checkbox" id="withtrust"> Replace my trust label too</label>
 <button type="button" id="preview">Preview in form</button>
 <p id="result" role="status"></p></article>`:''}
 <form id="profileform"><label>Display name<input required id="name" maxlength="60" value="${esc(m?.name)}"></label>
 <label>Username<input required id="handle" maxlength="40" value="${esc(m?.handle)}"></label>
 <label>About me · visible in the directory<textarea maxlength="280" rows="3" id="bio">${esc(m?.bio)}</textarea></label>
 <label>Hackatime trust · optional, self-reported<input id="trust" maxlength="50" value="${esc(m?.trust==='Not shared'?'':m?.trust)}"></label>
 <label>Links · one per line, up to 10</label><textarea id="links" rows="4" placeholder="Scrapbook | https://example.org">${esc(m?.links.map(l=>l.title+' | '+l.url).join('\n'))}</textarea>
 ${m?.extra&&Object.keys(m.extra).length?'<label><input type="checkbox" id="retain" checked> Keep imported private fields visible to me and the owner</label>':''}
 <label><input type="checkbox" id="status"  ${m&&m.hca!=='Not shared'?'checked':''}> Include HCA status from this login (${esc(d.hca)})</label>
 <label><input type="checkbox" id="share" ${m?.share?'checked':''}> Share all my Ships projects and refresh hourly</label>
 <p>${d.connected?'Ships v2 uses your Slack ID.':'Ships unavailable.'} Project details include descriptions, hours, dates, links, screenshots and GitHub handles.</p>
 <label><input type="checkbox" required id="agree"> I agree to share these fields with current and future approved viewers until I remove my profile.</label>
 <div class="row"><button class="primary">Publish profile</button>${m?btn('Delete profile & projects','remove','danger'):''}</div></form></section>`
 let source=null,stale=false
 if(mode==='JSON Import'){
 const preview=()=>{try{const p=parseOwnJson($('#jsonraw').value,d.id);for(const k of ['name','handle','bio'])if(Object.hasOwn(p,k))$('#'+k).value=p[k];if(p.links)$('#links').value=p.links.map(l=>l.title+' | '+l.url).join('\n');$('#agree').checked=false;$('#jsonresult').textContent='Preview ready. Review fields and publish below.'}catch(e){$('#jsonresult').textContent=e.message}}
 const read=async file=>{if(!file)return;if(file.size>20000){$('#jsonresult').textContent='File exceeds 20 KB.';return}try{$('#jsonraw').value=await file.text();preview()}catch{$('#jsonresult').textContent='Could not read file.'}}
 $('#jsonfile').onchange=e=>read(e.target.files[0]);$('#jsondrop').ondragover=e=>e.preventDefault();$('#jsondrop').ondrop=e=>{e.preventDefault();read(e.dataTransfer.files[0])};$('#jsonpreview').onclick=preview
 }
 if(mode==='SlackScan Import'){
 for(const id of ['#fromday','#todayend','#replylink','#reply','#withtrust'])$(id).oninput=()=>{
 if(source){stale=true;$('#result').textContent='Preview again after changing your import, or reopen My profile to cancel.'}
 }
 $('#preview').onclick=()=>{
 try{
 const next=ownReply($('#reply').value,$('#replylink').value,d.id)
 const when=checkRange($('#fromday').value,$('#todayend').value,next.ts)
 if(next.ts<=(m?.replyTs||''))throw Error('This reply is already saved or older than your latest import.')
 if($('#withtrust').checked&&!next.trust)throw Error('No trust label found. Clear the trust checkbox to keep your current value.')
 stale=false
 source={id:d.id,ts:next.ts}
 $('#name').value=next.name
 if(!$('#handle').value)$('#handle').value=next.name.slice(0,40)
 if($('#withtrust').checked)$('#trust').value=next.trust
 $('#agree').checked=false
 $('#reply').value=$('#replylink').value=''
 $('#result').textContent='Preview from '+when+'. Check the form below and publish to save.'
 }catch(e){$('#result').textContent=e.message}
 }
 }
 $('#profileform').onsubmit=e=>{e.preventDefault();if(stale)return note('Preview again or reopen My profile.');post('publish',{source,retain:!!$('#retain')?.checked,bio:$('#bio').value,name:$('#name').value,handle:$('#handle').value,trust:$('#trust').value,links:$('#links').value.split('\n').filter(x=>x.trim()).map(x=>{const [title,url]=x.split('|');return {title,url:url?.trim()}}),agree:$('#agree').checked,share:$('#share').checked,status:$('#status').checked})}
}
function admin(){
 if(page==='Access Control'){
 const options={directory:'Directory and links',projects:'Ships projects',status:'Shared statuses',sync:'Run sync',categories:'Edit categories'}
 const choices=flags=>Object.entries(options).map(([f,t])=>`<label><input type="checkbox" name="flags" value="${f}" ${flags.includes(f)?'checked':''}> ${t}</label>`).join('')
 const editor=k=>`<form class="grant"><input name="key" aria-label="Slack ID or verified email" placeholder="Slack ID or verified email" required value="${esc(k)}" ${k?'readonly':''}>
 ${k&&!Object.hasOwn(d.grants,k)?'<p>Suspended until saved</p>':''}
 <div class="row">${choices(d.grants[k]||[])}</div><div class="row"><button class="primary">${k?'Save permissions':'Invite'}</button>${k?btn('Revoke','revoke '+k,'danger'):''}</div></form>`
 main.innerHTML=`<section class="box narrow"><h1>Access control</h1><p>Only the owner can invite people. Leave all boxes clear for access to their own profile only. Slack ID permissions take priority over email. Remove both invitations to fully revoke access.</p>
 ${editor('')}<h2>Invitations</h2>${d.keys.map(k=>'<article>'+editor(k)+'</article>').join('')||'<p>Only the owner has access.</p>'}
 <article><h2>Browser sessions</h2><p>Sessions expire after the configured maximum, or when the server restarts. Ending sessions keeps existing invitations.</p>${btn('End other sessions','lock','danger')}</article><h2>Recent activity</h2>${d.audit.map(x=>'<article>'+esc(x.action)+'<small>'+date(x.at)+' · '+esc(x.actor)+'</small></article>').join('')}</section>`
 document.querySelectorAll('.grant').forEach(form=>form.onsubmit=e=>{
 e.preventDefault()
 const values=new FormData(form)
 post('access',{key:values.get('key'),flags:values.getAll('flags')})
 })
 }else{
 main.innerHTML='<section class="box narrow"><h1>Categories</h1><p>Give several values the same label to group them. Clear a label to restore its default. The original value stays visible.</p>'+['hca','trust'].map(f=>'<h3>'+title(f)+'</h3>'+unique(d.people.map(m=>m[f])).filter(x=>x!=='Not shared').map(v=>'<article class="row"><b class="grow">'+esc(v)+'</b><input maxlength="40" placeholder="'+esc(known[f].includes(v)?v:'Uncategorised')+'" value="'+esc(d.labels[f+':'+v])+'">'+btn('Save','label '+f+':'+v)+'</article>').join('')).join('')+'</section>'
 }
}
document.onclick=async e=>{
 document.querySelectorAll('details').forEach(x=>{if(!x.contains(e.target))x.open=false})
 const el=e.target.closest('[data-do]');if(!el)return
 const [cmd,...args]=el.dataset.do.split(' '),arg=args.join(' ')
 if(cmd==='page'){if(arg==='Sign out')return post('logout');page=arg;render()}
 if(cmd==='request-consent'){const q=$('#lookup').value;page='Consent requests';render();$('#targetinvite').value=q}
 if(cmd==='reset'){search='';filters={hca:[],trust:[]};render()}
 if(cmd==='reask'){
 const fields=Array.from(modal.querySelectorAll('input[name=askField]:checked'),i=>i.value)
 if(!fields.length){$('#askResult').textContent='Select at least one permission.';return}
 if(!confirm('Send a Slack DM to '+arg+' asking for '+fields.join(', ')+'?'))return
 el.disabled=true;modal.close();return post('request-again',{id:arg,fields})
 }
 if(cmd==='view'){const m=d.people.find(m=>m.id===arg);if(m)view(m)}
 if(cmd==='close')modal.close()
 if(cmd==='label')post('label',{key:arg,label:el.previousElementSibling.value})
 if(cmd==='lock'&&confirm('Sign out all other browser sessions?'))post('lock')
 if(cmd==='revoke'&&confirm('Revoke '+arg+' and remove any linked profile and shared projects?'))post('access',{key:arg,remove:true})
 if(cmd==='remove'&&confirm('Delete your shared profile and synced projects?'))post('remove')
 if(cmd==='delivery-refresh')return refreshDelivery()
 if(cmd==='refresh')return load()
 if(['sync','sync-all','sync-own'].includes(cmd)){el.disabled=true;el.textContent='Queuing…';await post(cmd)}
}
async function checkSession(){
 if(!d||d.demo)return
 if(d.expiresAt&&Date.now()>=d.expiresAt)return lockScreen()
 try{
 const r=await fetch('/session')
 if(r.status===401||r.status===403)return lockScreen()
 if(!r.ok)throw Error()
 const state=await r.json()
 if(state.id!==d.id||String(state.flags)!==String(d.flags))return location.reload()
 }catch{if(d&&d.expiresAt&&Date.now()>=d.expiresAt)return lockScreen()}
}
function lockScreen(){
 d=null
 document.body?.classList.add('locked')
 modal.close()
 modal.innerHTML=''
 main.innerHTML='<section class="box narrow gate"><h1>Session locked</h1><a class="btn" href="/">Return to Vault</a></section>'
 $('nav').innerHTML=''
 $('#mode').textContent=''
 $('aside').hidden=true
}
if(typeof window!=='undefined'){
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkSession()})
 setInterval(checkSession,30000)
 setInterval(refreshDelivery,5000)
 window.addEventListener('keydown',e=>{
 if(!d||modal.open||e.ctrlKey||e.metaKey||e.altKey||/input|textarea|select/i.test(e.target.tagName))return
 if(e.key==='/'){e.preventDefault();($('#q')||$('#lookup')||$('#findproject'))?.focus()}
 })
}
load()
