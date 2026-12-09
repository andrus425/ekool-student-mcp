// This module never closes an arbitrary window: cleanup requires a matching
// private launch ID, an unchanged window/tab set, and no observed user takeover.
export function createBrowserSession(chrome,delay=(fn,ms)=>setTimeout(fn,ms)){
  let session,ownAction=0;const expectedActivations=new Set();
  const windows=()=>chrome.windows.getAll({populate:true,windowTypes:['normal','popup']});
  chrome.tabs.onActivated.addListener(({tabId})=>{if(expectedActivations.delete(tabId))return;if(session && !ownAction)session.takenOver=true;});
  chrome.runtime.onMessage.addListener((message,sender)=>{
    if(message?.name==='ekool_browser_user_activity' && sender.id===chrome.runtime.id && session?.tabs.has(sender.tab?.id))session.takenOver=true;
  });
  return {
    async own(fn,activateId){if(activateId!==undefined)expectedActivations.add(activateId);ownAction++;try{const result=await fn();if(session && result?.id && result?.windowId)session.tabs.add(result.id);return result;}finally{ownAction--;}} ,
    async begin(id){
      if(typeof id!=='string' || !/^[0-9a-f-]{36}$/.test(id))return {status:'invalid_session'};
      const current=await windows();
      if(!current.length || current.some(w=>w.incognito))return {status:'unavailable'};
      expectedActivations.clear();session={id,windows:new Set(current.map(w=>w.id)),tabs:new Set(current.flatMap(w=>(w.tabs||[]).map(t=>t.id))),takenOver:false};
      return {status:'ok'};
    },
    async finish(id,close){
      if(!session || session.id!==id)return {status:'kept_open',reason:'ownership_mismatch'};
      const owned=session;
      if(!close){session=undefined;return {status:'kept_open',reason:'attention_required'};}
      if(owned.takenOver){session=undefined;return {status:'kept_open',reason:'user_took_over'};}
      const current=await windows();
      const unchanged=(list)=>{const allTabs=list.flatMap(w=>w.tabs||[]);return list.length===owned.windows.size && !list.some(w=>w.incognito||!owned.windows.has(w.id)) && allTabs.length===owned.tabs.size && allTabs.every(t=>owned.tabs.has(t.id));};
      if(!unchanged(current)){session=undefined;return {status:'kept_open',reason:'browser_changed'};}
      // Reply over the bridge before removing the final window/worker.
      delay(async()=>{
        const canContinue=async()=>session===owned && !owned.takenOver && unchanged(await windows());
        try{
          for(const window of current){
            // Brave asks "Close all tabs?" if windows.remove sees >1 tab.
            // Close inactive tabs individually, preserving the active tab
            // until the final window close. No preference changes are needed.
            const keep=window.tabs.find(tab=>tab.active)||window.tabs.at(-1);
            for(const tab of window.tabs.filter(tab=>tab.id!==keep?.id)){
              if(!await canContinue())return;
              ownAction++;
              try{await chrome.tabs.remove(tab.id);owned.tabs.delete(tab.id);}finally{ownAction--;}
            }
            if(!await canContinue())return;
            ownAction++;
            try{
              await chrome.windows.remove(window.id);
              owned.windows.delete(window.id);if(keep)owned.tabs.delete(keep.id);
            }finally{ownAction--;}
          }
        }catch{/* Unsaved-page/browser prompts and API errors are not bypassed. */}
        finally{if(session===owned)session=undefined;}
      },100);
      return {status:'closing'};
    }
  };
}
