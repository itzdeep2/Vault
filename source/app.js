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
 if(!r.ok){if(path.startsWith('sync'))render();note(data.error||'Please sign in again');return false}
 if(path==='logout'){location.reload();return true}
 note(data.message||'Changes saved');await load();return true
 }catch{if(path.startsWith('sync')&&d)render();note('Connection failed. Retry when the service is available.');return false}
}
function pages(){
 return [...d.flags.includes('directory')?['Directory','Individual Lookup']:[],...d.flags.includes('projects')?['Projects']:[],'My profile','JSON Import','SlackScan Import','Ships Sync',...d.admin?['Auto Import','Activity History','Access Control']:[],...d.flags.includes('categories')?['Categories']:[],'Settings',...d.demo?[]:['Sign out']]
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
 else if(page==='Auto Import')invitationPage()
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
 if(d.admin){$('#lookupresults').insertAdjacentHTML('beforeend',btn('Auto import','request-consent'))}
 }
}
const MAX_CONTACTS_BYTES=20*1024*1024
function contactsFromJSON(text){
 if(typeof text!=='string'||text.length>MAX_CONTACTS_BYTES)throw Error('Choose a file under 20 MB.')
 const arr=JSON.parse(text),rows=Array.isArray(arr)?arr:[arr],ids=new Set()
 if(!rows.length||rows.length>500000)throw Error('Use 1 to 500,000 contacts.')
 return rows.map((v,i)=>{
 const name=String(v?.username||'').trim().replace(/^@/,'')
 const id=String(v?.slack_id||'').trim().toUpperCase()
 if(typeof v?.username!=='string'||!name||name.length>80||/[\x00-\x1f]/.test(name)||!/^U[A-Z0-9]{6,}$/.test(id)||ids.has(id))throw Error('Invalid contact or repeated Slack ID at row '+(i+1))
 ids.add(id);return {name,id}
 })
}
function fmtEta(sec){
 const s=Math.max(0,Math.round(Number(sec)||0))
 if(!s)return '0s'
 const days=Math.floor(s/86400),hrs=Math.floor((s%86400)/3600),mins=Math.floor((s%3600)/60)
 if(days>0)return days+'d '+hrs+'h'
 if(hrs>0)return hrs+'h '+mins+'m'
 return mins>0?mins+'m':s+'s'
}
function paintBulk(){
 const box=$('#bulkstatus')
 if(!box)return
 const b=d?.bulk||{}
 const stateLabel=!b.total?'Idle':b.paused?'Paused':!b.ready?'Missing Slack credentials':b.pending||b.processing?'Running in background':'Complete'
 const errHtml=b.lastError?'<p class="danger">'+esc(b.lastError)+'</p>':''
 box.innerHTML='<h3>Bulk queue · '+esc(stateLabel)+'</h3><p>'+Number(b.pending||0).toLocaleString()+' pending · '+Number(b.processing||0)+' processing · '+Number(b.done||0).toLocaleString()+' done · '+Number(b.skipped||0).toLocaleString()+' skipped · '+Number(b.failed||0).toLocaleString()+' failed</p><p class="muted">Estimated remaining: '+esc(fmtEta(b.etaSeconds))+' (~'+esc(b.secPerUser||0)+'s/user · options: '+esc((b.options||[]).join(', '))+')</p>'+errHtml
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
 if(checking||page!=='Auto Import'||!d?.admin||document.hidden)return
 checking=true
 const previous=d
 try{
 const r=await fetch('/api',{cache:'no-store'})
 if(r.status===401)return lockScreen()
 if(!r.ok)throw Error()
 const current=await r.json()
 if(previous!==d||page!=='Auto Import')return
 if(!current.admin||current.id!==previous.id)return lockScreen()
 d=current;paintDelivery();paintBulk()
 }catch{if(page==='Auto Import'&&$('#delivery'))$('#delivery').textContent='Status unavailable. Retrying…'}finally{checking=false}
}
function invitationPage(){
 main.innerHTML=`<div class="eye">Owner / Slack</div><h1>Auto Import</h1><section class="box"><p>Preview up to 50 recent thread authors per batch from #what-is-my-slack-id. Zero Slack messages or DMs are sent during preview or import.</p><form><div class="row"><label>From · IST<input id="startinvite" placeholder="DD/MM/YY"></label><label>Through · IST<input id="endinvite" placeholder="DD/MM/YY"></label></div><label>Or send one direct request instead<input id="targetinvite" placeholder="Slack ID, shared name or @handle"></label><label>Optional local contacts JSON<input id="contacts" type="file" accept=".json,application/json"></label><small>Username and Slack ID pairs stay in this tab. Choose one recipient and verify the ID before sending.</small><label>Choose recipient<select id="contactpick"><option value="">Select a contact</option></select></label><button class="primary">Preview recipients</button></form><article id="sendpanel" role="status"></article><div id="delivery" aria-live="polite"></div>${btn('Refresh progress','delivery-refresh')}</section>
<section class="box kv-box"><h3>Bulk JSON Background Queue (up to 20 MB)</h3>
<p class="muted">Upload a large Slack members JSON file (for example 124k entries). Processing runs slowly in the background using read-only Slack GET calls and Ships v2 rate limits (50 req / 2 min). Restarts resume automatically.</p>
<p class="row"><label><input type="checkbox" name="bulkOpt" value="details" checked> Slack details &amp; custom fields</label><label><input type="checkbox" name="bulkOpt" value="ships" checked> Ships v2 projects</label><label><input type="checkbox" name="bulkOpt" value="scan"> SlackScan thread (latest 500 posts)</label></p>
<label class="dropzone" id="bulkdrop">Choose or drop JSON file (max 20 MB)<input id="bulkfile" type="file" accept=".json,application/json"></label>
<p id="bulkpreview" role="status" class="muted"></p>
<div class="row"><button type="button" class="primary" id="bulkstart" disabled>Queue for background import</button>${btn('Pause','bulk-pause')}${btn('Resume','bulk-resume')}${btn('Retry failed','bulk-retry')}${btn('Clear done','bulk-clear-done')}${btn('Clear all','bulk-clear-all','danger')}</div>
<div id="bulkstatus" aria-live="polite"></div></section>`
 const form=$('form'),panel=$('#sendpanel')
 paintDelivery()
 let contacts=[]
 const pick=$('#contactpick'),target=$('#targetinvite')
 paintBulk()
 const opts=d?.bulk?.options||['details','ships']
 main.querySelectorAll('input[name=bulkOpt]').forEach(cb=>{cb.checked=opts.includes(cb.value)})
 let bulkRaw='',bulkCount=0
 const handleBulkFile=async file=>{
 bulkRaw='';bulkCount=0;$('#bulkstart').disabled=true;$('#bulkpreview').textContent=''
 if(!file)return
 if(file.size>MAX_CONTACTS_BYTES){$('#bulkpreview').textContent='File exceeds 20 MB limit.';return}
 try{
 const text=await file.text()
 const parsed=JSON.parse(text)
 const list=Array.isArray(parsed)?parsed:null
 if(!list||!list.length){$('#bulkpreview').textContent='JSON must be a non-empty array of { username, slack_id } objects.';return}
 let valid=0,invalid=0
 const seen=new Set()
 for(const v of list){
 const sid=String(v?.slack_id||'').trim().toUpperCase()
 if(!/^U[A-Z0-9]{6,}$/.test(sid)){invalid++;continue}
 if(!seen.has(sid)){seen.add(sid);valid++}
 }
 bulkRaw=text;bulkCount=valid
 const chosenOpts=Array.from(main.querySelectorAll('input[name=bulkOpt]:checked'),x=>x.value)
 const secPer=(chosenOpts.includes('scan')?9.1:2.6)+(chosenOpts.includes('ships')?2.4:0)
 $('#bulkpreview').textContent=file.name+' ('+(file.size/1024/1024).toFixed(2)+' MB) · '+valid.toLocaleString()+' unique valid IDs · '+invalid+' skipped · Est. '+fmtEta(valid*secPer)
 $('#bulkstart').disabled=valid===0
 }catch{$('#bulkpreview').textContent='Invalid JSON file.'}
 }
 $('#bulkfile').onchange=e=>handleBulkFile(e.target.files[0])
 $('#bulkdrop').ondragover=e=>e.preventDefault()
 $('#bulkdrop').ondrop=e=>{e.preventDefault();handleBulkFile(e.dataTransfer.files[0])}
 $('#bulkstart').onclick=async()=>{
 if(!bulkRaw||!bulkCount)return
 const chosenOpts=Array.from(main.querySelectorAll('input[name=bulkOpt]:checked'),x=>x.value)
 if(!chosenOpts.length){note('Select at least one import field.');return}
 if(!confirm('Queue '+bulkCount.toLocaleString()+' members for background import?'))return
 const btnEl=$('#bulkstart');btnEl.disabled=true;btnEl.textContent='Uploading…'
 try{
 const r=await fetch('/bulk-import-json?options='+encodeURIComponent(chosenOpts.join(',')),{method:'POST',headers:{'Content-Type':'application/json'},body:bulkRaw})
 const res=await r.json()
 if(!r.ok){note(res.error||'Upload failed');btnEl.disabled=false;btnEl.textContent='Queue for background import';return}
 note(res.message||'Queued')
 bulkRaw='';btnEl.textContent='Queue for background import'
 $('#bulkpreview').textContent=res.message||'Queued.'
 await load()
 }catch{note('Upload failed. Check connection.');btnEl.disabled=false;btnEl.textContent='Queue for background import'}
 }
 $('#contacts').onchange=async e=>{
 const file=e.target.files[0]
 contacts=[];pick.length=1;target.value='';revision++;panel.textContent=''
 if(!file)return
 try{
 if(file.size>MAX_CONTACTS_BYTES)throw Error('Choose a file under 20 MB.')
 contacts=contactsFromJSON(await file.text())
 for(const c of contacts.slice(0,200))pick.add(new Option('@'+c.name+' · '+c.id,c.id))
 panel.textContent=contacts.length>200?contacts.length.toLocaleString()+' contacts loaded (showing first 200 in dropdown; use Bulk JSON Queue below for all).':'Choose a contact or type a username.'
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
 panel.textContent=r.ok?(result.count?(result.target?'Confirm Slack ID '+result.target+' ':result.count+' eligible recipients. '):'No matching thread authors found for those dates.'):result.error||'Sign in again.'
 if(result.count){
 const b=document.createElement('button');b.textContent='Import '+result.count+' profiles';panel.append(b)
 b.onclick=()=>{if(confirm('Import these profiles now? No Slack messages or DMs will be sent.')){b.disabled=true;post('invite-send',{key:result.key})}}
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
 return '<section class="sync-panel"><div><h3>Ships synchronisation</h3><p>'+Number(q.connected||0)+' connected · '+Number(q.queued||0)+' queued · '+Number(q.shipsWindowUsed||0)+'/'+Number(q.shipsWindowLimit||50)+' req (2 min window)'+(q.active?' · Running':'')+(q.next>Date.now()?' · Next request after '+esc(date(q.next)):'')+'</p></div><div class="row">'+btn('Refresh status','refresh')+btn('Queue all shared projects','sync-all','primary')+'</div></section>'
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
 $('tbody').innerHTML=matches.map(m=>'<tr data-do="view '+m.id+'"><td><button class="person"><span class="avatar">'+esc(m.name.split(/\s+/).map(s=>s[0]).join('').slice(0,2))+'</span><span>'+esc(m.name)+'<small>@'+esc(m.handle)+(m.githubUsername?' · gh/'+esc(m.githubUsername):'')+'</small></span></button></td><td>'+tag(m,'hca')+'</td><td>'+tag(m,'trust')+'</td><td>'+m.projects.length+'</td><td class="muted">'+(m.error?'Retry pending':m.share?date(m.updated):'Off')+'</td><td class="row-actions">'+(d.admin?'<button type="button" class="icon-btn" title="Edit profile" aria-label="Edit '+esc(m.name)+'" data-do="edit '+m.id+'">✎</button>':'')+'<span>›</span></td></tr>').join('')
 $('#count').textContent=matches.length+' of '+d.people.length+' members'+(matches.length?'':' · No matches')+'   ·   '+Object.values(filters).flat().length+' filters selected'
}
function repos(projects,manualRepos=[]){
 const found=new Map()
 const add=raw=>{
 if(!raw)return
 let u;try{u=new URL(raw)}catch{return}
 if(u.protocol!=='https:'||!['github.com','www.github.com'].includes(u.hostname.toLowerCase()))return
 const [owner,repo]=u.pathname.split('/').slice(1,3)
 if(!owner||!repo)return
 const cleanRepo=repo.replace(/\.git$/i,'')
 const name=owner+'/'+cleanRepo
 found.set(name.toLowerCase(),{name,url:'https://github.com/'+name})
 }
 for(const r of manualRepos||[])add(r)
 for(const p of projects||[])add(p.code_url)
 return found.size?'<h3>GitHub repositories</h3><div class="repos">'+[...found.values()].map(({name,url})=>link(name,url)).join('')+'</div>':''
}
function otterProjectLink(id){
 return /^rec[A-Za-z0-9]+$/i.test(id||'')?link('Otter','https://search.shymike.dev/project/'+encodeURIComponent(id)):''
}
function otterSearchQuery(m){
 if(m.githubRepos?.length){
 try{const parts=new URL(m.githubRepos[0]).pathname.split('/').filter(Boolean);if(parts.length>=2)return parts[1].replace(/\.git$/i,'')}catch{}
 }
 if(m.githubUsername)return m.githubUsername
 return String(m.handle||m.name||'').replace(/^@/,'')
}
function channelLinkHtml(ch){
 const ws=/^https:\/\//i.test(d?.workspaceUrl||'')?d.workspaceUrl.replace(/\/+$/,''):'https://hackclub.enterprise.slack.com'
 const id=String(ch?.id||'').trim()
 const name=String(ch?.name||'').replace(/^#/,'').trim()
 const label='#'+(name||id)
 if(id&&/^[CGD][A-Z0-9]{6,}$/.test(id)){
 return '<a class="ch-pill" rel="noopener noreferrer" target="_blank" href="'+esc(ws+'/archives/'+id)+'">'+esc(label)+'</a>'
 }
 return name?'<span class="ch-pill">'+esc(label)+'</span>':''
}
function renderChannels(m){
 const refs=Array.isArray(m.channelRefs)&&m.channelRefs.length?m.channelRefs:String(m.extra?.['Seen in']||'').split(/,\s*/).filter(Boolean).map(tok=>{
 const clean=tok.replace(/^#/,'').trim()
 return /^[CG][A-Z0-9]{7,}$/.test(clean)?{id:clean,name:''}:{id:'',name:clean}
 })
 if(!refs.length)return ''
 const unresolved=refs.filter(c=>c.id&&!c.name).length
 const header='<div class="row spread"><b>Seen in ('+refs.length+(m.extra?.['Reported channel count']?' / reported '+esc(m.extra['Reported channel count']):'')+')</b>'+(d.admin&&!d.demo&&unresolved?'<button type="button" class="mini-btn" data-do="resolve-ch '+m.id+'">Resolve '+unresolved+' IDs</button>':'')+'</div>'
 return '<article>'+header+'<div class="ch-list">'+refs.map(channelLinkHtml).join(' ')+'</div></article>'
}
function renderProfileFields(m){
 const fields=Array.isArray(m.profileFields)?m.profileFields:[]
 if(!fields.length&&!d.admin)return ''
 const head='<div class="row spread"><h3>About me / Custom fields ('+fields.length+')</h3>'+(d.admin?'<button type="button" class="icon-btn" title="Edit custom fields" aria-label="Edit custom fields" data-do="edit '+m.id+'">✎ Edit</button>':'')+'</div>'
 const body=fields.length?fields.map(f=>'<div class="kv-row"><span class="kv-label">'+esc(f.label)+(f.manual?' <em class="tag mini">edited</em>':'')+'</span><span class="kv-val">'+(f.url?link(f.value||f.alt||f.url,f.url)+(f.value&&f.alt&&f.value!==f.alt?' <small>'+esc(f.alt)+'</small>':''):esc(f.value||f.alt))+'</span></div>').join(''):'<p class="muted">No custom Slack fields saved yet. Refresh member data (with users.profile:read) or click ✎ Edit.</p>'
 return '<section class="box kv-box">'+head+body+'</section>'
}
function view(m){
 const editBtn=d.admin?'<button type="button" class="icon-btn" title="Edit profile" aria-label="Edit profile" data-do="edit '+m.id+'">✎</button>':''
 const metaParts=[m.pronouns,m.tz,m.startDate?'Started '+m.startDate:''].filter(Boolean)
 const ghBadge=m.githubUsername&&/^[a-z0-9-]+$/i.test(m.githubUsername)?link('github.com/'+m.githubUsername,'https://github.com/'+m.githubUsername):''
 const shipsNote=m.shipsMatch?.source&&m.shipsMatch.source!=='none'?'<small class="muted">Ships match: '+esc(m.shipsMatch.source)+(m.shipsMatch.confidence<1?' ('+Math.round(m.shipsMatch.confidence*100)+'%)':'')+'</small>':''
 const sugHtml=d.admin&&!m.projects.length&&m.shipsMatch?.suggestions?.length?'<div class="sug-box"><small>Similar GitHub usernames on Ships:</small><div class="row">'+m.shipsMatch.suggestions.slice(0,5).map(s=>'<button type="button" class="mini-btn" data-do="set-gh '+m.id+' '+esc(s.githubUsername)+'">@'+esc(s.githubUsername)+' ('+s.ships+' ships · '+Math.round(s.confidence*100)+'%)</button>').join('')+'</div></div>':''
 const otterQ=otterSearchQuery(m)
 const manualPrefill=m.githubRepos?.[0]||(m.githubUsername?'https://github.com/'+m.githubUsername:(m.extra?.Email||''))
 const memberEmail=String(m.extra?.Email||'').trim()
 const otterUrl='https://search.shymike.dev/?q='+encodeURIComponent(otterQ)
 const otterEmailBtn=memberEmail?'<button type="button" class="mini-btn" data-do="email-lookup '+m.id+'">Search by Email</button><a class="btn-link mini-btn" rel="noopener noreferrer" target="_blank" href="https://search.shymike.dev/?q='+encodeURIComponent(memberEmail)+'">Otter (Email) ↗</a>':''
 const manualRepoHtml=d.admin?'<section class="box kv-box"><div class="row spread"><h3>Manual GitHub &amp; Email Lookup (Ships &amp; Otter)</h3><span class="muted"><= 50 req / 2 min</span></div><p class="muted">Paste an email, GitHub profile URL, repo URL, <code>owner/repo</code>, or username (even <code>user:name</code>).</p><div class="row"><input class="grow" id="manual-repo" maxlength="200" placeholder="email@example.com, https://github.com/user, or owner/repo" value="'+esc(manualPrefill)+'"><button type="button" class="primary mini-btn" data-do="repo-lookup '+m.id+'">Save &amp; search Ships</button>'+otterEmailBtn+'<button type="button" class="mini-btn" data-do="copy-otter '+esc(otterQ)+'">Copy Otter query</button><a class="btn-link mini-btn" rel="noopener noreferrer" target="_blank" href="'+esc(otterUrl)+'">Open Otter ↗</a></div></section>':''
 modal.innerHTML='<div class="eye">Restricted / Member file</div><div class="row spread"><div class="row"><h2>'+esc(m.name)+'</h2>'+editBtn+'</div>'+btn('Close','close')+'</div><p>@'+esc(m.handle)+' · '+m.id+(ghBadge?' · '+ghBadge:'')+'</p>'+(metaParts.length?'<p class="muted">'+esc(metaParts.join(' · '))+'</p>':'')+(m.statusText?'<p class="status-line">'+esc((m.statusEmoji?m.statusEmoji+' ':'')+m.statusText)+'</p>':'')+(m.bio?'<p>'+esc(m.bio)+'</p>':'')+'<div class="row">HCA '+tag(m,'hca')+' Shared trust '+tag(m,'trust')+'</div><br><div class="row">'+(m.links||[]).map(l=>link(l.title,l.url)).join(' ')+'</div><br>'+renderProfileFields(m)+repos(m.projects,m.githubRepos)+'<h3>Ships history ('+m.projects.length+')</h3>'+shipsNote+sugHtml+manualRepoHtml+m.projects.map(p=>'<article><b>'+esc(p.ysws)+'</b> · '+Number(p.stars||0)+' GitHub stars · '+p.hours+' h '+(p.approved_at?' · '+date(p.approved_at*1000):'')+'<p>'+esc(p.description)+'</p><div class="row">'+[link('Code',p.code_url),link('Demo',p.demo_url),link('Screenshot',p.screenshot_url),otterProjectLink(p.id),/^[a-z0-9-]+$/i.test(p.github_username)?link('@'+p.github_username,'https://github.com/'+p.github_username):''].join(' ')+'</div></article>').join('')
 if(m.extra){
 const otherExtra=Object.entries(m.extra).filter(([k,v])=>v&&k!=='Seen in'&&k!=='Reported channel count')
 if(otherExtra.length)modal.insertAdjacentHTML('beforeend',otherExtra.map(([k,v])=>'<article><b>'+esc(k)+'</b><p>'+esc(v)+'</p></article>').join(''))
 const chHtml=renderChannels(m)
 if(chHtml)modal.insertAdjacentHTML('beforeend',chHtml)
 }else{
 const chHtml=renderChannels(m)
 if(chHtml)modal.insertAdjacentHTML('beforeend',chHtml)
 }
 if(d.admin&&!d.demo)modal.insertAdjacentHTML('beforeend','<section class="box"><h3>Refresh member data</h3><p>Automatically re-import selected fields without sending a Slack DM.</p>'+[['details','Slack details including custom About me fields, email and bio'],['scan','Latest SlackScan reply (HCA, trust, NDA, Seen in channels)'],['ships','Ships projects and repository refresh']].map(([key,label])=>'<p><label><input type="checkbox" name="askField" value="'+key+'" checked> '+label+'</label></p>').join('')+'<div class="row">'+btn('Refresh now','reask '+m.id)+btn('Find similar GitHub on Ships','ships-suggest '+m.id)+'</div><p id="askResult" role="status"></p></section>')
 modal.showModal()
}
function editFieldRowHtml(f={}){
 return '<div class="field-edit-row"><input type="hidden" name="fId" value="'+esc(f.id||'')+'"><input name="fLabel" maxlength="120" placeholder="Field name (e.g. gitty gitty)" value="'+esc(f.label||'')+'"><input name="fValue" maxlength="500" placeholder="Text value" value="'+esc(f.value||'')+'"><input name="fUrl" maxlength="400" placeholder="https://link (optional)" value="'+esc(f.url||'')+'"><button type="button" class="danger mini-btn" data-do="rm-field">×</button></div>'
}
function editMember(m){
 if(!d.admin)return
 const ex=m.extra||{}
 const fields=Array.isArray(m.profileFields)?m.profileFields:[]
 modal.innerHTML='<div class="eye">Owner / Edit member file</div><div class="row spread"><h2>Edit '+esc(m.name)+'</h2>'+btn('Cancel','view '+m.id)+'</div><p class="muted">'+esc(m.id)+' · Custom field names are stored verbatim (e.g. "gitty gitty").</p><form id="editform"><div class="row"><label class="grow">Display name<input name="name" required maxlength="60" value="'+esc(m.name)+'"></label><label class="grow">Username<input name="handle" required maxlength="40" value="'+esc(m.handle)+'"></label></div><div class="row"><label class="grow">Pronouns<input name="pronouns" maxlength="60" value="'+esc(m.pronouns)+'"></label><label class="grow">GitHub username (Ships fallback)<input name="githubUsername" maxlength="40" placeholder="himakshibg2011-sketch" value="'+esc(m.githubUsername)+'"></label></div><label>Bio<textarea name="bio" rows="2" maxlength="280">'+esc(m.bio)+'</textarea></label><div class="row"><label class="grow">HCA status<input name="hca" maxlength="60" value="'+esc(m.hca)+'"></label><label class="grow">Shared trust<input name="trust" maxlength="60" value="'+esc(m.trust)+'"></label></div><div class="row"><label class="grow">Real name<input name="realName" maxlength="100" value="'+esc(ex['Real name']||'')+'"></label><label class="grow">Email (owner-only)<input name="email" maxlength="254" value="'+esc(ex.Email||'')+'"></label></div><div class="row"><label class="grow">Joined<input name="joined" maxlength="80" value="'+esc(ex.Joined||'')+'"></label><label class="grow">NDA<input name="nda" maxlength="60" value="'+esc(ex.NDA||'')+'"></label></div><label>GitHub repositories (https://github.com/owner/repo or owner/repo, one per line)<textarea name="githubRepos" rows="2" placeholder="owner/repo">'+esc((m.githubRepos||[]).join('\n'))+'</textarea></label><label>Links (Title | https://url, one per line)<textarea name="links" rows="3">'+esc((m.links||[]).map(l=>l.title+' | '+l.url).join('\n'))+'</textarea></label><h3>Custom Profile Fields</h3><div id="editfields">'+fields.map(editFieldRowHtml).join('')+'</div><p><button type="button" class="mini-btn" data-do="add-field">+ Add custom field</button></p><div class="row"><button class="primary">Save changes</button>'+btn('Cancel','view '+m.id)+'</div></form>'
 $('#editform').onsubmit=async e=>{
 e.preventDefault()
 const fd=new FormData(e.target)
 const ids=e.target.querySelectorAll('input[name=fId]')
 const labels=e.target.querySelectorAll('input[name=fLabel]')
 const vals=e.target.querySelectorAll('input[name=fValue]')
 const urls=e.target.querySelectorAll('input[name=fUrl]')
 const profileFields=[]
 for(let i=0;i<labels.length;i++){
 const idVal=ids[i]?.value.trim()||''
 const label=labels[i].value.trim(),value=vals[i].value.trim(),url=urls[i].value.trim()
 if(label&&(value||url))profileFields.push({...(idVal?{id:idVal}:{}),label,value,url})
 }
 const links=String(fd.get('links')||'').split('\n').filter(x=>x.trim()).map(line=>{
 const idx=line.indexOf('|')
 return idx>-1?{title:line.slice(0,idx).trim(),url:line.slice(idx+1).trim()}:{title:line.trim(),url:line.trim()}
 })
 const savedOk=await post('member-update',{
 id:m.id,
 name:fd.get('name'),
 handle:fd.get('handle'),
 pronouns:fd.get('pronouns'),
 bio:fd.get('bio'),
 githubUsername:fd.get('githubUsername'),
 hca:fd.get('hca'),
 trust:fd.get('trust'),
 githubRepos:String(fd.get('githubRepos')||'').split('\n').map(x=>x.trim()).filter(Boolean),
 links,
 profileFields,
 extra:{'Real name':fd.get('realName'),Email:fd.get('email'),Joined:fd.get('joined'),NDA:fd.get('nda')}
 })
 if(savedOk){const updated=d?.people?.find(x=>x.id===m.id);if(updated)view(updated)}
 }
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
 if(cmd==='request-consent'){const q=$('#lookup').value;page='Auto Import';render();$('#targetinvite').value=q}
 if(cmd==='reset'){search='';filters={hca:[],trust:[]};render()}
 if(cmd==='reask'){
 const fields=Array.from(modal.querySelectorAll('input[name=askField]:checked'),i=>i.value)
 if(!fields.length){$('#askResult').textContent='Select at least one field.';return}
 el.disabled=true;modal.close();return post('request-again',{id:arg,fields})
 }
 if(cmd==='view'){const m=d.people.find(m=>m.id===arg);if(m)view(m)}
 if(cmd==='edit'){const m=d.people.find(m=>m.id===arg);if(m)editMember(m)}
 if(cmd==='add-field'){const box=$('#editfields');if(box)box.insertAdjacentHTML('beforeend',editFieldRowHtml({}))}
 if(cmd==='rm-field'){el.closest('.field-edit-row')?.remove()}
 if(cmd==='resolve-ch'){el.disabled=true;el.textContent='Resolving…';const ok=await post('resolve-channels',{id:arg});if(!ok){el.disabled=false;el.textContent='Resolve IDs';return};const u=d?.people?.find(x=>x.id===arg);if(u)view(u)}
 if(cmd==='ships-suggest'){el.disabled=true;el.textContent='Searching…';try{const r=await fetch('/ships-suggest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:arg})});const j=await r.json();if(!r.ok)note(j.error||'Search failed');else{note((j.suggestions?.length||0)+' suggestions found'+(j.rateLimited?' (rate limit reached)':''))};await load();const u=d?.people?.find(x=>x.id===arg);if(u)view(u)}catch{note('Request failed')}}
 if(cmd==='set-gh'){const [mid,gh]=args;el.disabled=true;el.textContent='Searching…';const ok=await post('ships-lookup-gh',{id:mid,githubUsername:gh});if(!ok){el.disabled=false;el.textContent='@'+gh;return};const u=d?.people?.find(x=>x.id===mid);if(u)view(u)}
 if(cmd==='repo-lookup'){const repoUrl=($('#manual-repo')?.value||'').trim();if(!repoUrl){note('Enter an email, GitHub profile URL, repo URL, or username.');return};el.disabled=true;el.textContent='Searching…';const ok=await post('ships-lookup-repo',{id:arg,repoUrl});if(!ok){el.disabled=false;el.textContent='Save & search Ships';return};const u=d?.people?.find(x=>x.id===arg);if(u)view(u)}
 if(cmd==='email-lookup'){el.disabled=true;el.textContent='Searching…';const ok=await post('ships-lookup-email',{id:arg});if(!ok){el.disabled=false;el.textContent='Search by Email';return};const u=d?.people?.find(x=>x.id===arg);if(u)view(u)}
 if(cmd==='copy-otter'){try{await navigator.clipboard.writeText(arg);note('Copied for Otter: '+arg)}catch{note('Otter query: '+arg)}}
 if(cmd==='close')modal.close()
 if(cmd==='label')post('label',{key:arg,label:el.previousElementSibling.value})
 if(cmd==='lock'&&confirm('Sign out all other browser sessions?'))post('lock')
 if(cmd==='revoke'&&confirm('Revoke '+arg+' and remove any linked profile and shared projects?'))post('access',{key:arg,remove:true})
 if(cmd==='remove'&&confirm('Delete your shared profile and synced projects?'))post('remove')
 if(cmd==='delivery-refresh')return refreshDelivery()
 if(cmd==='bulk-pause')return post('bulk-control',{action:'pause'})
 if(cmd==='bulk-resume')return post('bulk-control',{action:'resume'})
 if(cmd==='bulk-retry')return post('bulk-control',{action:'retry-failed'})
 if(cmd==='bulk-clear-done')return post('bulk-control',{action:'clear-done'})
 if(cmd==='bulk-clear-all'&&confirm('Clear all queued, done, and failed bulk import items?'))return post('bulk-control',{action:'clear-all'})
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
