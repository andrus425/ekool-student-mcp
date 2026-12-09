import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import settings,{dataDir} from './settings.js';
import {join} from 'node:path';
import {downloadAttachment} from './attachment-download.js';
import {materializeAttachment,extractFile} from './attachment-reader.js';
import {createBrowserWake} from './browser.js';
import {createManagedReader} from './managed-reader.js';
import {createEmailRecovery,completeEmailRead} from './verification-mail.js';
const recoverEmail=createEmailRecovery({directory:dataDir});
let socket,capabilities=[];
const pending = new Map();
let nextId = 0;
const connected=()=>socket?.readyState===1;
function callExtension(call,timeout=45000){
  if(!connected())return Promise.resolve({status:'extension_required',message:'The paired browser extension is disconnected.'});
  return new Promise(resolve=>{
    const id=++nextId;
    const timer=setTimeout(()=>{pending.delete(id);resolve({status:'timeout',message:'The browser did not respond. Check the eKool tab and retry.'});},Math.min(timeout,45000));
    pending.set(id,value=>{clearTimeout(timer);resolve(value);});
    try{socket.send(JSON.stringify({id,...call}));}catch{pending.get(id)?.({status:'browser_disconnected'});pending.delete(id);}
  });
}
const wake=createBrowserWake({connected,enabled:process.env.EKOOL_MCP_AUTO_LAUNCH!=='0'});
const attachmentTools=['list_homework_attachments','get_homework_attachment'];
async function readCall(call,timeout){
  if(attachmentTools.includes(call.name) && !capabilities.includes('homework_attachments_v1'))return {status:'extension_update_required',message:'Reload eKool Student MCP on brave://extensions, then reload the eKool tab. Pairing and permissions are unchanged.'};
  const deadline=Date.now()+Math.min(timeout||45000,45000);
  let result=await callExtension(call,timeout);
  if(result?.status==='email_verification_required'){
    if(!capabilities.includes('email_verification_v1'))return {status:'interaction_required',reason:'email_verification_extension_update_required',message:'Reload the eKool extension and tab to enable optional email verification.'};
    result=await completeEmailRead({call,challenge:result,recover:recoverEmail,callExtension,remaining:()=>Math.max(0,deadline-Date.now()-1000)});
  }
  if(call.name!=='get_homework_attachment' || result?.status!=='ok')return result;
  const downloaded=await downloadAttachment(result.file,{timeout:Math.max(1,deadline-Date.now()-1000)});
  return materializeAttachment(downloaded,call.args,{directory:join(dataDir,'attachments'),extract:(path,kind,args)=>extractFile(path,kind,args,Math.max(1,Math.min(15000,deadline-Date.now()-500)))});
}
const managedRead=createManagedReader({wake,call:readCall,connected,supportsCleanup:()=>capabilities.includes('browser_cleanup_v1')});
const authorized = value => {
  const a = Buffer.from(value || ''), b = Buffer.from(settings.token);
  return a.length === b.length && timingSafeEqual(a, b);
};
const server = http.createServer(async (req, res) => {
  const send = (code, value) => {res.writeHead(code, {'Content-Type':'application/json'}); res.end(JSON.stringify(value));};
  if (req.headers.host !== `127.0.0.1:${settings.port}` || req.headers.origin || !authorized(req.headers.authorization?.replace(/^Bearer /,''))) return send(403,{error:'Forbidden'});
  if (req.url === '/status' && req.method === 'GET') return send(200,{extension_connected:connected(),bridge_version:6,bridge_sessions:1,bridge_email_verification:1,browser_session:managedRead.status(),bridge_attachments:true,extension_attachments:capabilities.includes('homework_attachments_v1'),extension_cleanup:capabilities.includes('browser_cleanup_v1'),extension_email_verification:capabilities.includes('email_verification_v1')});
  if (!['/call','/read'].includes(req.url) || req.method !== 'POST') return send(404,{error:'Not found'});
  let body = '';
  try {
    for await (const chunk of req) {body += chunk; if (body.length > 10000) throw Error('Request too large');}
    const call = JSON.parse(body);
    if(call.client_id!==undefined && (typeof call.client_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(call.client_id)))return send(400,{error:'Invalid MCP connection ID'});
    if(call.name==='finish_session'){
      if(call.args && (typeof call.args!=='object' || Object.keys(call.args).length))return send(400,{error:'finish_session takes no arguments'});
      return send(200,await managedRead.finish({client_id:call.client_id||'legacy'}));
    }
    if (!['get_homework','get_grades','list_teacher_messages','get_message','get_session_status',...attachmentTools].includes(call.name)) return send(400,{error:'Unknown tool'});
    if(attachmentTools.includes(call.name)){
      const a=call.args;
      if(!a || typeof a.task_id!=='string' || !/^\d{1,30}$/.test(a.task_id) || ('source' in a && !['teacher','student','all'].includes(a.source)) || ('week_offset' in a && (!Number.isInteger(a.week_offset) || Math.abs(a.week_offset)>12)) || ('future' in a && typeof a.future!=='boolean') || ('render_pages' in a && typeof a.render_pages!=='boolean') || Object.keys(a).some(k=>!['task_id','attachment_id','source','week_offset','future','max_chars','text_offset','page_start','page_count','render_pages'].includes(k)))return send(400,{error:'Invalid attachment selection'});
      for(const [key,min,max] of [['max_chars',1,60000],['text_offset',0,1000000],['page_start',1,10000],['page_count',1,10]])if(key in a && (!Number.isInteger(a[key]) || a[key]<min || a[key]>max))return send(400,{error:'Invalid attachment range'});
      if(call.name==='get_homework_attachment' && !/^(teacher|student)_[a-f0-9]{24}$/.test(a.attachment_id))return send(400,{error:'Invalid attachment ID'});
    }
    return send(200,await managedRead({name:call.name,args:call.args||{},client_id:call.client_id||'legacy'}));
  } catch(e) {if(e.code==='school_browser_busy')send(200,{status:'school_browser_busy',message:e.message});else send(400,{error:'Invalid request'});}
});
const wss = new WebSocketServer({noServer:true,maxPayload:2*1024*1024});
server.on('upgrade',(req,socketHead,head)=>{
  if (req.url !== '/bridge' || req.headers.host !== `127.0.0.1:${settings.port}` || !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || '')) return socketHead.destroy();
  wss.handleUpgrade(req,socketHead,head,ws=>{
    ws.on('error',()=>ws.close());
    let authenticated = false;
    const timer=setTimeout(()=>ws.close(),3000);
    ws.on('message',raw=>{
      let message; try {message=JSON.parse(raw.toString());}catch{return ws.close();}
      if (!authenticated) {
        if (!authorized(message.token)) return ws.close();
        if (socket?.readyState===1) {ws.close(1008,'Another browser is already paired');return;}
        clearTimeout(timer); authenticated=true; socket=ws;capabilities=Array.isArray(message.capabilities)?message.capabilities.filter(c=>['browser_cleanup_v1','homework_attachments_v1','email_verification_v1'].includes(c)):[]; ws.send(JSON.stringify({paired:true}));return;
      }
      const resolve=pending.get(message.id);
      if(resolve){pending.delete(message.id);resolve(message.result);}
    });
    ws.on('close',()=>{clearTimeout(timer);if(socket===ws){socket=undefined;capabilities=[]; for(const resolve of pending.values()) resolve({status:'browser_disconnected'});pending.clear();}});
  });
});
server.on('error',e=>{if(e.code==='EADDRINUSE') process.exit(0); console.error(e.message);process.exit(1);});
server.listen(settings.port,'127.0.0.1');
