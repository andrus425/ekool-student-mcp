import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {parseHTML} from 'linkedom';
const source=name=>readFileSync(new URL('../extension/'+name,import.meta.url),'utf8');
const html='<form><h1>E-posti kinnituskood</h1><p>student@example.org</p><input name="code" autocomplete="one-time-code" type="text"><button type="submit">Kinnita</button></form>';
function page({url='https://login.ekool.eu/#/et',body=html}={}){
  const {document,Event}=parseHTML('<html><body>'+body+'</body></html>');let clicks=0,events={};
  for(const e of document.querySelectorAll('input,button,iframe'))e.getClientRects=()=>[{}];
  for(const e of document.querySelectorAll('input'))Object.defineProperty(e,'autocomplete',{get:()=>e.getAttribute('autocomplete')});
  document.querySelector('button')?.addEventListener('click',()=>clicks++);
  class Input{};Object.defineProperty(Input.prototype,'value',{set(v){this.value=v;}});
  const context=vm.createContext({URL,Date,document,Event,HTMLInputElement:Input,location:new URL(url),crypto:{randomUUID},addEventListener:(name,fn)=>events[name]=fn});
  vm.runInContext(source('auth-policy.js'),context);vm.runInContext(source('email-verification.js'),context);
  return {document,events,get clicks(){return clicks;},probe:(account='student@example.org')=>context.EkoolEmailVerification.probe(account),submit:c=>context.EkoolEmailVerification.submit({account:'student@example.org',code:'123456',...c}),context};
}
test('exact eKool email form allows one challenge-bound code submission',async()=>{const p=page(),c=p.probe();assert.equal(c.status,'email_verification_required');assert.equal((await p.submit(c)).status,'recovering');assert.equal(p.clicks,1);assert.equal(p.document.querySelector('input').value,'123456');assert.equal((await p.submit(c)).status,'interaction_required');assert.equal(p.clicks,1);});
test('six separate OTP inputs receive one digit each and an initially disabled confirm button can become enabled',async()=>{
  const p=page({body:html.replace('<input name="code" autocomplete="one-time-code" type="text">',Array.from({length:6},()=>'<input type="text" autocomplete="one-time-code" maxlength="1">').join(''))}),button=p.document.querySelector('button');button.disabled=true;
  p.document.querySelectorAll('input')[5].addEventListener('input',()=>{button.disabled=false;});
  const c=p.probe();assert.equal(c.status,'email_verification_required');assert.equal((await p.submit(c)).status,'recovering');assert.equal(Array.from(p.document.querySelectorAll('input')).map(e=>e.value).join(''),'123456');assert.equal(p.clicks,1);
});
test('wrong host, account, recovery flow, password, multiple submit buttons or filled fields never accept a code',()=>{
  for(const opts of [{url:'https://accounts.google.com/v3/signin/accountchooser'},{url:'https://evil.example/'},{url:'https://login.ekool.eu/#/et/resetPassword'},{body:html.replace('student@example.org','other@example.org')},{body:html.replace('<input','<input type="password"><input')},{body:html.replace('</form>','<button>Verify</button></form>')}])assert.equal(page(opts).probe(),null,JSON.stringify(opts));
  const p=page();p.document.querySelector('input').value='777';assert.equal(p.probe(),null);
});
test('changed page, replaced form, wrong challenge and trusted user activity invalidate pending code',async()=>{
  for(const mutate of [(p)=>p.context.location=new URL('https://evil.example/'),p=>p.document.querySelector('button').remove(),p=>p.events.keydown({isTrusted:true}),p=>p.document.querySelector('input').value='9']){const p=page(),c=p.probe();mutate(p);assert.equal((await p.submit(c)).status,'interaction_required');assert.equal(p.clicks,0);}
  const p=page();p.probe();assert.equal((await p.submit({challenge_id:randomUUID()})).status,'interaction_required');assert.equal(p.clicks,0);
});
