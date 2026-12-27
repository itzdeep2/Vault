// Socket Mode authenticates the connection. Only the invoking member can act.
export function command(body,ctx){
 const {origin,team,lookup,remove,publish,canJoin}=ctx
 const id=body.user_id
 if(!team||body.team_id!==team||body.command!=='/vault'||!/^U[A-Z0-9]{6,}$/.test(id))return 'Access denied.'
 const action=(body.text||'').trim().toLowerCase()
 const response=ctx.answer?.(id,action)
 if(response!=null)return response
 if(action==='leave'){
   remove(id)
   return 'Your Vault profile and saved projects have been removed. This does not revoke your invitation.'
 }
 if(action==='status')return lookup(id)?'Your profile is shared. Use /vault leave to remove it.':'You have no shared profile.'
 if(action==='join confirm'){
   if(!canJoin(id))return 'Ask the owner for a Slack ID invitation or use your verified email on the website.'
   if(lookup(id))return 'Already shared. Edit your profile on the website.'
   const handle=String(body.user_name||id).trim().slice(0,40)||id
   publish({id,handle,name:handle,hca:'Not shared',trust:'Not shared',links:[],share:false,projects:[],updated:0})
   return 'Slack ID and handle shared. Edit your profile at '+origin+' or use /vault leave.'
 }
 return 'Use /vault join confirm to share your Slack ID and handle with current and future approved viewers until you leave. Use /vault status or /vault leave. You can also sign in at '+origin+' to choose individual fields.'
}
export function permissionClick(body,ctx){
 const a=body?.actions?.[0]
 if(body?.type!=='block_actions'||body.actions?.length!==1||!['vault_all','vault_decline'].includes(a?.action_id)||!/^([a-f0-9]{32})$/.test(a.value))return 'Invalid action.'
 return command({user_id:body.user?.id,team_id:body.team?.id,command:'/vault',text:a.action_id==='vault_all'?'allow '+a.value+' all':'decline '+a.value},ctx)
}
export async function connect(token,ctx){
 const {SocketModeClient}=await import('@slack/socket-mode')
 const client=new SocketModeClient({appToken:token})
 client.on('error',()=>console.error('Slack connection error'))
 client.on('interactive',async ({body,ack})=>{
   try{
     await ack()
     const text=ctx.once(body.trigger_id,()=>permissionClick(body,ctx))
     if(body.team?.id===ctx.team&&body.user?.id&&body.channel?.id&&text)
       await ctx.feedback(body.channel.id,body.user.id,text)
   }catch{console.error('Could not confirm Slack action. Check /vault status.')}
 })
 client.on('slash_commands',async ({body,ack})=>{
   try{
     const text=ctx.once(body.trigger_id,()=>command(body,ctx))
     await ack({response_type:'ephemeral',text})
   }catch{console.error('Could not process Slack command')}
 })
 await client.start()
 console.log('Vault Slack commands connected')
}
