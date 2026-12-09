import test from 'node:test';
import assert from 'node:assert/strict';
import {createManagedReader,SESSION_IDLE_MS} from '../server/managed-reader.js';

function fixture({owned=true,running=false,supported=true}={}){
  let time=1000000,connected=running,nextTimer=0,locked=0,launches=0,wakes=0;
  const timers=new Map(),calls=[];
  const control={result:{status:'ok',records:[{title:'fixture'}]},cleanup:'closing',busy:false,block:null,throws:false,cleanupThrows:false,disconnect:true};
  const read=createManagedReader({now:()=>time,schedule:(fn,delay)=>{const id=++nextTimer;timers.set(id,{fn,at:time+delay});return id;},cancel:id=>timers.delete(id),wait:async ms=>{time+=ms;},
    lock:async()=>{if(control.busy)throw Object.assign(Error('Classroom is busy'),{code:'school_browser_busy'});assert.equal(locked,0);locked++;return async()=>{locked--;};},
    wake:async()=>{wakes++;if(connected)return {connected:true,launched:false};connected=true;launches++;return {connected:true,launched:true,owned};},
    supportsCleanup:()=>supported,connected:()=>connected,
    call:async request=>{
      assert.equal(locked,1,'Every browser action must hold the school lock');calls.push(request);
      if(request.name==='begin_browser_session')return {status:'ok'};
      if(request.name==='finish_browser_session'){
        if(control.cleanupThrows)throw Error('cleanup transport');
        if(request.close && control.cleanup==='closing' && control.disconnect)connected=false;
        return {status:control.cleanup,reason:control.cleanup==='closing'?undefined:control.cleanup};
      }
      if(control.block)await control.block;
      if(control.throws)throw Error('read transport');
      return {...control.result};
    }});
  return {read,calls,control,timers,get launches(){return launches;},get wakes(){return wakes;},get connected(){return connected;},set connected(v){connected=v;},
    advance:async ms=>{time+=ms;for(let i=0;i<20;i++){const due=[...timers].find(([,t])=>t.at<=time);if(!due)return;timers.delete(due[0]);due[1].fn();await new Promise(setImmediate);}throw Error('Timer loop');}};
}
const request=(client_id='a')=>({name:'get_homework',client_id});

test('keeps its owned browser across sequential reads and closes on explicit finish',async()=>{
  assert.equal(SESSION_IDLE_MS,120000);
  const f=fixture(),first=await f.read(request());
  assert.equal(first.status,'ok');assert.equal(first.browser_closed,false);assert.equal(first.browser_cleanup,'session_kept_open');assert.equal(first.session_idle_timeout_seconds,120);
  await f.advance(30000);const second=await f.read(request());
  assert.equal(second.browser_closed,false);assert.equal(f.launches,1);assert.equal(f.calls.filter(c=>c.name==='begin_browser_session').length,1);
  const end=await f.read.finish({client_id:'a'});assert.equal(end.browser_closed,true);assert.equal(end.browser_cleanup,'session_finished');assert.equal(f.connected,false);assert.equal(f.timers.size,0);
  assert.deepEqual(f.calls.map(c=>c.name),['begin_browser_session','get_homework','get_homework','finish_browser_session']);
  const again=await f.read.finish({client_id:'a'});assert.equal(again.browser_cleanup,'no_owned_session');assert.equal(f.wakes,2);
});
test('two-minute idle expiry resets after the last completed read and status checks do not extend it',async()=>{
  const f=fixture();await f.read(request());await f.advance(60000);await f.read(request());
  for(let i=0;i<10;i++)assert.equal(f.read.status().idle_timeout_seconds,120);
  await f.advance(119999);assert.equal(f.connected,true);await f.advance(1);
  assert.equal(f.connected,false);assert.equal(f.read.status().last_cleanup.reason,'idle_timeout');assert.equal(f.timers.size,0);
});
test('a connection can finish without closing another connection lease',async()=>{
  const f=fixture();await f.read(request('a'));await f.advance(10000);await f.read(request('b'));
  const first=await f.read.finish({client_id:'a'});assert.equal(first.browser_cleanup,'session_in_use');assert.equal(f.connected,true);
  const end=await f.read.finish({client_id:'b'});assert.equal(end.browser_closed,true);assert.equal(f.launches,1);
});
test('a forgotten or disconnected connection expires in the persistent broker',async()=>{
  const f=fixture();await f.read(request('forgotten'));await f.advance(30000);await f.read(request('done'));
  assert.equal((await f.read.finish({client_id:'done'})).browser_cleanup,'session_in_use');
  await f.advance(89999);assert.equal(f.connected,true);await f.advance(1);assert.equal(f.connected,false);
});
test('finish without any session never wakes Brave, and external/uncertain/old browsers stay open',async()=>{
  const cold=fixture();assert.equal((await cold.read.finish()).browser_cleanup,'no_owned_session');assert.equal(cold.wakes,0);
  for(const options of [{running:true},{owned:false},{supported:false}]){
    const f=fixture(options),r=await f.read(request());assert.equal(r.status,'ok');await f.read.finish({client_id:'a'});await f.advance(200000);
    assert.equal(f.connected,true);assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);
  }
});
test('verification, failed reads and read transport failures abandon automatic closing',async()=>{
  for(const status of ['interaction_required','login_required','session_recovery_timeout','layout_changed','timeout']){
    const f=fixture();await f.read(request());f.control.result={status};const r=await f.read(request());
    assert.equal(r.status,status);assert.equal(r.browser_cleanup,'left_open_for_attention');assert.equal(f.calls.at(-1).close,false);
    await f.advance(200000);await f.read.finish({client_id:'a'});assert.equal(f.connected,true);assert.equal(f.timers.size,0);
  }
  const f=fixture();await f.read(request());f.control.throws=true;await assert.rejects(f.read(request()));assert.equal(f.calls.at(-1).close,false);assert.equal(f.connected,true);
});
test('cleanup refusal/failure preserves read results and never force-closes or retries',async()=>{
  for(const reason of ['user_took_over','browser_changed','ownership_mismatch']){
    const f=fixture();const r=await f.read(request());f.control.cleanup=reason;
    const end=await f.read.finish({client_id:'a'});assert.equal(r.records.length,1);assert.equal(end.browser_cleanup,reason);assert.equal(f.connected,true);assert.equal(f.timers.size,0);
  }
  const f=fixture();await f.read(request());f.control.cleanupThrows=true;assert.equal((await f.read.finish({client_id:'a'})).browser_cleanup,'cleanup_unavailable');assert.equal(f.connected,true);assert.equal(f.timers.size,0);
});
test('idle timeout cannot close an active long read; a fresh two-minute window starts afterward',async()=>{
  const f=fixture();await f.read(request());let resolve;f.control.block=new Promise(r=>{resolve=r;});
  const reading=f.read(request());await new Promise(setImmediate);await f.advance(200000);assert.equal(f.connected,true);assert.equal(f.timers.size,0);
  resolve();await reading;await f.advance(119999);assert.equal(f.connected,true);await f.advance(1);assert.equal(f.connected,false);
});
test('a queued read prevents a finish call from closing and reopening the browser',async()=>{
  const f=fixture();await f.read(request());const ending=f.read.finish({client_id:'a'}),reading=f.read(request());
  assert.equal((await ending).browser_cleanup,'deferred_for_pending_requests');assert.equal((await reading).browser_cleanup,'session_kept_open');assert.equal(f.launches,1);
  await f.read.finish({client_id:'a'});assert.equal(f.connected,false);
});
test('Classroom lock delays idle cleanup and retries after five seconds, without holding the idle lock',async()=>{
  const f=fixture();await f.read(request());f.control.busy=true;await f.advance(120000);
  assert.equal(f.connected,true);assert.equal(f.read.status().active,true);assert.equal(f.calls.filter(c=>c.name==='finish_browser_session').length,0);
  f.control.busy=false;await f.advance(4999);assert.equal(f.connected,true);await f.advance(1);assert.equal(f.connected,false);
});
test('busy reads retain existing ownership; explicit finish also defers safely for Classroom',async()=>{
  const f=fixture();await f.read(request());f.control.busy=true;await assert.rejects(f.read(request()),{code:'school_browser_busy'});assert.equal(f.read.status().active,true);
  const end=await f.read.finish({client_id:'a'});assert.equal(end.browser_cleanup,'deferred_for_school_browser');assert.equal(f.connected,true);
  f.control.busy=false;await f.advance(5000);assert.equal(f.connected,false);
});
test('a manually closed browser does not pass its old launch ownership to a later browser',async()=>{
  const f=fixture();await f.read(request('a'));f.connected=false;await f.read(request('b'));
  assert.equal(f.launches,2);assert.equal(f.read.status().active_connections,1);assert.equal((await f.read.finish({client_id:'a'})).browser_cleanup,'session_in_use');await f.read.finish({client_id:'b'});
});
test('legacy callers without a connection ID retain the idle fallback',async()=>{
  const f=fixture();await f.read({name:'get_homework'});assert.equal(f.connected,true);await f.advance(120000);assert.equal(f.connected,false);
});
