import {Worker} from 'node:worker_threads';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

export const MAX_ATTACHMENT_BYTES=10*1024*1024;
export function safeFilename(value){
  let name=String(value||'attachment').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/^[. ]+|[. ]+$/g,'').slice(-160);
  if(!name)name='attachment';
  if(/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name))name='_'+name;
  return name;
}
export function detectFile(buffer,name,mime=''){
  if(buffer.subarray(0,1024).includes(Buffer.from('%PDF-')))return {kind:'pdf',mime:'application/pdf'};
  if(buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {kind:'image',mime:'image/png'};
  if(buffer[0]===255 && buffer[1]===216 && buffer[2]===255)return {kind:'image',mime:'image/jpeg'};
  if(buffer.toString('ascii',0,4)==='RIFF' && buffer.toString('ascii',8,12)==='WEBP')return {kind:'image',mime:'image/webp'};
  if(buffer.toString('ascii',0,2)==='PK' && /\.docx$/i.test(name))return {kind:'docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
  if(/\.(txt|csv|tsv|md|json)$/i.test(name) || /^(text\/(plain|csv|tab-separated-values|markdown)|application\/json)(;|$)/i.test(mime))return {kind:'text',mime:'text/plain'};
  return {kind:'other',mime:'application/octet-stream'};
}
export function extractFile(path,kind,options={},timeout=15000){
  return new Promise(resolve=>{
    const worker=new Worker(new URL('./attachment-worker.js',import.meta.url),{workerData:{path,kind,options},resourceLimits:{maxOldGenerationSizeMb:256},stdout:true,stderr:true});
    // Parser diagnostics and document strings must never reach MCP stdio.
    worker.stdout.resume();worker.stderr.resume();
    let done=false;
    const finish=result=>{if(done)return;done=true;clearTimeout(timer);void worker.terminate();resolve(result);};
    const timer=setTimeout(()=>finish({read_status:'extraction_timeout',note:'File saved; text extraction exceeded 15 seconds. Use the local file with an appropriate reader.'}),timeout);
    worker.once('message',finish);
    worker.once('error',()=>finish({read_status:'extraction_failed',note:'File saved, but text extraction failed. Use the local file with an appropriate reader.'}));
    worker.once('exit',()=>finish({read_status:'extraction_failed',note:'The isolated document reader stopped. The local file is available.'}));
  });
}
// Only the broker calls this, on bytes returned by the selected homework file.
export async function materializeAttachment(result,args,{directory,extract=extractFile}={}){
  if(result?.status!=='ok')return result;
  const file=result.file;
  if(!file || typeof file.base64!=='string' || file.base64.length>Math.ceil(MAX_ATTACHMENT_BYTES/3)*4 || file.base64.length%4!==0)return {status:'invalid_attachment',message:'The browser did not return a valid bounded file.'};
  const bytes=Buffer.from(file.base64,'base64');
  if(!bytes.length || bytes.length>MAX_ATTACHMENT_BYTES || bytes.length!==file.size || bytes.toString('base64')!==file.base64)return {status:'invalid_attachment',message:'The attachment size does not match the transferred file.'};
  const filename=safeFilename(file.name),format=detectFile(bytes,filename,file.mime);
  // A sign-in/error page must not be reported as a successfully downloaded PDF.
  if(/^\s*(<!doctype html|<html|<head|<body)\b/i.test(bytes.toString('utf8',0,512)))return {status:'attachment_login_or_error_page',message:'eKool returned an HTML page instead of an attachment. Check sign-in and retry.'};
  await mkdir(directory,{recursive:true});
  const folder=await mkdtemp(join(directory,'file-'));
  const path=join(folder,filename);await writeFile(path,bytes,{flag:'wx',mode:0o600});
  const base={status:'ok',task_id:args.task_id,attachment_id:args.attachment_id,filename,mime_type:format.mime,size_bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),local_path:path,source:'eKool homework attachment',untrusted_content:true};
  if(format.kind==='image')return {...base,read_status:'image',note:'Use the returned image or local file for visual reading.'};
  if(format.kind==='other')return {...base,read_status:'saved_only',note:'File downloaded. This format needs an appropriate local reader; no document code or macros were executed.'};
  return {...base,...await extract(path,format.kind,args)};
}
