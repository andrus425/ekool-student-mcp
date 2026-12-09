import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createHmac,randomBytes} from 'node:crypto';

const PROTOCOL='codex-gmail-bridge-v1';
const email=/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
export function validateMailConfig(value){
  if(value?.enabled!==true)return {enabled:false};
  if(!email.test(value.accountEmail||'') || typeof value.gmailDataDirectory!=='string' || !value.gmailDataDirectory)throw Error('invalid_email_verification_config');
  return {enabled:true,accountEmail:value.accountEmail.toLowerCase(),gmailDataDirectory:value.gmailDataDirectory};
}
export async function loadMailConfig(directory){
  try{return validateMailConfig(JSON.parse(await readFile(join(directory,'email-verification.json'),'utf8')));}
  catch(e){if(e.code==='ENOENT')return {enabled:false};throw Error('email_verification_configuration_error');}
}
export async function readGmailBridge(directory){
  let bytes=await readFile(join(directory,process.platform==='win32'?'bridge.dpapi':'bridge.json'));
  if(bytes.length>65536)throw Error('invalid_gmail_bridge');
  if(process.platform==='win32')bytes=await new Promise((resolve,reject)=>{
    const script='Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $b=[Convert]::FromBase64String($v); $r=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))';
    const child=spawn(join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    let output='';const timer=setTimeout(()=>{child.kill();reject(Error('gmail_credentials_unavailable'));},5000);
    child.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk;if(output.length>100000)child.kill();});
    child.on('error',()=>{clearTimeout(timer);reject(Error('gmail_credentials_unavailable'));});
    child.on('close',code=>{clearTimeout(timer);code===0?resolve(Buffer.from(output.trim(),'base64')):reject(Error('gmail_credentials_unavailable'));});
    child.stdin.on('error',()=>{});child.stdin.end(bytes.toString('base64'));
  });
  return validateGmailBridge(JSON.parse(bytes.toString('utf8')));
}
export function validateGmailBridge(saved){
  let url;
  try{url=new URL(saved.url);}catch{throw Error('invalid_gmail_bridge');}
  if(saved.protocol!==PROTOCOL || !email.test(saved.accountEmail||'') || !/^[A-Za-z0-9_-]{43,128}$/.test(saved.key||'') || url.protocol!=='https:' || url.hostname!=='script.google.com' || url.port || url.username || url.password || url.search || url.hash || !/^\/(?:a\/macros\/[a-zA-Z0-9.-]+\/s|macros\/s)\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname))throw Error('invalid_gmail_bridge');
  return {protocol:PROTOCOL,url:url.href,key:saved.key,accountEmail:saved.accountEmail.toLowerCase()};
}
async function boundedJSON(response){
  const chunks=[];let size=0;
  if(!response.body)throw Error('gmail_unavailable');
  for await(const chunk of response.body){size+=chunk.length;if(size>512000)throw Error('gmail_response_too_large');chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function createGmailReader(config,{fetchImpl=fetch,now=Date.now}={}){
  return async function request(endpoint,params={},signal=AbortSignal.timeout(10000)){
    if(!/^(profile|messages|messages\/[A-Za-z0-9_-]{1,128})$/.test(endpoint))throw Error('invalid_gmail_resource');
    const timestamp=String(now()),nonce=randomBytes(24).toString('base64url'),payload=Buffer.from(JSON.stringify({endpoint,params})).toString('base64url');
    const signature=createHmac('sha256',config.key).update(`${timestamp}\n${nonce}\n${payload}`).digest('hex');
    let response=await fetchImpl(config.url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({version:1,timestamp,nonce,payload,signature}),redirect:'manual',credentials:'omit',signal});
    for(let n=0;[301,302,303,307,308].includes(response.status);n++){
      const location=response.headers.get('location');await response.body?.cancel();let next;
      try{next=new URL(location,config.url);}catch{throw Error('gmail_redirect_refused');}
      if(n>=2 || ![301,302,303].includes(response.status) || next.protocol!=='https:' || next.hostname!=='script.googleusercontent.com' || next.port || next.username || next.password)throw Error('gmail_redirect_refused');
      response=await fetchImpl(next,{method:'GET',headers:{Accept:'application/json'},redirect:'manual',credentials:'omit',signal});
    }
    if(!response.ok || !response.headers.get('content-type')?.includes('application/json')){await response.body?.cancel();throw Error('gmail_unavailable');}
    const result=await boundedJSON(response);
    if(result.protocol!==PROTOCOL || result.ok!==true || result.accountEmail?.toLowerCase()!==config.accountEmail)throw Error('gmail_account_or_bridge_mismatch');
    return result.data;
  };
}
function address(value){return /^\s*(?:[^<>\r\n]*<)?([a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,})>?\s*$/i.exec(value||'')?.[1]?.toLowerCase();}
// Operate on raw Gmail headers: the first Authentication-Results is Google's
// receiving result. A sender's display name alone never authorizes a code.
export function extractVerificationCode(message,{account,since,now=Date.now()}){
  const headers=message?.payload?.headers||[],values=name=>headers.filter(h=>h.name?.toLowerCase()===name).map(h=>h.value);
  const single=name=>{const v=values(name);return v.length===1?v[0]:'';};
  const received=Number(message?.internalDate);
  if(!Number.isFinite(received) || received<since || received<now-120000 || received>now+5000 || (message.labelIds||[]).some(l=>['SPAM','TRASH','SENT','DRAFT'].includes(l)))return null;
  if(address(single('from'))!=='no-reply@ekool.eu' || address(single('to'))!==account.toLowerCase() || values('delivered-to')[0]?.toLowerCase()!==account.toLowerCase())return null;
  const auth=values('authentication-results')[0]||'';
  if(!/^\s*mx\.google\.com\s*;/i.test(auth) || !/\bdkim=pass\b[^;]*\bheader\.(?:i=@|d=)ekool\.eu(?=[\s;]|$)/i.test(auth) || !/\bdmarc=pass\b[^;]*\bheader\.from=ekool\.eu(?=[\s;]|$)/i.test(auth))return null;
  const subject=single('subject').trim();
  const match=/^(?:Sinu kinnituskood|Your verification code|Your confirmation code|Ваш код подтверждения)\s*[-–:]\s*(\d{6})\s*$/iu.exec(subject);
  if(!match)return null;
  const texts=[];function walk(part){
    if(!part || part.filename)return;
    const data=part.body?.data;
    // Apps Script's advanced Gmail service serializes decoded byte arrays;
    // direct Gmail API responses use a base64url string.
    if(['text/plain','text/html'].includes(part.mimeType) && data?.length<200000 && (typeof data==='string' || Array.isArray(data) && data.every(v=>Number.isInteger(v) && v>=-128 && v<=255)))texts.push(Buffer.from(data,'base64url').toString('utf8').replace(/<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>/gi,' ').replace(/<[^>]*>/g,' '));
    for(const child of part.parts||[])walk(child);
  }walk(message.payload);
  const codes=new Set((texts.join(' ').match(/(?<!\d)\d{6}(?!\d)/g)||[]));
  return codes.size===1 && codes.has(match[1])?match[1]:null;
}
// Only called inside a paired browser read, never exposed as an MCP mail/code tool.
export function createEmailRecovery({directory,loadConfig=()=>loadMailConfig(directory),readBridge=readGmailBridge,reader=createGmailReader,now=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  const used=new Map();
  return async function recover(challenge,submit,{timeout=30000}={}){
    const fail=reason=>({status:'interaction_required',reason,message:'Email verification needs your attention in Brave. No code or email content is included in this response.'});
    const deadline=now()+Math.min(30000,Math.max(1,timeout));
    try{
      const config=await loadConfig();if(!config.enabled)return fail('email_verification_not_enabled');
      if(!challenge || challenge.account?.toLowerCase()!==config.accountEmail || !/^[0-9a-f-]{36}$/.test(challenge.challenge_id||'') || !Number.isFinite(challenge.started_at) || challenge.started_at>now() || challenge.started_at<now()-60000)return fail('email_verification_challenge_mismatch');
      const saved=await readBridge(config.gmailDataDirectory);
      if(saved.accountEmail!==config.accountEmail)return fail('gmail_account_mismatch');
      const request=reader(saved);
      const signal=()=>AbortSignal.timeout(Math.max(1,Math.min(10000,deadline-now())));
      const profile=await request('profile',{},signal());
      if(profile.emailAddress?.toLowerCase()!==config.accountEmail)return fail('gmail_account_mismatch');
      for(const [id,expires] of used)if(expires<now())used.delete(id);
      const since=challenge.started_at-5000;
      while(now()<deadline-1000){
        const page=await request('messages',{q:`from:no-reply@ekool.eu to:${config.accountEmail} after:${Math.floor(since/1000)} -in:spam -in:trash`,maxResults:6,includeSpamTrash:false},signal());
        if(page.nextPageToken || (page.messages||[]).length>5)return fail('ambiguous_verification_messages');
        const candidates=[];
        for(const item of page.messages||[]){
          if(!/^[A-Za-z0-9_-]{1,128}$/.test(item.id||'') || now()>=deadline-1000)return fail('email_verification_timeout');
          const message=await request(`messages/${item.id}`,{format:'full'},signal());
          const code=extractVerificationCode(message,{account:config.accountEmail,since,now:now()});
          if(code)candidates.push({id:item.id,code});
        }
        if(candidates.length>1)return fail('ambiguous_verification_messages');
        if(candidates.length===1){
          const selected=candidates[0];if(used.has(selected.id))return fail('verification_message_already_used');
          used.set(selected.id,now()+180000); // Consume before submission, including unknown outcomes.
          if(now()>=deadline)return fail('email_verification_timeout');
          const result=await submit(selected.code,Math.max(1,deadline-now()));
          return result?.status==='authenticated' || result?.status==='ok'?{...result,automatically_email_verified:true}:fail(result?.reason||'email_verification_not_completed');
        }
        if(now()+2000>=deadline)break;
        await wait(2000);
      }
      return fail('email_verification_timeout');
    }catch{return fail('email_verification_unavailable');}
  };
}

export async function completeEmailRead({call,challenge,recover,callExtension,remaining}){
  const verified=await recover(challenge,(code,budget)=>callExtension({name:'submit_email_verification',args:{account:challenge.account,challenge_id:challenge.challenge_id,code}},Math.min(12000,budget)),{timeout:remaining()});
  if(verified.status!=='authenticated')return verified;
  if(call.name==='get_session_status')return verified;
  if(remaining()<1)return {status:'interaction_required',reason:'email_verification_read_timeout',message:'Email verification completed, but the original read timed out. Retry the eKool read.'};
  const result=await callExtension(call,remaining());
  if(result?.status==='email_verification_required')return {status:'interaction_required',reason:'email_verification_repeated',message:'eKool requested another verification. Complete sign-in in Brave.'};
  return {...result,automatically_email_verified:true};
}
