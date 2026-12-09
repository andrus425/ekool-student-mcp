import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
const source=name=>readFileSync(new URL('../extension/'+name,import.meta.url),'utf8');
const home='https://web.ekool.eu/main';
const login='https://login.ekool.eu/?caller=page&target='+encodeURIComponent(home)+'#/en?error=session_expired';
const google='https://accounts.google.com/v3/signin/accountchooser?client_id=275888268740-mbfbat7r8k1dju0korhi60lsn1qh4jhc.apps.googleusercontent.com&redirect_uri='+encodeURIComponent('https://login.ekool.eu/oauth/google/callback')+'&response_type=code&scope=openid+profile+email';
function authPage(url,html){
  const {document}=parseHTML('<html><body>'+html+'</body></html>');let listener,clicks=[];
  for(const e of document.querySelectorAll('a,[data-identifier]')){e.getClientRects=()=>[{}];e.addEventListener('click',()=>clicks.push(e.getAttribute('data-identifier')||e.getAttribute('href')));}
  const context=vm.createContext({URL,location:new URL(url),document,chrome:{runtime:{id:'extension',onMessage:{addListener:cb=>listener=cb}}}});
  vm.runInContext(source('auth-policy.js'),context);vm.runInContext(source('auth.js'),context);
  return {clicks,call:(account='student@example.org',sender='extension')=>{let response;listener({name:'ekool_recover_auth',account},{id:sender},r=>response=r);return response;}};
}
test('login recovery clicks only the official provider link with trusted return URL',()=>{
  const good=authPage(login,'<a href="https://login.ekool.eu/oauth/google/redirect">Google</a>');assert.equal(good.call().status,'recovering');assert.equal(good.clicks.length,1);
  const plain=authPage('https://login.ekool.eu/#/et','<a href="https://login.ekool.eu/oauth/google/redirect">Google</a>');assert.equal(plain.call().status,'recovering');assert.equal(plain.clicks.length,1);
  const bad=authPage(login.replace(encodeURIComponent(home),encodeURIComponent('https://evil.example')),'<a href="https://login.ekool.eu/oauth/google/redirect">Google</a>');assert.equal(bad.call().status,'interaction_required');assert.equal(bad.clicks.length,0);
});
test('Google recovery selects the configured account among multiple accounts',()=>{
  const p=authPage(google,'<div data-identifier="personal@example.net" role="link">Personal</div><div data-identifier="student@example.org" role="link">School</div>');assert.equal(p.call().status,'recovering');assert.deepEqual(p.clicks,['student@example.org']);
});
test('missing account, additional scope and unrelated OAuth client require user interaction',()=>{
  for(const url of [google,google.replace('openid+profile+email','openid+profile+email+https://www.googleapis.com/auth/gmail.readonly'),google.replace('275888268740-','different-')]){
    const p=authPage(url,'<div data-identifier="someone@example.com" role="link">Other account</div>');assert.equal(p.call().status,'interaction_required');assert.equal(p.clicks.length,0);
  }
});
test('verification and foreign messages never trigger a login action',()=>{
  const p=authPage(login,'<input autocomplete="one-time-code"><a href="https://login.ekool.eu/oauth/google/redirect">Google</a>');assert.equal(p.call().reason,'verification_required');assert.equal(p.clicks.length,0);
  const other=authPage(google,'<div data-identifier="student@example.org" role="link">School</div>');assert.equal(other.call(undefined,'foreign'),undefined);assert.equal(other.clicks.length,0);
});
function worker({enabled=true,verification=false,noTab=false,configured=true,emailVerification=false}={}){
  let current={id:1,url:login,status:'complete'},calls=[],activations=[],signedIn=false;
  const event={addListener:()=>{}};
  const chrome={action:{onClicked:event,setBadgeText:()=>{}},runtime:{onInstalled:event,onStartup:event,openOptionsPage:()=>{}},alarms:{create:async()=>{},onAlarm:event},storage:{onChanged:event,local:{get:async keys=>keys==='token'?{}:configured?{autoReauth:enabled,account:'student@example.org'}:{}},session:{get:async()=>({}),set:async()=>{}}},tabs:{
    query:async()=>noTab?[]:[current],get:async()=>current,create:async()=>{current={id:1,url:home,status:'complete'};signedIn=true;return current;},reload:async()=>{},update:async(id,options)=>{if(options.url)current.url=options.url;if(options.active)activations.push(id);return current;},
    sendMessage:async(id,m)=>{calls.push(m.name);if(m.name==='get_session_status')return signedIn?{status:'authenticated'}:{status:'loading'};
      if(m.name==='ekool_submit_email_verification'){current.url=home;signedIn=true;return {status:'recovering',step:'email_code_submitted'};}
      if(emailVerification)return {status:'email_verification_required',challenge_id:'12345678-1234-4234-8234-123456789abc'};
      if(verification)return {status:'interaction_required',reason:'verification_required'};
      if(current.url===login){current.url=google;return {status:'recovering',step:'google_redirect'};}
      if(current.url===google){current.url=home;signedIn=true;return {status:'recovering',step:'google_account_selected'};}
      return {status:'ok',records:[]};}
  }};
  const context=vm.createContext({URL,Date,chrome,createBrowserSession:()=>({own:fn=>fn()}),setTimeout:(fn)=>setTimeout(fn,1),clearTimeout,setInterval,clearInterval,WebSocket:class{}});
  vm.runInContext(source('auth-policy.js'),context);vm.runInContext(source('background.js').replace(/^import .*;$/gm,''),context);
  return {execute:call=>{context.nextCall=call;return vm.runInContext('execute(nextCall)',context);},run:(startup=false)=>vm.runInContext(`execute({name:'get_session_status',args:{},browser_startup:${startup}})`,context),calls,activations};
}
test('background resumes the original request after automatic Google recovery',async()=>{const w=worker();const r=await w.run();assert.equal(r.status,'authenticated');assert.equal(r.automatically_reauthenticated,true);assert.equal(w.calls.filter(x=>x==='ekool_recover_auth').length,2);});
test('disabled recovery and verification stop without retry loops',async()=>{for(const options of [{enabled:false},{verification:true}]){const w=worker(options);const r=await w.run();assert.ok(['login_required','interaction_required'].includes(r.status));assert.ok(w.calls.filter(x=>x==='ekool_recover_auth').length<=1);}});
test('missing eKool tab is reopened and its existing login is reused',async()=>{const w=worker({noTab:true});assert.equal((await w.run()).status,'authenticated');});
test('cold launch selects the eKool tab while normal reads keep background tabs inactive',async()=>{
  const cold=worker({noTab:true});assert.equal((await cold.run(true)).status,'authenticated');assert.deepEqual(cold.activations,[1]);
  const warm=worker({noTab:true});await warm.run();assert.deepEqual(warm.activations,[]);
});

test('public installation never attempts automatic recovery before configuration',async()=>{const w=worker({configured:false});assert.equal((await w.run()).status,'login_required');assert.equal(w.calls.filter(x=>x==='ekool_recover_auth').length,0);});

test('background exposes a bounded internal challenge and accepts only its one matching submission',async()=>{
  const w=worker({emailVerification:true}),challenge=await w.run();assert.equal(challenge.status,'email_verification_required');assert.equal(challenge.account,'student@example.org');
  const r=await w.execute({name:'submit_email_verification',args:{account:challenge.account,challenge_id:challenge.challenge_id,code:'123456'}});assert.equal(r.status,'authenticated');
  assert.equal((await w.execute({name:'submit_email_verification',args:{account:challenge.account,challenge_id:challenge.challenge_id,code:'123456'}})).status,'interaction_required');
  assert.equal(w.calls.filter(n=>n==='ekool_submit_email_verification').length,1);
  const other=worker({emailVerification:true}),c=await other.run();assert.equal((await other.execute({name:'submit_email_verification',args:{account:'other@example.org',challenge_id:c.challenge_id,code:'123456'}})).status,'interaction_required');assert.equal(other.calls.filter(n=>n==='ekool_submit_email_verification').length,0);
});
