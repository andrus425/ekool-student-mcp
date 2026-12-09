/* Optional standalone eKool email-verification bridge. Runs as the mailbox owner.
 * A previously configured codex-gmail-bridge-v1 deployment also works; do not
 * replace an existing Gmail/Classroom deployment with this narrower script.
 */
var EXPECTED_ACCOUNT = 'student@example.org'; // Change before deployment.
var PROTOCOL = 'codex-gmail-bridge-v1';

function initializeBridge() {
  var owner = String(Gmail.Users.getProfile('me').emailAddress).toLowerCase();
  if (owner !== EXPECTED_ACCOUNT.toLowerCase() || owner === 'student@example.org') throw new Error('Configure and use your intended mailbox.');
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('BRIDGE_KEY')) p.setProperty('BRIDGE_KEY', (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  p.setProperty('BRIDGE_OWNER', owner);
  console.log('Initialized. Deploy as owner, then open the deployment with ?setup=1. No key was logged.');
}
function json_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function fail_() { return json_({protocol:PROTOCOL,ok:false,error:'UNAUTHORIZED'}); }
function doGet(e) {
  var p = PropertiesService.getScriptProperties(), owner = p.getProperty('BRIDGE_OWNER');
  if (!e || !e.parameter || e.parameter.setup !== '1') return json_({protocol:PROTOCOL,ready:Boolean(owner),mode:'read-only-verification'});
  if (!owner || String(Session.getActiveUser().getEmail()).toLowerCase() !== owner || owner !== EXPECTED_ACCOUNT.toLowerCase()) return HtmlService.createHtmlOutput('<h1>Mailbox owner sign-in required</h1>');
  var config = {protocol:PROTOCOL,url:ScriptApp.getService().getUrl(),key:p.getProperty('BRIDGE_KEY'),accountEmail:owner};
  var encoded = Utilities.base64Encode(Utilities.newBlob(JSON.stringify(config)).getBytes());
  return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><h1>eKool verification email bridge</h1><p>The downloaded file contains a private signing key. Import locally, then delete the downloaded copy. Never post it in chat or Git.</p><button id="download">Download connection file</button><script>document.getElementById("download").onclick=function(){var bytes=Uint8Array.from(atob("' + encoded + '"),function(c){return c.charCodeAt(0)});var url=URL.createObjectURL(new Blob([bytes],{type:"application/json"}));var a=document.createElement("a");a.href=url;a.download="ekool-gmail-connection.json";a.click();setTimeout(function(){URL.revokeObjectURL(url)},10000)};</script>');
}
function equal_(a,b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var diff = 0; for (var i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i); return diff === 0;
}
function doPost(e) {
  try {
    var p=PropertiesService.getScriptProperties(), owner=p.getProperty('BRIDGE_OWNER'), key=p.getProperty('BRIDGE_KEY');
    if (!owner || !key || owner !== EXPECTED_ACCOUNT.toLowerCase() || !e || !e.postData || e.postData.contents.length>24000) return fail_();
    var r=JSON.parse(e.postData.contents);
    if (r.version!==1 || !/^\d{13}$/.test(r.timestamp||'') || Math.abs(Date.now()-Number(r.timestamp))>90000 || !/^[A-Za-z0-9_-]{32}$/.test(r.nonce||'') || !/^[A-Za-z0-9_-]+$/.test(r.payload||'') || !/^[a-f0-9]{64}$/.test(r.signature||'')) return fail_();
    var expected=Utilities.computeHmacSha256Signature(r.timestamp+'\n'+r.nonce+'\n'+r.payload,key,Utilities.Charset.UTF_8).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2)}).join('');
    if (!equal_(expected,r.signature)) return fail_();
    var lock=LockService.getScriptLock(); if(!lock.tryLock(3000))return fail_();
    try {var cache=CacheService.getScriptCache();if(cache.get(r.nonce))return fail_();cache.put(r.nonce,'used',190);}finally{lock.releaseLock();}
    var call=JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(r.payload)).getDataAsString('UTF-8')), args=call.params||{}, data;
    if (call.endpoint==='profile' && Object.keys(args).length===0) data=Gmail.Users.getProfile('me');
    else if (call.endpoint==='messages') {
      var prefix='from:no-reply@ekool.eu to:'+owner+' after:';
      if (Object.keys(args).some(function(k){return ['q','maxResults','includeSpamTrash'].indexOf(k)<0}) || typeof args.q!=='string' || args.q.indexOf(prefix)!==0 || !/^\d{10} -in:spam -in:trash$/.test(args.q.slice(prefix.length)) || args.maxResults!==6 || args.includeSpamTrash!==false) return fail_();
      // Only a narrow recent search is supported, regardless of caller parameters.
      var after=Number(args.q.slice(prefix.length).split(' ')[0]);if(after<Date.now()/1000-180 || after>Date.now()/1000+5)return fail_();
      data=Gmail.Users.Messages.list('me',{q:args.q,maxResults:6,includeSpamTrash:false});
    } else if (/^messages\/[A-Za-z0-9_-]{1,128}$/.test(call.endpoint||'') && Object.keys(args).length===1 && args.format==='full') {
      data=Gmail.Users.Messages.get('me',call.endpoint.split('/')[1],{format:'full'});
      var headers=data.payload.headers||[], h=function(name){var m=headers.filter(function(v){return v.name.toLowerCase()===name});return m.length===1?m[0].value:''};
      if (Number(data.internalDate)<Date.now()-180000 || !/^(?:eKool\s*)?<no-reply@ekool\.eu>$|^no-reply@ekool\.eu$/i.test(h('from')) || h('to').toLowerCase()!==owner || !/^(Sinu kinnituskood|Your verification code|Your confirmation code|Ваш код подтверждения)\s*[-–:]\s*\d{6}\s*$/i.test(h('subject'))) return fail_();
    } else return fail_();
    return json_({protocol:PROTOCOL,ok:true,accountEmail:owner,data:data});
  } catch (_) {return fail_();} // Never log/echo keys, request payloads or codes.
}
