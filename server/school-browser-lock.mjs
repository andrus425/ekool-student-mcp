import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
export const schoolBrowserDirectory=path.join(process.env.LOCALAPPDATA||os.homedir(),'CodexSchoolBrowser');
// Shared by the eKool broker and Classroom's hand-in lifecycle. A stale lock
// fails closed rather than risking interruption of an unknown mutation.
export async function acquireSchoolBrowser({directory=schoolBrowserDirectory}={}){
  await fs.mkdir(directory,{recursive:true});
  const filename=path.join(directory,'operation.lock');let handle;
  try{handle=await fs.open(filename,'wx');await handle.writeFile(JSON.stringify({pid:process.pid}));}
  catch(e){
    if(handle){await handle.close();await fs.rm(filename,{force:true});}
    if(e.code==='EEXIST')throw Object.assign(new Error('Another or interrupted school-browser operation holds Brave. No operation was retried. Let the active operation finish; inspect an interrupted operation before clearing its lock.'),{code:'school_browser_busy',possiblySent:false});
    throw e;
  }
  let released=false;
  return async()=>{if(released)return;released=true;await handle.close();await fs.rm(filename,{force:true});};
}
