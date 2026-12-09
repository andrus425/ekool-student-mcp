import {randomUUID} from 'node:crypto';
import {readWithStartupRecovery} from './browser.js';
import {acquireSchoolBrowser} from './school-browser-lock.mjs';

export const SESSION_IDLE_MS=120000;
// One manager in the persistent broker; each MCP connection has a use lease.
export function createManagedReader({wake,call,supportsCleanup,connected,lock=acquireSchoolBrowser,wait=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,schedule=setTimeout,cancel=clearTimeout,idleMs=SESSION_IDLE_MS}){
  let queue=Promise.resolve(),pending=0,ownership,timer,retryAt=0,lastCleanup;
  const clients=new Map();
  const clearTimer=()=>{if(timer!==undefined){cancel(timer);timer=undefined;}};
  const purge=()=>{for(const [id,expiry] of clients)if(expiry<=now())clients.delete(id);};
  const deadline=()=>clients.size?Math.max(...clients.values()):0;
  function reset(){clearTimer();ownership=undefined;clients.clear();retryAt=0;}
  function status(){return {active:!!ownership,owned:!!ownership,active_connections:clients.size,pending_requests:pending,idle_timeout_seconds:idleMs/1000,idle_expires_at:ownership && clients.size?new Date(deadline()).toISOString():null,last_cleanup:lastCleanup||null};}
  async function release(close,reason){
    const session=ownership;reset();
    if(!session)return {closed:false,reason:'no_owned_session'};
    let result;
    try{
      const r=await call({name:'finish_browser_session',session_id:session.id,close},3000);
      if(!close || r.status!=='closing')result={closed:false,reason:r.reason||'kept_open'};
      else{
        const until=now()+2000;
        while(await connected()){
          if(now()>=until){result={closed:false,reason:'close_pending'};break;}
          await wait(100);
        }
        result ||= {closed:true,reason};
      }
    }catch{result={closed:false,reason:'cleanup_unavailable'};}
    lastCleanup={browser_closed:result.closed,reason:result.reason,at:new Date(now()).toISOString()};
    return result;
  }
  function arm(){
    clearTimer();
    if(!ownership || pending)return;
    timer=schedule(()=>{timer=undefined;void enqueue(()=>closeUnused('idle_timeout')).catch(()=>{});},Math.max(1,deadline()-now(),retryAt-now()));
    timer?.unref?.();
  }
  function enqueue(action){
    pending++;clearTimer();
    const work=queue.then(action).finally(()=>{pending--;arm();});
    queue=work.catch(()=>{});return work;
  }
  const reply=(cleanup,closed=false)=>({status:'ok',browser_closed:closed,browser_cleanup:cleanup,browser_session:status()});
  async function closeUnused(reason){
    purge();
    if(!ownership)return reply('no_owned_session');
    if(clients.size)return reply('session_in_use');
    if(pending>1)return reply('deferred_for_pending_requests');
    let unlock;
    try{
      unlock=await lock();
      if(pending>1)return reply('deferred_for_pending_requests');
      if(!await connected()){reset();return reply('browser_disconnected');}
      const cleanup=await release(true,reason);return reply(cleanup.reason,cleanup.closed);
    }catch(e){
      if(e.code==='school_browser_busy'){
        retryAt=now()+5000;
        return {...reply('deferred_for_school_browser'),retry_after_seconds:5};
      }
      reset();return reply('cleanup_unavailable');
    }finally{if(unlock)await unlock();}
  }
  const read=request=>{
    const started=now(),client=request.client_id||'legacy';
    return enqueue(async()=>{
      let result,unlock;
      try{
        unlock=await lock();
        if(ownership && !await connected())reset();
        const browser=await wake();
        if(!browser.connected)return {status:'extension_required',browser_launched:browser.launched,reason:browser.reason,message:'The paired Brave extension did not connect. Check the browser extension and retry.'};
        if(browser.launched){
          reset();
          if(browser.owned && supportsCleanup()){
            const id=randomUUID();
            const guard=await call({name:'begin_browser_session',session_id:id},3000);
            if(guard.status==='ok')ownership={id};
          }
        }
        result=await readWithStartupRecovery({launched:browser.launched,started,now,wait,
          call:timeout=>call({name:request.name,args:request.args||{},browser_startup:browser.launched},timeout)});
        if(browser.launched)result.browser_launched=true;
        if(!['ok','authenticated'].includes(result.status)){
          if(ownership){await release(false,'attention_required');result.browser_cleanup='left_open_for_attention';}
        }else if(ownership){
          purge();clients.set(client,now()+idleMs);retryAt=0;
          result.browser_closed=false;result.browser_cleanup='session_kept_open';
          result.session_idle_timeout_seconds=idleMs/1000;
          result.session_idle_expires_at=new Date(clients.get(client)).toISOString();
          result.session_instruction='Reuse this browser for related requests. Call finish_session after your last eKool browser operation, before replying to the user. An idle session expires after two minutes.';
        }else result.browser_cleanup=browser.launched && browser.owned?'extension_update_required':'already_running';
        return result;
      }catch(e){
        // A busy Classroom lock is not an authentication failure or takeover.
        if(unlock && ownership)await release(false,'attention_required');
        throw e;
      }finally{if(unlock)await unlock();}
    });
  };
  read.finish=({client_id='legacy'}={})=>enqueue(async()=>{
    clients.delete(client_id);return closeUnused('session_finished');
  });
  read.status=status;
  read.dispose=clearTimer; // Test teardown; never closes a browser.
  return read;
}
