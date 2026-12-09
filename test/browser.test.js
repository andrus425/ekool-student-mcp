import test from 'node:test';
import assert from 'node:assert/strict';
import {findBrave,createBrowserWake,readWithStartupRecovery,isBraveRunning} from '../server/browser.js';

const installed='C:/fixture/extension';
function discovery(profiles){
  return {platform:'win32',env:{LOCALAPPDATA:'C:/local',ProgramFiles:'C:/programs'},extension:installed,
    list:async()=>Object.keys(profiles).map(name=>({name,isDirectory:()=>true})),exists:async()=>{},
    read:async path=>JSON.stringify({extensions:{settings:{fixture:{path:profiles[Object.keys(profiles).find(p=>path.includes(p))]}}}})};
}
test('discovers the extension profile rather than assuming Default',async()=>{
  const result=await findBrave(discovery({Default:'C:/other/extension','Profile 2':installed}));
  assert.equal(result.profile,'Profile 2');assert.match(result.executable,/brave\.exe$/);
});
test('does not guess between multiple installations or launch on unsupported systems',async()=>{
  assert.equal(await findBrave(discovery({Default:installed,'Profile 2':installed})),null);
  assert.equal(await findBrave({...discovery({Default:installed}),platform:'linux'}),null);
  assert.equal(await findBrave(discovery({Default:'C:/another/extension'})),null);
});
test('connected extension and explicit opt-out never launch Brave',async()=>{
  const discover=async()=>{throw Error('must not inspect or launch');};
  assert.deepEqual(await createBrowserWake({connected:async()=>true,discover})(),{connected:true,launched:false});
  assert.deepEqual(await createBrowserWake({connected:async()=>false,discover,enabled:false})(),{connected:false,launched:false});
});
test('concurrent calls share one launch and wait for extension pairing',async()=>{
  let paired=false,launches=0,waits=0;
  const wake=createBrowserWake({running:async()=>false,connected:async()=>paired,discover:async()=>({profile:'Default'}),launch:async()=>{launches++;},wait:async()=>{waits++;paired=true;}});
  const results=await Promise.all([wake(),wake(),wake()]);
  assert.equal(launches,1);assert.equal(waits,1);assert.ok(results.every(r=>r.connected && r.launched));
  assert.deepEqual(await wake(),{connected:true,launched:false});
});
test('failed discovery and launch return actionable failure without retry loops',async()=>{
  assert.equal((await createBrowserWake({connected:async()=>false,discover:async()=>null})()).reason,'paired_profile_not_found');
  assert.equal((await createBrowserWake({running:async()=>false,connected:async()=>false,discover:async()=>({}),launch:async()=>{throw Error('failure');}})()).reason,'browser_launch_failed');
});
test('reconnect deadline is bounded and later requests can retry',async()=>{
  let time=0,launches=0;
  const wake=createBrowserWake({running:async()=>false,connected:async()=>false,discover:async()=>({}),launch:async()=>{launches++;},wait:async ms=>{time+=ms;},now:()=>time,timeout:500});
  assert.deepEqual(await wake(),{connected:false,launched:true,owned:true,reason:'extension_reconnect_timeout'});
  assert.equal(time,500);await wake();assert.equal(launches,2);
});
test('existing Brave processes and failed process inspection never authorize cleanup',async()=>{
  assert.equal(await isBraveRunning({platform:'win32',run:async()=>({stdout:'"brave.exe","123","Console"'})}),true);
  assert.equal(await isBraveRunning({platform:'win32',run:async()=>({stdout:'INFO: No tasks are running which match the specified criteria.'})}),false);
  assert.equal(await isBraveRunning({platform:'win32',run:async()=>{throw Error('denied');}}),true);
  let paired=false;
  const result=await createBrowserWake({connected:async()=>paired,running:async()=>true,discover:async()=>({}),launch:async()=>{paired=true;}})();
  assert.equal(result.owned,false);assert.equal(result.launched,true);
  paired=false;
  const forwarded=await createBrowserWake({connected:async()=>paired,running:async()=>false,discover:async()=>({}),launch:async()=>{paired=true;return {isAlive:()=>false};}})();
  assert.equal(forwarded.owned,false);
});
test('a restoring-tab failure does not consume the separate SSO recovery retry',async()=>{
  let time=0;const budgets=[],statuses=['browser_error','session_recovery_timeout','authenticated'];
  const result=await readWithStartupRecovery({launched:true,started:0,now:()=>time,wait:async ms=>{time+=ms;},call:async budget=>{budgets.push(budget);time+=statuses.length===2?24000:1000;return {status:statuses.shift()};}});
  assert.equal(result.status,'authenticated');assert.equal(budgets.length,3);assert.ok(budgets.every((n,i)=>i===0||n<budgets[i-1]));
});
test('startup recovery stops for verification, warm reads, exhausted budget and repeated failures',async()=>{
  for(const options of [{status:'interaction_required',launched:true,expected:1},{status:'session_recovery_timeout',launched:false,expected:1},{status:'browser_error',launched:true,expected:3},{status:'session_recovery_timeout',launched:true,elapsed:36000,expected:1}]){
    let calls=0,time=0;
    const result=await readWithStartupRecovery({launched:options.launched,started:0,now:()=>time,wait:async()=>{},call:async()=>{calls++;time+=options.elapsed||1;return {status:options.status};}});
    assert.equal(calls,options.expected);assert.equal(result.status,options.status);
  }
});
