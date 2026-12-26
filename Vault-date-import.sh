#!/bin/bash
set -euo pipefail
umask 077
app=/opt/vault/app
cd "$app"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp app.js server.mjs test.mjs slack.mjs "$tmp/"
cd "$tmp"
cat >release.patch <<'PATCH'
diff --git a/app.js b/app.js
index c31c25d..768a5d1 100644
--- a/app.js
+++ b/app.js
@@ -66,9 +66,52 @@ function view(m){
  modal.innerHTML='<div class="row spread"><h2>'+esc(m.name)+'</h2>'+btn('Close','close')+'</div><p>@'+esc(m.handle)+' · '+m.id+'</p><div class="row">HCA '+tag(m,'hca')+' Self-reported trust '+tag(m,'trust')+'</div><br><div class="row">'+m.links.map(l=>link(l.title,l.url)).join(' ')+'</div><br>'+repos(m.projects)+'<h3>Ships history ('+m.projects.length+')</h3>'+m.projects.map(p=>'<article><b>'+esc(p.ysws)+'</b> · '+p.hours+' h '+(p.approved_at?' · '+date(p.approved_at*1000):'')+'<p>'+esc(p.description)+'</p><div class="row">'+[link('Code',p.code_url),link('Demo',p.demo_url),link('Screenshot',p.screenshot_url),/^[a-z0-9-]+$/i.test(p.github_username)?link('@'+p.github_username,'https://github.com/'+p.github_username):''].join(' ')+'</div></article>').join('')
  modal.showModal()
 }
+function checkRange(from,to,ts){
+ function midnight(value){
+ const match=/^(\d{2})\/(\d{2})\/(\d{2})$/.exec(value.trim())
+ if(!match)throw Error('Enter both dates in DD/MM/YY format.')
+ const [,day,month,year]=match.map(Number)
+ const time=Date.UTC(2000+year,month-1,day)
+ const d=new Date(time)
+ if(d.getUTCDate()!==day||d.getUTCMonth()!==month-1)throw Error('Enter a valid calendar date.')
+ return time-19800000
+ }
+ const start=midnight(from),end=midnight(to)
+ if(start>end)throw Error('From must be on or before To.')
+ const instant=Math.floor(Number(ts)/1000)
+ if(instant<start||instant>=end+86400000)throw Error('This reply falls outside your selected dates in India.')
+ return new Date(instant).toLocaleString('en-GB',{timeZone:'Asia/Kolkata'})+' IST'
+}
+function ownReply(raw,link,id){
+ let url
+ try{url=new URL(link)}catch{throw Error('Copy the link to your individual SlackScan reply.')}
+ const ts=url.pathname.match(/^\/archives\/C0159TSJVH8\/p(\d{16})\/?$/)?.[1]
+ if(!ts||url.protocol!=='https:'||!['hackclub.slack.com','hackclub.enterprise.slack.com'].includes(url.hostname))throw Error('Use the SlackScan reply link from #what-is-my-slack-id.')
+ const lines=raw.replace(/[*_`]/g,c=>c==='_'?'_':'').split(/\r?\n/).map(s=>s.trim())
+ function field(label){
+ const found=lines.filter(l=>l.toLowerCase().startsWith(label.toLowerCase()+':'))
+ if(found.length>1)throw Error('Paste just one reply.')
+ return found[0]?.slice(label.length+1).trim()||''
+ }
+ if(field('Slack ID')!==id)throw Error('Use a reply with your signed-in Slack ID.')
+ const name=field('Display Name')
+ const trust=field('Hackatime Trust').replace(/^(:[\w+-]+:|[🟥🟩🟨🟧🔴🟢🟡])\s*/u,'').trim()
+ if(!name||name.length>60||trust.length>50)throw Error('Check the display name and trust label in the pasted reply.')
+ return {name,trust,ts}
+}
 function profile(){
  const m=d.people.find(x=>x.id===d.id)
  main.innerHTML=`<section class="narrow box"><h1>My profile</h1><p>Only invited viewers can see what you publish. Your Slack ID (${d.id}) is included. Email stays private.</p>
+ <article><h3>Import my SlackScan reply</h3>
+ <p>Paste one reply and its link. The text and link stay in this browser. Review the display name and optional self-reported trust before publishing.</p>
+ <div class="row"><label class="grow">From (DD/MM/YY)<input id="fromday" placeholder="01/12/26" maxlength="8"></label>
+ <label class="grow">To (DD/MM/YY)<input id="todayend" placeholder="26/12/26" maxlength="8"></label></div>
+ <small>Both days included · India Standard Time · years 2000–2099</small>
+ <label>Reply link<input id="replylink" autocomplete="off"></label>
+ <textarea id="reply" aria-label="SlackScan reply" spellcheck="false" autocomplete="off" rows="4" maxlength="30000" placeholder="Paste your reply here"></textarea>
+ <label><input type="checkbox" id="withtrust"> Replace my trust label too</label>
+ <button type="button" id="preview">Preview in form</button>
+ <p id="result" role="status"></p></article>
  <form><label>Display name<input required id="name" maxlength="60" value="${esc(m?.name)}"></label>
  <label>Username<input required id="handle" maxlength="40" value="${esc(m?.handle)}"></label>
  <label>Hackatime trust · optional, self-reported<input id="trust" maxlength="50" value="${esc(m?.trust==='Not shared'?'':m?.trust)}"></label>
@@ -78,7 +121,27 @@ function profile(){
  <p>${d.connected?'Ships connection configured.':'No Ships key configured on this server.'} Project details include descriptions, hours, dates, links, screenshots and GitHub handles.</p>
  <label><input type="checkbox" required id="agree"> I agree to share these fields with current and future approved viewers until I remove my profile.</label>
  <div class="row"><button class="primary">Publish profile</button>${m?btn('Delete profile & projects','remove','danger'):''}</div></form></section>`
- $('form').onsubmit=e=>{e.preventDefault();post('publish',{name:$('#name').value,handle:$('#handle').value,trust:$('#trust').value,links:$('#links').value.split('\n').filter(x=>x.trim()).map(x=>{const [title,url]=x.split('|');return {title,url:url?.trim()}}),agree:$('#agree').checked,share:$('#share').checked,status:$('#status').checked})}
+ let source=null,stale=false
+ for(const id of ['#fromday','#todayend','#replylink','#reply','#withtrust'])$(id).oninput=()=>{
+ if(source){stale=true;$('#result').textContent='Preview again after changing your import, or reopen My profile to cancel.'}
+ }
+ $('#preview').onclick=()=>{
+ try{
+ const next=ownReply($('#reply').value,$('#replylink').value,d.id)
+ const when=checkRange($('#fromday').value,$('#todayend').value,next.ts)
+ if(next.ts<=(m?.replyTs||''))throw Error('This reply is already saved or older than your latest import.')
+ if($('#withtrust').checked&&!next.trust)throw Error('No trust label found. Clear the trust checkbox to keep your current value.')
+ stale=false
+ source={id:d.id,ts:next.ts}
+ $('#name').value=next.name
+ if(!$('#handle').value)$('#handle').value=next.name.slice(0,40)
+ if($('#withtrust').checked)$('#trust').value=next.trust
+ $('#agree').checked=false
+ $('#reply').value=$('#replylink').value=''
+ $('#result').textContent='Preview from '+when+'. Check the form below and publish to save.'
+ }catch(e){$('#result').textContent=e.message}
+ }
+ $('form').onsubmit=e=>{e.preventDefault();if(stale)return note('Preview again or reopen My profile.');post('publish',{source,name:$('#name').value,handle:$('#handle').value,trust:$('#trust').value,links:$('#links').value.split('\n').filter(x=>x.trim()).map(x=>{const [title,url]=x.split('|');return {title,url:url?.trim()}}),agree:$('#agree').checked,share:$('#share').checked,status:$('#status').checked})}
 }
 function admin(){
  if(page==='Access'){
diff --git a/server.mjs b/server.mjs
index 1efc6a4..e16ad1c 100644
--- a/server.mjs
+++ b/server.mjs
@@ -144,6 +144,7 @@ export const server=createServer(async(req,res)=>{
  const flags=permissions(u),can=x=>flags.includes(x)
  const people=list().filter(m=>m.id===u.id||can('directory')).map(({token,grant,...m})=>{
  if(m.id!==u.id){
+ delete m.replyTs
  if(!can('projects')){m.projects=[];m.updated=0;m.error=false;m.share=false}
  if(!can('status')){m.trust=m.hca='Not shared'}
  }
@@ -167,8 +168,15 @@ export const server=createServer(async(req,res)=>{
  if(!name||!handle||b.agree!==true)return deny()
  const links=b.links.slice(0,10).map(l=>({title:clean(l.title,60),url:safe(l.url)}))
  if(links.some(l=>!l.title||!l.url))return send({error:'Each link needs a title and HTTPS URL'},400)
+ let replyTs=prev?.replyTs||''
+ if(b.source!=null){
+ const {id,ts}=b.source
+ if(id!==u.id||typeof ts!=='string'||!/^\d{16}$/.test(ts)||Number(ts)>now()*1000)return deny()
+ if(ts<=replyTs)return send({error:'An equal or newer reply is already saved. Refresh your profile.'},409)
+ replyTs=ts
+ }
  const keep=share&&prev?.share
- save({id:u.id,grant:binding(allowed({id:u.id})?u.id:u.email),name,handle,hca:b.status?u.hca:'Not shared',trust:clean(b.trust,50)||'Not shared',links,share,token:uid(),projects:keep?prev.projects:[],updated:keep?prev.updated:0})
+ save({id:u.id,replyTs,grant:binding(allowed({id:u.id})?u.id:u.email),name,handle,hca:b.status?u.hca:'Not shared',trust:clean(b.trust,50)||'Not shared',links,share,token:uid(),projects:keep?prev.projects:[],updated:keep?prev.updated:0})
  }else if(path==='/sync'){
  if(!permissions(u).includes('sync'))return deny()
  audit(u,'Requested Ships sync')
diff --git a/test.mjs b/test.mjs
index 93503ae..7c359a7 100644
--- a/test.mjs
+++ b/test.mjs
@@ -63,6 +63,30 @@ try{
  assert.match(nodes['#count'].textContent,/1 of 3/)
  await call('/label',admin,{key:'trust:Banned',label:'Review'})
  assert.equal((await call('/api',user)).data.labels['trust:Banned'],'Review')
+ const range=vm.runInContext('checkRange',ctx)
+ const start=Date.parse('2024-02-29T00:00:00+05:30')*1000
+ for(const delta of [0,86399999999])assert.match(range('29/02/24','29/02/24',String(start+delta)),/IST/)
+ for(const delta of [-1,86400000000])assert.throws(()=>range('29/02/24','29/02/24',String(start+delta)))
+ for(const bad of ['29/02/23','31/04/24','00/00/24','1/02/24','01/03/24',''])assert.throws(()=>range(bad,'29/02/24',String(start)))
+ console.log('Date range checks passed')
+ ctx.URL=URL;ctx.member=member
+ ctx.raw='Slack ID: '+member+'\nDisplay Name: Finch\nHackatime Trust: :green: Banned\nEmail: private@example.org'
+ ctx.replyLink='https://hackclub.enterprise.slack.com/archives/C0159TSJVH8/p1700000000000000'
+ const parse=()=>vm.runInContext('ownReply(raw,replyLink,member)',ctx)
+ assert.deepEqual({...parse()},{name:'Finch',trust:'Banned',ts:'1700000000000000'})
+ ctx.raw+='\nSlack ID: UOTHER01'
+ assert.throws(parse)
+ const update=(ts,id=member)=>call('/publish',user,{...b,trust:'Trusted',source:{id,ts}})
+ assert.equal((await update('1700000000000000',owner)).status,403)
+ assert.equal((await update('1700000000000000')).status,200)
+ assert.equal((await update('1700000000000000')).status,409)
+ assert.equal((await update('1600000000000000')).status,409)
+ assert.equal((await update('1700000000000001')).status,200)
+ const current=(await call('/api',user)).data.people
+ assert.equal(current.length,1)
+ assert.equal(current[0].trust,'Trusted')
+ assert.equal(current[0].projects.length,1)
+ console.log('Self-import and ordering checks passed')
  await call('/remove',user,{})
  assert.equal((await call('/api',admin)).data.people.length,0)
  await call('/publish',user,b)
PATCH
cat >selfimport.patch <<'PATCH'
diff --git a/app.js b/app.js
index fc96544..768a5d1 100644
--- a/app.js
+++ b/app.js
@@ -66,6 +66,22 @@ function view(m){
  modal.innerHTML='<div class="row spread"><h2>'+esc(m.name)+'</h2>'+btn('Close','close')+'</div><p>@'+esc(m.handle)+' · '+m.id+'</p><div class="row">HCA '+tag(m,'hca')+' Self-reported trust '+tag(m,'trust')+'</div><br><div class="row">'+m.links.map(l=>link(l.title,l.url)).join(' ')+'</div><br>'+repos(m.projects)+'<h3>Ships history ('+m.projects.length+')</h3>'+m.projects.map(p=>'<article><b>'+esc(p.ysws)+'</b> · '+p.hours+' h '+(p.approved_at?' · '+date(p.approved_at*1000):'')+'<p>'+esc(p.description)+'</p><div class="row">'+[link('Code',p.code_url),link('Demo',p.demo_url),link('Screenshot',p.screenshot_url),/^[a-z0-9-]+$/i.test(p.github_username)?link('@'+p.github_username,'https://github.com/'+p.github_username):''].join(' ')+'</div></article>').join('')
  modal.showModal()
 }
+function checkRange(from,to,ts){
+ function midnight(value){
+ const match=/^(\d{2})\/(\d{2})\/(\d{2})$/.exec(value.trim())
+ if(!match)throw Error('Enter both dates in DD/MM/YY format.')
+ const [,day,month,year]=match.map(Number)
+ const time=Date.UTC(2000+year,month-1,day)
+ const d=new Date(time)
+ if(d.getUTCDate()!==day||d.getUTCMonth()!==month-1)throw Error('Enter a valid calendar date.')
+ return time-19800000
+ }
+ const start=midnight(from),end=midnight(to)
+ if(start>end)throw Error('From must be on or before To.')
+ const instant=Math.floor(Number(ts)/1000)
+ if(instant<start||instant>=end+86400000)throw Error('This reply falls outside your selected dates in India.')
+ return new Date(instant).toLocaleString('en-GB',{timeZone:'Asia/Kolkata'})+' IST'
+}
 function ownReply(raw,link,id){
  let url
  try{url=new URL(link)}catch{throw Error('Copy the link to your individual SlackScan reply.')}
@@ -88,6 +104,9 @@ function profile(){
  main.innerHTML=`<section class="narrow box"><h1>My profile</h1><p>Only invited viewers can see what you publish. Your Slack ID (${d.id}) is included. Email stays private.</p>
  <article><h3>Import my SlackScan reply</h3>
  <p>Paste one reply and its link. The text and link stay in this browser. Review the display name and optional self-reported trust before publishing.</p>
+ <div class="row"><label class="grow">From (DD/MM/YY)<input id="fromday" placeholder="01/12/26" maxlength="8"></label>
+ <label class="grow">To (DD/MM/YY)<input id="todayend" placeholder="26/12/26" maxlength="8"></label></div>
+ <small>Both days included · India Standard Time · years 2000–2099</small>
  <label>Reply link<input id="replylink" autocomplete="off"></label>
  <textarea id="reply" aria-label="SlackScan reply" spellcheck="false" autocomplete="off" rows="4" maxlength="30000" placeholder="Paste your reply here"></textarea>
  <label><input type="checkbox" id="withtrust"> Replace my trust label too</label>
@@ -102,22 +121,27 @@ function profile(){
  <p>${d.connected?'Ships connection configured.':'No Ships key configured on this server.'} Project details include descriptions, hours, dates, links, screenshots and GitHub handles.</p>
  <label><input type="checkbox" required id="agree"> I agree to share these fields with current and future approved viewers until I remove my profile.</label>
  <div class="row"><button class="primary">Publish profile</button>${m?btn('Delete profile & projects','remove','danger'):''}</div></form></section>`
- let source=null
+ let source=null,stale=false
+ for(const id of ['#fromday','#todayend','#replylink','#reply','#withtrust'])$(id).oninput=()=>{
+ if(source){stale=true;$('#result').textContent='Preview again after changing your import, or reopen My profile to cancel.'}
+ }
  $('#preview').onclick=()=>{
  try{
  const next=ownReply($('#reply').value,$('#replylink').value,d.id)
+ const when=checkRange($('#fromday').value,$('#todayend').value,next.ts)
  if(next.ts<=(m?.replyTs||''))throw Error('This reply is already saved or older than your latest import.')
  if($('#withtrust').checked&&!next.trust)throw Error('No trust label found. Clear the trust checkbox to keep your current value.')
+ stale=false
  source={id:d.id,ts:next.ts}
  $('#name').value=next.name
  if(!$('#handle').value)$('#handle').value=next.name.slice(0,40)
  if($('#withtrust').checked)$('#trust').value=next.trust
  $('#agree').checked=false
  $('#reply').value=$('#replylink').value=''
- $('#result').textContent='Preview from '+date(Number(next.ts)/1000)+'. Check the form below and publish to save.'
+ $('#result').textContent='Preview from '+when+'. Check the form below and publish to save.'
  }catch(e){$('#result').textContent=e.message}
  }
- $('form').onsubmit=e=>{e.preventDefault();post('publish',{source,name:$('#name').value,handle:$('#handle').value,trust:$('#trust').value,links:$('#links').value.split('\n').filter(x=>x.trim()).map(x=>{const [title,url]=x.split('|');return {title,url:url?.trim()}}),agree:$('#agree').checked,share:$('#share').checked,status:$('#status').checked})}
+ $('form').onsubmit=e=>{e.preventDefault();if(stale)return note('Preview again or reopen My profile.');post('publish',{source,name:$('#name').value,handle:$('#handle').value,trust:$('#trust').value,links:$('#links').value.split('\n').filter(x=>x.trim()).map(x=>{const [title,url]=x.split('|');return {title,url:url?.trim()}}),agree:$('#agree').checked,share:$('#share').checked,status:$('#status').checked})}
 }
 function admin(){
  if(page==='Access'){
diff --git a/test.mjs b/test.mjs
index 0b7dab1..7c359a7 100644
--- a/test.mjs
+++ b/test.mjs
@@ -63,6 +63,12 @@ try{
  assert.match(nodes['#count'].textContent,/1 of 3/)
  await call('/label',admin,{key:'trust:Banned',label:'Review'})
  assert.equal((await call('/api',user)).data.labels['trust:Banned'],'Review')
+ const range=vm.runInContext('checkRange',ctx)
+ const start=Date.parse('2024-02-29T00:00:00+05:30')*1000
+ for(const delta of [0,86399999999])assert.match(range('29/02/24','29/02/24',String(start+delta)),/IST/)
+ for(const delta of [-1,86400000000])assert.throws(()=>range('29/02/24','29/02/24',String(start+delta)))
+ for(const bad of ['29/02/23','31/04/24','00/00/24','1/02/24','01/03/24',''])assert.throws(()=>range(bad,'29/02/24',String(start)))
+ console.log('Date range checks passed')
  ctx.URL=URL;ctx.member=member
  ctx.raw='Slack ID: '+member+'\nDisplay Name: Finch\nHackatime Trust: :green: Banned\nEmail: private@example.org'
  ctx.replyLink='https://hackclub.enterprise.slack.com/archives/C0159TSJVH8/p1700000000000000'
PATCH
if git apply --check release.patch 2>/dev/null; then
 git apply release.patch
elif git apply --check selfimport.patch 2>/dev/null; then
 git apply selfimport.patch
elif git apply -R --check selfimport.patch 2>/dev/null; then
 echo "Date patch already applied."; exit 0
else
 echo "Version mismatch. No live files changed."; exit 1
fi
node --check app.js
node --check server.mjs
chown -R vault:vault "$tmp"
runuser -u vault -- node test.mjs
if [[ ${1:-} == --check ]]; then echo "Checks passed. No live files changed."; exit 0; fi
cd "$app"
backup=$(mktemp -d /root/vault-before-dates.XXXXXX)
cp -p app.js server.mjs test.mjs "$backup/"
echo "Backup saved to $backup"
restore(){
 trap - ERR
 cp -p "$backup"/{app.js,server.mjs,test.mjs} "$app/"
 systemctl restart vault
 echo "Restored previous files."
 exit 1
}
trap restore ERR
for f in app.js server.mjs test.mjs; do
 install -o vault -g vault -m 0644 "$tmp/$f" "$app/$f"
done
systemctl restart vault
curl --silent --show-error --fail --retry 6 --retry-delay 2 --retry-connrefused --max-time 6 -H 'Host: vault.hackclubindia.com' -o /dev/null http://127.0.0.1:3000/
systemctl is-active vault
trap - ERR
echo 'Vault restarted. Refresh My profile.'
