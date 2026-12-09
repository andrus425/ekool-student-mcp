const family=location.hostname==='family.ekool.eu';
const E=globalThis.EkoolExtract;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(test,timeout=10000){const start=Date.now();while(Date.now()-start<timeout){const value=test();if(value)return value;await sleep(150);}throw Error('eKool view did not load; session may have expired or layout changed.');}
async function settle(root){
  if(!root)throw Error('Expected content area is unavailable.');
  await sleep(500);
  await new Promise(resolve=>{
    let timer;const finish=()=>{clearTimeout(timer);clearTimeout(max);observer.disconnect();resolve();};
    const observer=new MutationObserver(()=>{clearTimeout(timer);timer=setTimeout(finish,500);});
    const max=setTimeout(finish,6000);timer=setTimeout(finish,500);observer.observe(root,{subtree:true,childList:true,characterData:true});
  });
}
let busy=Promise.resolve();
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || message.frame!==(family?'family':'shell'))return;
  busy=busy.then(()=>run(message)).then(respond,e=>respond({status:'layout_or_session_error',message:e.message}));
  return true;
});
async function run({name,args={}}){
  if(family){
    const signedIn=!!document.querySelector('#person_name');
    if(!signedIn)return {status:document.querySelector('input[type=password]')?'login_required':'loading'};
    if(name==='get_session_status')return {status:'authenticated',profile:E.text(document.querySelector('#person_name'))};
    if(['get_homework','list_homework_attachments','get_homework_attachment'].includes(name)){
      const nav=await waitFor(()=>document.querySelector('#dash_page_menu_tasks a'));
      nav.click();
      await waitFor(()=>document.querySelector('#mApp .tasklist'));
      if(args.future){
        const future=document.querySelector('[data-showviewtask="4"]');if(!future)throw Error('Future tasks navigation unavailable.');
        future.click();await waitFor(()=>document.querySelector('#mApp .mAppMainContentTitleArea')?.textContent.trim()==='Kaugemad ülesanded');await sleep(400);
      } else {
        const offset=args.week_offset||0;
        for(let i=0;i<Math.abs(offset);i++){
          const before=E.text(document.querySelector('#tasklistPeriodRangeText'));
          document.querySelector(offset<0?'#mApp .arrow-left':'#mApp .arrow-right')?.click();
          await waitFor(()=>E.text(document.querySelector('#tasklistPeriodRangeText'))!==before);await sleep(350);
        }
      }
      await settle(document.querySelector('#mApp .contentArea'));
      if(name!=='get_homework'){
        if(!globalThis.EkoolAttachments)return {status:'extension_update_required',message:'Reload the eKool Student MCP extension and the eKool tab to enable attachments.'};
        return globalThis.EkoolAttachments.read(document,args,name==='get_homework_attachment');
      }
      return E.result(E.homework(document),args,{view:args.future?'future_tasks':'week',period:E.text(document.querySelector('#tasklistPeriodRangeText')),note:'Only this selected view. Use list_homework_attachments with the task id and same view, then get_homework_attachment to read file contents.'});
    }
    await waitFor(()=>document.querySelector('#feedHeader'));
    await sleep(700);
    if(name==='get_grades')return E.result(E.grades(document),args,{view:'news_feed',note:'Loaded recent feed only, normally last 30 days. Not the complete historical grade report.'});
    const rows=E.notices(document);
    if(name==='get_message'){
      const record=rows.find(r=>r.id===args.id);return record?{status:'ok',fetched_at:new Date().toISOString(),record}:{status:'not_found',message:'Notice not in the loaded recent feed.'};
    }
    return E.result(rows.map(({body,...r})=>({...r,preview:body.slice(0,250)})),args,{view:'journal_notices',note:'Loaded recent news feed only.'});
  }
  if(name==='get_session_status'){
    if(document.querySelector('.conversations'))return {status:'authenticated'};
    return document.querySelector('iframe')?{status:'loading'}:{status:document.querySelector('input[type=password]')?'login_required':'unknown',message:'Open the eKool student home page to check the session.'};
  }
  await waitFor(()=>document.querySelector('.conversation-entry') || document.querySelector('.conversations')?.textContent.includes('Rohkem vestlusi ei ole'));
  await settle(document.querySelector('.conversations'));
  const entries=E.conversations(document);
  if(name==='list_teacher_messages')return E.result(entries,args,{view:'conversations',note:'Only loaded conversation previews. Sender may be teacher, staff or another participant; no role inference.'});
  if(!args.title)return {status:'invalid_arguments',message:'Use the exact title returned by list_teacher_messages(source=conversations).'};
  const matches=Array.from(document.querySelectorAll('.conversation-entry')).filter(e=>E.text(e.querySelector('.conversation-entry__info__top > div'))===args.title);
  if(matches.length!==1)return {status:'not_found_or_ambiguous',message:'Conversation title must match exactly one loaded entry.'};
  // Opening is the sole interaction besides view navigation; it can mark messages read.
  matches[0].click();
  await sleep(1000);
  await waitFor(()=>document.querySelector('[id^="message_"]'));
  await sleep(300);
  const records=E.messages(document).slice().reverse();
  return E.result(records,args,{view:'conversation',title:args.title,note:'Newest loaded messages first; older history may require scrolling in eKool. Opening can mark messages read.'});
}
