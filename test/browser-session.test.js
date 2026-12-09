import test from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserSession} from '../extension/browser-session.js';
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
function fixture(){
  let activate,message,finish,onRemove;const removed=[],removedTabs=[],windows=[{id:1,tabs:[{id:10,windowId:1,active:true}]}];
  const chrome={runtime:{id:'fixture',onMessage:{addListener:fn=>{message=fn;}}},tabs:{onActivated:{addListener:fn=>{activate=fn;}},remove:async id=>{
    removedTabs.push(id);for(const w of windows)w.tabs=w.tabs.filter(tab=>tab.id!==id);await onRemove?.();
  }},windows:{getAll:async()=>structuredClone(windows),remove:async id=>{
    const index=windows.findIndex(w=>w.id===id);if(windows[index].tabs.length>1)throw Error('Brave: Close all tabs?');removed.push(id);windows.splice(index,1);
  }}};
  const guard=createBrowserSession(chrome,fn=>{finish=fn;});
  return {guard,windows,removed,removedTabs,afterTabRemoved:fn=>{onRemove=fn;},activate:tabId=>activate({tabId}),input:(senderId='fixture')=>message({name:'ekool_browser_user_activity'},{id:senderId,tab:{id:10}}),close:async()=>{await finish?.();}};
}
test('owned window closes after acknowledgment, including tabs created by the MCP',async()=>{
  const f=fixture();assert.equal((await f.guard.begin(id)).status,'ok');
  await f.guard.own(async()=>{f.windows[0].tabs.push({id:11,windowId:1});return {id:11,windowId:1};});
  await f.guard.own(async()=>{f.activate(11);},11);
  assert.equal((await f.guard.finish(id,true)).status,'closing');assert.equal(f.removed.length,0);await f.close();assert.deepEqual(f.removed,[1]);
  assert.deepEqual(f.removedTabs,[11]);
});
test('multi-window cleanup leaves one active tab per window before closing each window',async()=>{
  const f=fixture();f.windows[0].tabs.push({id:11,windowId:1});f.windows.push({id:2,tabs:[{id:20,windowId:2},{id:21,windowId:2,active:true}]});
  await f.guard.begin(id);await f.guard.finish(id,true);await f.close();
  assert.deepEqual(f.removedTabs,[11,20]);assert.deepEqual(f.removed,[1,2]);
});
test('new tabs or user input during sequential cleanup stop before the final window closes',async()=>{
  for(const kind of ['new_tab','user_input']){
    const f=fixture();f.windows[0].tabs.push({id:11,windowId:1},{id:12,windowId:1});await f.guard.begin(id);
    f.afterTabRemoved(()=>{if(kind==='new_tab')f.windows[0].tabs.push({id:99,windowId:1});else f.input();});
    await f.guard.finish(id,true);await f.close();assert.deepEqual(f.removedTabs,[11]);assert.equal(f.removed.length,0);
  }
});
test('wrong ownership IDs, verification, trusted user input and tab switches preserve windows',async()=>{
  for(const kind of ['wrong_id','verification','input','tab_switch']){
    const f=fixture();await f.guard.begin(id);
    if(kind==='input')f.input();if(kind==='tab_switch')f.activate(10);
    const r=await f.guard.finish(kind==='wrong_id'?'wrong':id,kind!=='verification');assert.equal(r.status,'kept_open');await f.close();assert.equal(f.removed.length,0);
  }
  const f=fixture();await f.guard.begin(id);f.input('untrusted');assert.equal((await f.guard.finish(id,true)).status,'closing');
});
test('changed tabs/windows and a user takeover after acknowledgment cancel closing',async()=>{
  for(const kind of ['new_tab','new_window','late_input','late_tab']){
    const f=fixture();await f.guard.begin(id);
    if(kind==='new_tab')f.windows[0].tabs.push({id:99});if(kind==='new_window')f.windows.push({id:2,tabs:[]});
    const r=await f.guard.finish(id,true);
    if(kind==='late_input')f.input();if(kind==='late_tab')f.windows[0].tabs.push({id:99});
    if(kind.startsWith('new'))assert.equal(r.reason,'browser_changed');
    await f.close();assert.equal(f.removed.length,0);
  }
});
