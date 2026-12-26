const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let d,page='Directory',search='',filters={hca:[],trust:[]},timer
const known={hca:['verified','verified_eligible','needs_submission'],trust:['Trusted','Banned']}
const group=(m,f)=>d.labels[f+':'+m[f]]||(known[f].includes(m[f])||m[f]==='Not shared'?m[f]:'Uncategorised')
const btn=(text,cmd,c='')=>'<button type="button" class="'+c+'" data-do="'+esc(cmd)+'">'+esc(text)+'</button>'
const link=(title,url)=>url?'<a rel="noopener noreferrer" target="_blank" href="'+esc(url)+'">'+esc(title)+' ↗</a>':''
const date=t=>t?new Date(t).toLocaleString():'Never'
function note(t){$('aside').textContent=t;$('aside').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('aside').hidden=true,4300)}
async function load(){
 const r=await fetch('/api')
 if(r.status===401){$('nav').innerHTML='';$('#mode').textContent='';modal.close();d=null;return main.innerHTML='<div class="box narrow"><h1>Access denied</h1><p>Sign in with an authorised account.</p><br><a class="btn" href="/login">Continue with Hack Club →</a></div>'}
 d=await r.json();if(!d.flags.includes('directory')&&page==='Directory'&&!d.flags.includes('sync'))page='My profile';render()
}
async function post(path,b={}){
 const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})
 const data=await r.json()
 if(r.status===401)return location.reload()
 if(!r.ok)return note(data.error||'Please sign in again')
 if(path==='logout')return location.reload()
 note(data.message||'Changes saved');await load()
}
function render(){
 $('nav').innerHTML=[...d.flags.some(f=>['directory','sync'].includes(f))?['Directory']:[],'My profile',...d.flags.includes('categories')?['Categories']:[],...d.admin?['Access']:[],...d.demo?[]:['Sign out']].map(x=>btn(x,'page '+x,page===x?'on':'')).join('')
 $('#mode').textContent=d.demo?'● DEMO / FICTIONAL DATA':d.admin?'● ADMIN':'● MEMBER'
 if(page==='Directory')directory()
 else if(page==='My profile')profile()
 else admin()
}
const title=f=>f==='hca'?'HCA status':'Trust · self-reported'
const unique=a=>[...new Set(a)].sort()
function directory(){
 const projects=d.people.flatMap(m=>m.projects)
 const menus=['hca','trust'].map(f=>{
 const opts=unique(d.people.map(m=>group(m,f)))
 filters[f]=filters[f].filter(x=>opts.includes(x))
 return '<details><summary>'+title(f)+'</summary><div class="box">'+opts.map(o=>'<label><input type="checkbox" data-filter="'+f+'" value="'+esc(o)+'" '+(filters[f].includes(o)?'checked':'')+'> '+esc(o)+'</label>').join('')+'</div></details>'
 }).join('')
 main.innerHTML='<div class="row spread"><div><div class="eye">Workspace / Overview</div><h1>Member directory</h1><p>Browse shared profiles and projects from Ships.</p></div>'+(d.flags.includes('sync')?btn('↻  Sync now','sync','primary'):'')+'</div><div class="stats">'+['Shared profiles','Projects shipped','Hours logged'].map((x,i)=>'<div><small>'+x+'</small><strong>'+[d.people.length,projects.length,+projects.reduce((a,p)=>a+p.hours,0).toFixed(1)][i]+'</strong></div>').join('')+'</div><section class="box table"><div class="row tools"><input aria-label="Search" id="q" placeholder="Search name, @handle, Slack ID or project…" value="'+esc(search)+'">'+menus+btn('Reset','reset')+'</div><div class="scroll"><table><thead><tr><th>Member</th><th>HCA status</th><th>Trust · self-reported</th><th>Ships</th><th>Last sync</th><th></th></tr></thead><tbody></tbody></table></div><div class="tools muted" id="count"></div></section>'
 $('#q').oninput=e=>{search=e.target.value;table()}
 main.onchange=e=>{if(e.target.dataset.filter){for(const f in filters)filters[f]=[...document.querySelectorAll('[data-filter='+f+']:checked')].map(x=>x.value);table()}}
 table()
}
function tag(m,f){
 const value=group(m,f),raw=m[f],tone=['Trusted','verified','verified_eligible'].includes(raw)?'good':raw==='Banned'?'bad':raw==='Not shared'?'':'wait'
 return '<span class="tag '+tone+'">'+esc(value)+'</span>'+(raw===value?'':'<small>'+esc(raw)+'</small>')
}
function table(){
 const matches=d.people.filter(m=>[m.id,m.name,m.handle,...m.projects.flatMap(p=>[p.description,p.ysws,p.github_username])].join(' ').toLowerCase().includes(search.trim().replace(/^@/,'').toLowerCase())&&Object.keys(filters).every(f=>!filters[f].length||filters[f].includes(group(m,f))))
 $('tbody').innerHTML=matches.map(m=>'<tr data-do="view '+m.id+'"><td><button class="person"><span class="avatar">'+esc(m.name.split(/\s+/).map(s=>s[0]).join('').slice(0,2))+'</span><span>'+esc(m.name)+'<small>@'+esc(m.handle)+'</small></span></button></td><td>'+tag(m,'hca')+'</td><td>'+tag(m,'trust')+'</td><td>'+m.projects.length+'</td><td class="muted">'+(m.error?'Retry pending':m.share?date(m.updated):'Off')+'</td><td>›</td></tr>').join('')
 $('#count').textContent=matches.length+' of '+d.people.length+' members'+(matches.length?'':' · No matches')+'   ·   '+Object.values(filters).flat().length+' filters selected'
}
function repos(projects){
 const found=new Map()
 for(const p of projects){
 if(!p.code_url)continue
 const u=new URL(p.code_url)
 const [owner,repo]=u.pathname.split('/').slice(1,3)
 if(u.hostname!=='github.com'||!owner||!repo)continue
 const name=owner+'/'+repo
 found.set(name,'https://github.com/'+name)
 }
 return found.size?'<h3>GitHub repositories</h3><div class="repos">'+[...found].map(([name,url])=>link(name,url)).join('')+'</div>':''
}
function view(m){
 modal.innerHTML='<div class="row spread"><h2>'+esc(m.name)+'</h2>'+btn('Close','close')+'</div><p>@'+esc(m.handle)+' · '+m.id+'</p><div class="row">HCA '+tag(m,'hca')+' Self-reported trust '+tag(m,'trust')+'</div><br><div class="row">'+m.links.map(l=>link(l.title,l.url)).join(' ')+'</div><br>'+repos(m.projects)+'<h3>Ships history ('+m.projects.length+')</h3>'+m.projects.map(p=>'<article><b>'+esc(p.ysws)+'</b> · '+p.hours+' h '+(p.approved_at?' · '+date(p.approved_at*1000):'')+'<p>'+esc(p.description)+'</p><div class="row">'+[link('Code',p.code_url),link('Demo',p.demo_url),link('Screenshot',p.screenshot_url),/^[a-z0-9-]+$/i.test(p.github_username)?link('@'+p.github_username,'https://github.com/'+p.github_username):''].join(' ')+'</div></article>').join('')
 modal.showModal()
}
function profile(){
 const m=d.people.find(x=>x.id===d.id)
 main.innerHTML=`<section class="narrow box"><h1>My profile</h1><p>Only invited viewers can see what you publish. Your Slack ID (${d.id}) is included. Email stays private.</p>
 <form><label>Display name<input required id="name" maxlength="60" value="${esc(m?.name)}"></label>
 <label>Username<input required id="handle" maxlength="40" value="${esc(m?.handle)}"></label>
 <label>Hackatime trust · optional, self-reported<input id="trust" maxlength="50" value="${esc(m?.trust==='Not shared'?'':m?.trust)}"></label>
 <label>Links · one per line, up to 10</label><textarea id="links" rows="4" placeholder="Scrapbook | https://example.org">${esc(m?.links.map(l=>l.title+' | '+l.url).join('\n'))}</textarea>
 <label><input type="checkbox" id="status" ${m&&m.hca!=='Not shared'?'checked':''}> Include HCA status from this login (${esc(d.hca)})</label>
 <label><input type="checkbox" id="share" ${m?.share?'checked':''}> Share all my Ships projects and refresh hourly</label>
 <p>${d.connected?'Ships connection configured.':'No Ships key configured on this server.'} Project details include descriptions, hours, dates, links, screenshots and GitHub handles.</p>
 <label><input type="checkbox" required id="agree"> I agree to share these fields with current and future approved viewers until I remove my profile.</label>
 <div class="row"><button class="primary">Publish profile</button>${m?btn('Delete profile & projects','remove','danger'):''}</div></form></section>`
 $('form').onsubmit=e=>{e.preventDefault();post('publish',{name:$('#name').value,handle:$('#handle').value,trust:$('#trust').value,links:$('#links').value.split('\n').filter(x=>x.trim()).map(x=>{const [title,url]=x.split('|');return {title,url:url?.trim()}}),agree:$('#agree').checked,share:$('#share').checked,status:$('#status').checked})}
}
function admin(){
 if(page==='Access'){
 const options={directory:'Directory and links',projects:'Ships projects',status:'Shared statuses',sync:'Run sync',categories:'Edit categories'}
 const choices=flags=>Object.entries(options).map(([f,t])=>`<label><input type="checkbox" name="flags" value="${f}" ${flags.includes(f)?'checked':''}> ${t}</label>`).join('')
 const editor=k=>`<form class="grant"><input name="key" aria-label="Slack ID or verified email" placeholder="Slack ID or verified email" required value="${esc(k)}" ${k?'readonly':''}>
 ${k&&!Object.hasOwn(d.grants,k)?'<p>Suspended until saved</p>':''}
 <div class="row">${choices(d.grants[k]||[])}</div><div class="row"><button class="primary">${k?'Save permissions':'Invite'}</button>${k?btn('Revoke','revoke '+k,'danger'):''}</div></form>`
 main.innerHTML=`<section class="box narrow"><h1>Access</h1><p>Only the owner can invite people. Leave all boxes clear for access to their own profile only. Slack ID permissions take priority over email. Remove both invitations to fully revoke access.</p>
 ${editor('')}<h2>Invitations</h2>${d.keys.map(k=>'<article>'+editor(k)+'</article>').join('')||'<p>Only the owner has access.</p>'}
 <h2>Recent activity</h2>${d.audit.map(x=>'<article>'+esc(x.action)+'<small>'+date(x.at)+' · '+esc(x.actor)+'</small></article>').join('')}</section>`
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
 if(cmd==='reset'){search='';filters={hca:[],trust:[]};render()}
 if(cmd==='view')view(d.people.find(m=>m.id===arg))
 if(cmd==='close')modal.close()
 if(cmd==='label')post('label',{key:arg,label:el.previousElementSibling.value})
 if(cmd==='revoke'&&confirm('Revoke '+arg+'?'))post('access',{key:arg,remove:true})
 if(cmd==='remove'&&confirm('Delete your shared profile and synced projects?'))post('remove')
 if(cmd==='sync'){el.disabled=true;el.textContent='Syncing…';await post('sync')}
}
load()
