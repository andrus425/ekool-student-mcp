// Only report that a trusted interaction occurred, never its contents.
for(const name of ['pointerdown','keydown'])addEventListener(name,event=>{
  if(event.isTrusted)chrome.runtime.sendMessage({name:'ekool_browser_user_activity'}).catch(()=>{});
},{capture:true,passive:true});
