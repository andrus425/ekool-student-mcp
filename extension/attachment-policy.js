export const MAX_ATTACHMENT_BYTES=10*1024*1024;
// Current eKool homework files are cloud objects, not arbitrary web links.
// Keep this exact in both the browser selector and the cookie-free downloader.
export function attachmentUrl(value){
  try{
    const url=new URL(value);
    if(url.origin!=='https://files.ekool.eu' || url.username || url.password || url.hash || !/^\/(attachments|todos)\/[^/]+$/.test(url.pathname))return null;
    return url.href;
  }catch{return null;}
}
export function previewFileUrl(href,base){
  try{
    const preview=new URL(href,base);
    if(preview.origin!=='https://family.ekool.eu' || preview.pathname!=='/file_preview.html')return null;
    return attachmentUrl(preview.searchParams.get('src'));
  }catch{return null;}
}
