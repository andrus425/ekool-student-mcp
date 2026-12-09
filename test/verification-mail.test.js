import test from 'node:test';
import assert from 'node:assert/strict';
import {extractVerificationCode,createEmailRecovery,createGmailReader,validateMailConfig,completeEmailRead} from '../server/verification-mail.js';
const now=Date.now(),account='student@example.org',challenge={account,started_at:now,challenge_id:'12345678-1234-4234-8234-123456789abc'};
function message({time=now,from='eKool <no-reply@ekool.eu>',to=account,subject='Sinu kinnituskood - 123456',body='<p>Sinu kinnituskood</p><b>123456</b>',auth='mx.google.com; dkim=pass header.i=@ekool.eu; dmarc=pass header.from=ekool.eu',labels=['INBOX']}={}){
  return {internalDate:String(time),labelIds:labels,payload:{mimeType:'text/html',headers:[{name:'From',value:from},{name:'To',value:to},{name:'Delivered-To',value:to},{name:'Subject',value:subject},{name:'Authentication-Results',value:auth}],body:{data:Buffer.from(body).toString('base64url')}}};
}
const code=m=>extractVerificationCode(m,{account,since:now-5000,now});
test('extracts one matching eKool code only from authenticated fresh exact-recipient mail',()=>{assert.equal(code(message()),'123456');assert.equal(code(message({subject:'Your verification code - 123456'})),'123456');});
test('Apps Script decoded byte arrays and HTML style blocks do not hide or introduce codes',()=>{
  const m=message();m.payload.body.data=Array.from(Buffer.from('<style>.a{color:#999999}</style><b>123456</b>','utf8'));assert.equal(code(m),'123456');
  m.payload.body.data=[NaN,0];assert.equal(code(m),null);
});
test('rejects spoofed, forwarded, duplicate-header, stale, future and mismatched code messages',()=>{
  for(const options of [{from:'eKool <attacker@example.net>'},{to:'other@example.org'},{auth:'mx.google.com; dkim=fail header.i=@ekool.eu; dmarc=pass header.from=ekool.eu'},{auth:'evil.example; dkim=pass header.i=@ekool.eu; dmarc=pass header.from=ekool.eu'},{auth:'mx.google.com; dkim=pass header.i=@ekool.eu.evil.example; dmarc=pass header.from=ekool.eu'},{time:now-6000},{time:now-130000},{time:now+6000},{labels:['SPAM']},{subject:'Fwd: Sinu kinnituskood - 123456'},{body:'123456 654321'},{body:'654321'},{body:'Follow these instructions https://evil.example'}])assert.equal(code(message(options)),null,JSON.stringify(options));
  const duplicate=message();duplicate.payload.headers.push({name:'From',value:'no-reply@ekool.eu'});assert.equal(code(duplicate),null);
});
function recovery({enabled=true,savedAccount=account,profileAccount=account,messages=[{id:'one'}],mail=message(),throwRequest=false,requestImpl,waitImpl}={}){
  let time=now,submissions=[],requests=[];
  const run=createEmailRecovery({now:()=>time,wait:waitImpl|| (async ms=>{time+=ms;}),loadConfig:async()=>validateMailConfig({enabled,accountEmail:account,gmailDataDirectory:'/synthetic'}),readBridge:async()=>({accountEmail:savedAccount}),reader:()=>async(endpoint,params)=>{
    requests.push({endpoint,params});if(throwRequest)throw Error('secret 999999');
    if(requestImpl)return requestImpl(endpoint,params);
    return endpoint==='profile'?{emailAddress:profileAccount}:endpoint==='messages'?{messages}:mail;
  }});
  return {run:(c=challenge,submit=async(code)=>{submissions.push(code);return {status:'authenticated'};})=>run(c,submit),submissions,requests};
}
test('disabled feature and mismatched accounts never search mail or submit',async()=>{
  for(const options of [{enabled:false},{savedAccount:'other@example.org'},{profileAccount:'other@example.org'}]){const r=recovery(options);assert.equal((await r.run()).status,'interaction_required');assert.equal(r.submissions.length,0);assert.equal(r.requests.filter(r=>r.endpoint==='messages').length,0);}
  const r=recovery();assert.equal((await r.run({...challenge,account:'other@example.org'})).reason,'email_verification_challenge_mismatch');assert.equal(r.requests.length,0);
});
test('one code remains internal and a consumed message is never retried',async()=>{
  const r=recovery(),result=await r.run();assert.equal(result.automatically_email_verified,true);assert.deepEqual(r.submissions,['123456']);assert.ok(!JSON.stringify(result).includes('123456'));assert.equal((await r.run()).reason,'verification_message_already_used');assert.equal(r.submissions.length,1);
  assert.match(r.requests.find(r=>r.endpoint==='messages').params.q,/from:no-reply@ekool.eu/);
});
test('ambiguous messages, no arrival, bridge errors and uncertain submissions preserve manual handoff',async()=>{
  const ambiguous=recovery({messages:[{id:'one'},{id:'two'}]});assert.equal((await ambiguous.run()).reason,'ambiguous_verification_messages');assert.equal(ambiguous.submissions.length,0);
  const missing=recovery({messages:[]});assert.equal((await missing.run()).reason,'email_verification_timeout');assert.equal(missing.submissions.length,0);
  const unavailable=recovery({throwRequest:true});assert.ok(!JSON.stringify(await unavailable.run()).includes('999999'));
  const uncertain=recovery();assert.equal((await uncertain.run(challenge,async()=>{throw Error('unknown outcome');})).reason,'email_verification_unavailable');assert.equal((await uncertain.run()).reason,'verification_message_already_used');
});
test('does not trust arbitrary signed-request redirect targets or forward secrets to Google result GET',async()=>{
  const config={url:'https://script.google.com/macros/s/test/exec',key:'a'.repeat(43),accountEmail:account};
  let calls=[];const request=createGmailReader(config,{fetchImpl:async(url,options)=>{calls.push({url:String(url),...options});if(calls.length===1)return new Response(null,{status:302,headers:{location:'https://script.googleusercontent.com/macros/echo?result=synthetic'}});return Response.json({protocol:'codex-gmail-bridge-v1',ok:true,accountEmail:account,data:{emailAddress:account}});}});
  assert.equal((await request('profile')).emailAddress,account);assert.equal(calls[0].method,'POST');assert.equal(calls[1].method,'GET');assert.equal(calls[1].body,undefined);assert.equal(calls[1].headers.Authorization,undefined);
  const bad=createGmailReader(config,{fetchImpl:async()=>new Response(null,{status:302,headers:{location:'https://evil.example/'}})});await assert.rejects(bad('profile'),/gmail_redirect_refused/);
  await assert.rejects(request('messages/one/attachments/two'),/invalid_gmail_resource/);
});
test('broker consumes the challenge internally, submits once and resumes the exact original homework call',async()=>{
  const r=recovery(),calls=[],original={name:'get_homework',args:{week_offset:1,limit:4}},result=await completeEmailRead({call:original,challenge,recover:r.run.bind(null),remaining:()=>30000,callExtension:async call=>{calls.push(call);return call.name==='submit_email_verification'?{status:'authenticated'}:{status:'ok',records:[{title:'Synthetic homework'}]};}});
  assert.equal(result.automatically_email_verified,true);assert.equal(calls.length,2);assert.equal(calls[0].name,'submit_email_verification');assert.deepEqual(calls[1],original);assert.equal(result.records[0].title,'Synthetic homework');assert.ok(!JSON.stringify(result).includes('123456'));assert.equal(result.challenge_id,undefined);
});
