import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
const source=readFileSync(new URL('../gmail-bridge/Code.gs',import.meta.url),'utf8');
const account='student@example.org',key='a'.repeat(96),time=Date.now();
function bridge(){
  const properties=new Map([['BRIDGE_OWNER',account],['BRIDGE_KEY',key]]),cache=new Map(),reads=[];
  const context=vm.createContext({Date,console,PropertiesService:{getScriptProperties:()=>({getProperty:k=>properties.get(k),setProperty:(k,v)=>properties.set(k,v)})},Session:{getActiveUser:()=>({getEmail:()=>account})},ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({setMimeType:()=>JSON.parse(text)})},HtmlService:{createHtmlOutput:html=>html},ScriptApp:{getService:()=>({getUrl:()=> 'https://script.google.com/macros/s/test/exec'})},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})},Utilities:{Charset:{UTF_8:'utf8'},computeHmacSha256Signature:(text,k)=>Array.from(createHmac('sha256',k).update(text).digest()),newBlob:bytes=>({getDataAsString:()=>Buffer.from(bytes).toString('utf8'),getBytes:()=>Buffer.from(bytes)}),base64DecodeWebSafe:text=>Buffer.from(text,'base64url'),base64Encode:bytes=>Buffer.from(bytes).toString('base64')},Gmail:{Users:{getProfile:()=>{reads.push('profile');return {emailAddress:account};},Messages:{list:(_,params)=>{reads.push('messages');return {messages:[]};},get:()=>({internalDate:String(Date.now()),payload:{headers:[{name:'From',value:'eKool <no-reply@ekool.eu>'},{name:'To',value:account},{name:'Subject',value:'Sinu kinnituskood - 123456'}]}})}}}});
  vm.runInContext(source,context);let sequence=0;
  return {context,reads,call:(endpoint,params={},overrides={})=>{
    const timestamp=String(time),nonce=String(++sequence).padStart(32,'a'),payload=Buffer.from(JSON.stringify({endpoint,params})).toString('base64url'),signature=createHmac('sha256',key).update(`${timestamp}\n${nonce}\n${payload}`).digest('hex');
    return context.doPost({postData:{contents:JSON.stringify({version:1,timestamp,nonce,payload,signature,...overrides})}});
  }};
}
test('optional standalone bridge requires signed requests and refuses unsupported resources and broad mail searches',()=>{
  const b=bridge();assert.equal(b.call('profile').ok,true);assert.equal(b.call('profile',{}, {signature:'b'.repeat(64)}).ok,false);assert.equal(b.call('labels').ok,false);assert.equal(b.call('messages',{q:'in:anywhere',maxResults:6,includeSpamTrash:false}).ok,false);assert.deepEqual(b.reads,['profile']);
  assert.equal(b.call('messages',{q:`from:no-reply@ekool.eu to:${account} after:${Math.floor(time/1000)-5} -in:spam -in:trash`,maxResults:6,includeSpamTrash:false}).ok,true);
  assert.equal(b.call('messages',{q:`from:no-reply@ekool.eu to:${account} after:${Math.floor(time/1000)-500} -in:spam -in:trash`,maxResults:6,includeSpamTrash:false}).ok,false);
});
test('standalone bridge refuses replay and setup secrets are available only to the signed-in owner',()=>{
  const b=bridge(),overrides={nonce:'z'.repeat(32)},timestamp=String(time),payload=Buffer.from(JSON.stringify({endpoint:'profile',params:{}})).toString('base64url');overrides.signature=createHmac('sha256',key).update(`${timestamp}\n${overrides.nonce}\n${payload}`).digest('hex');
  assert.equal(b.call('profile',{},overrides).ok,true);assert.equal(b.call('profile',{},overrides).ok,false);
  const publicStatus=b.context.doGet({parameter:{}});assert.ok(!JSON.stringify(publicStatus).includes(key));
  b.context.Session.getActiveUser=()=>({getEmail:()=> 'other@example.org'});assert.match(b.context.doGet({parameter:{setup:'1'}}),/owner sign-in required/);
});
