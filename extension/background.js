import './auth-policy.js';
import {createBrowserSession} from './browser-session.js';
const browserSession=createBrowserSession(chrome);
let socket,timer,queue=Promise.resolve(),lastFailedAuth=0;
let emailChallenge;
const HOME='https://web.ekool.eu/main';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());
async function startup(){await chrome.alarms.create('reconnect',{periodInMinutes:0.5});connect();}
chrome.runtime.onInstalled.addListener(startup);
chrome.runtime.onStartup.addListener(startup);
chrome.alarms.onAlarm.addListener(connect);
chrome.storage.onChanged.addListener(changes=>{if(changes.token){socket?.close();socket=undefined;connect();}});
async function connect(){
  if(socket && socket.readyState<2)return;
  const {token}=await chrome.storage.local.get('token');if(!token)return;
  const ws=new WebSocket('ws://127.0.0.1:18765/bridge');socket=ws;
  ws.onopen=()=>ws.send(JSON.stringify({token,capabilities:['browser_cleanup_v1','homework_attachments_v1','email_verification_v1']}));
  ws.onclose=()=>{if(socket===ws){clearInterval(timer);socket=undefined;chrome.action.setBadgeText({text:'OFF'});}};
  ws.onerror=()=>ws.close();
  ws.onmessage=event=>{
    const message=JSON.parse(event.data);
    if(message.paired){chrome.action.setBadgeText({text:'ON'});timer=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({ping:true}));},20000);return;}
    queue=queue.then(async()=>{
      let result;try{result=await execute(message);}catch{result={status:'browser_error',message:'Browser operation failed. Check the eKool tab and retry.'};}
      if(ws.readyState===1)ws.send(JSON.stringify({id:message.id,result}));
    }).catch(()=>{});
  };
}
async function navigate(id,url){
  const tab=await chrome.tabs.get(id);
  if(tab.url===url)await chrome.tabs.reload(id);else await chrome.tabs.update(id,{url});
  for(let n=0;n<60;n++){await sleep(150);if((await chrome.tabs.get(id)).status==='complete')return;}
  throw Error('Navigation timeout');
}
async function send(id,message){try{return await chrome.tabs.sendMessage(id,message);}catch{return null;}}
async function ensureSession(id){
  const settings=await chrome.storage.local.get(['autoReauth','account']);
  const enabled=settings.autoReauth===true && !!settings.account;
  const account=settings.account||globalThis.EkoolAuthPolicy.account;
  let recovered=false,lastStep='',lastStepAt=0;
  const started=Date.now(),deadline=started+24000;
  while(Date.now()<deadline){
    const tab=await chrome.tabs.get(id),u=new URL(tab.url);
    if(u.origin==='https://web.ekool.eu' || u.origin==='https://family.ekool.eu'){
      const frame=u.pathname.includes('/messaging/')?'shell':'family';
      const r=await send(id,{name:'get_session_status',args:{},frame});
      if(r?.status==='authenticated')return {...r,automatically_reauthenticated:recovered};
      await sleep(250);continue;
    }
    if(u.origin!=='https://login.ekool.eu' && u.origin!=='https://accounts.google.com')return {status:'interaction_required',message:'Unexpected sign-in destination. Complete sign-in in the browser.'};
    if(!enabled)return {status:'login_required',message:'Automatic sign-in is disabled in the extension settings.'};
    if(u.origin==='https://accounts.google.com' && tab.status==='complete' && !globalThis.EkoolAuthPolicy.isEkoolGoogleFlow(tab.url)){
      lastFailedAuth=Date.now();await browserSession.own(()=>chrome.tabs.update(id,{active:true}),id);
      return {status:'interaction_required',reason:'google_verification_or_consent',message:'Google requires a sign-in or consent step. Complete it in the open browser tab, then retry.'};
    }
    if(Date.now()-lastFailedAuth<60000)return {status:'interaction_required',message:'The previous automatic sign-in needs your attention. Complete it in the browser, then retry.'};
    if(tab.status!=='complete'){await sleep(250);continue;}
    if(lastStep===tab.url && Date.now()-lastStepAt<4000){await sleep(250);continue;}
    const r=await send(id,{name:'ekool_recover_auth',account});
    if(r?.status==='email_verification_required'){
      emailChallenge={tab_id:id,challenge_id:r.challenge_id,account,started_at:started,url:tab.url,expires:Date.now()+55000};
      return {status:'email_verification_required',challenge_id:r.challenge_id,account,started_at:started};
    }
    if(r?.status==='interaction_required'){
      lastFailedAuth=Date.now();await browserSession.own(()=>chrome.tabs.update(id,{active:true}),id);
      return {status:'interaction_required',reason:r.reason,message:'Complete the verification or account step in the open sign-in tab. Then retry; your MCP pairing is preserved.'};
    }
    if(r?.status==='recovering'){recovered=true;lastStep=tab.url;lastStepAt=Date.now();}
    await sleep(250);
  }
  return {status:'session_recovery_timeout',message:'Session recovery did not complete. Check the eKool tab; a verification step or layout change may need attention.'};
}
async function execute({name,args={},browser_startup=false,session_id,close}){
  if(name==='begin_browser_session')return browserSession.begin(session_id);
  if(name==='finish_browser_session')return browserSession.finish(session_id,close===true);
  if(name==='submit_email_verification'){
    const challenge=emailChallenge;emailChallenge=undefined;
    if(!challenge || challenge.challenge_id!==args.challenge_id || challenge.account!==args.account || Date.now()>challenge.expires)return {status:'interaction_required',reason:'email_verification_challenge_changed'};
    const tab=await chrome.tabs.get(challenge.tab_id);
    if(tab.url!==challenge.url)return {status:'interaction_required',reason:'email_verification_page_changed'};
    const submitted=await send(tab.id,{name:'ekool_submit_email_verification',account:challenge.account,challenge_id:challenge.challenge_id,code:args.code});
    if(submitted?.status!=='recovering')return {status:'interaction_required',reason:submitted?.reason||'email_verification_not_submitted'};
    const until=Date.now()+10000;
    while(Date.now()<until){
      await sleep(250);const current=await chrome.tabs.get(tab.id),u=new URL(current.url);
      if(['https://web.ekool.eu','https://family.ekool.eu'].includes(u.origin)){
        const r=await send(tab.id,{name:'get_session_status',args:{},frame:'family'});
        if(r?.status==='authenticated'){lastFailedAuth=0;return {...r,automatically_reauthenticated:true};}
      }
    }
    lastFailedAuth=Date.now();return {status:'interaction_required',reason:'email_verification_not_completed'};
  }
  const tabs=await chrome.tabs.query({url:['https://web.ekool.eu/*','https://family.ekool.eu/*','https://login.ekool.eu/*']});
  if(tabs.length>1)return {status:'ambiguous_tabs',message:'Keep a single eKool tab open to avoid reading the wrong account.'};
  let tab=tabs[0];
  if(!tab){
    const saved=await chrome.storage.session.get('recoveryTabId');
    if(saved.recoveryTabId){try{const candidate=await chrome.tabs.get(saved.recoveryTabId);if(new URL(candidate.url).origin==='https://accounts.google.com')tab=candidate;}catch{}}
    if(!tab)tab=await browserSession.own(()=>chrome.tabs.create({url:HOME,active:false}));
  }
  await chrome.storage.session.set({recoveryTabId:tab.id});
  // Cold-start restored tabs may stay suspended/throttled until selected.
  // The server sets this flag only when it had to launch the paired browser.
  if(browser_startup)await browserSession.own(()=>chrome.tabs.update(tab.id,{active:true}),tab.id);
  // The shell performs its normal cookie-based session renewal before SSO recovery.
  if(!['https://login.ekool.eu','https://accounts.google.com'].includes(new URL(tab.url).origin))await navigate(tab.id,HOME);
  const session=await ensureSession(tab.id);
  if(session.status!=='authenticated' || name==='get_session_status')return session;
  const conversation=args.source==='conversations';
  if(conversation)await navigate(tab.id,HOME+'/messaging/main/');
  for(let i=0;i<15;i++){
    const r=await send(tab.id,{name,args,frame:conversation?'shell':'family'});
    if(r && r.status!=='loading')return {...r,automatically_reauthenticated:session.automatically_reauthenticated};
    await sleep(250);
  }
  return {status:'layout_changed',message:'Signed in, but the requested student view could not be read. Reload the eKool page and retry.'};
}
startup();
