import {attachmentUrl,MAX_ATTACHMENT_BYTES} from '../extension/attachment-policy.js';

export async function downloadAttachment(file,{fetchImpl=fetch,timeout=15000}={}){
  const url=attachmentUrl(file?.url);
  if(!url)return {status:'unsupported_attachment_source',message:'Only file objects selected from eKool homework on files.ekool.eu are supported.'};
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(15000,timeout)));
  try{
    // No browser cookies, auth headers, referrer, or other credentials leave the browser.
    // Cloud objects in the inspected eKool file-preview flow are retrieved by URL.
    const response=await fetchImpl(url,{redirect:'manual',credentials:'omit',signal:controller.signal,headers:{Accept:'application/octet-stream'}});
    if(response.status>=300 && response.status<400){await response.body?.cancel();return {status:'attachment_redirect_blocked',message:'The eKool file redirected. No redirected URL was fetched.'};}
    if(!response.ok){await response.body?.cancel();return {status:response.status===401 || response.status===403?'attachment_access_denied':'attachment_download_failed',http_status:response.status,message:'The selected eKool file could not be downloaded.'};}
    if(Number(response.headers.get('content-length'))>MAX_ATTACHMENT_BYTES){await response.body?.cancel();return {status:'attachment_too_large',max_bytes:MAX_ATTACHMENT_BYTES};}
    if(!response.body)return {status:'attachment_download_failed',message:'The attachment response was empty.'};
    const chunks=[];let size=0;
    for await(const chunk of response.body){size+=chunk.length;if(size>MAX_ATTACHMENT_BYTES){controller.abort();return {status:'attachment_too_large',max_bytes:MAX_ATTACHMENT_BYTES};}chunks.push(chunk);}
    if(!size)return {status:'attachment_download_failed',message:'The attachment was empty.'};
    return {status:'ok',file:{name:file.name,mime:response.headers.get('content-type')||'',size,base64:Buffer.concat(chunks).toString('base64')}};
  }catch{return {status:controller.signal.aborted?'attachment_download_timeout':'attachment_download_failed',message:'Attachment download did not complete. Retry the selected file.'};}
  finally{clearTimeout(timer);}
}
