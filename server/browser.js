import {readFile, readdir, access} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';

const extensionPath=fileURLToPath(new URL('../extension',import.meta.url));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function isBraveRunning({platform=process.platform,run=promisify(execFile)}={}){
  if(platform!=='win32')return true;
  try{
    const {stdout}=await run('tasklist.exe',['/FI','IMAGENAME eq brave.exe','/FO','CSV','/NH'],{windowsHide:true,timeout:3000});
    return /^"brave\.exe"/im.test(stdout);
  }catch{return true;} // Uncertain ownership must never authorize cleanup.
}
const samePath=(a,b)=>typeof a==='string' && resolve(a).toLowerCase()===resolve(b).toLowerCase();

// Read extension installation metadata only. Never copy browser cookies or tokens.
export async function findBrave({env=process.env,platform=process.platform,read=readFile,list=readdir,exists=access,extension=extensionPath}={}){
  if(platform!=='win32' || !env.LOCALAPPDATA)return null;
  const root=join(env.LOCALAPPDATA,'BraveSoftware','Brave-Browser','User Data');
  let directories;try{directories=await list(root,{withFileTypes:true});}catch{return null;}
  const profiles=[];
  for(const entry of directories){
    if(!entry.isDirectory() || !/^(Default|Profile \d+)$/.test(entry.name))continue;
    let installed=false;
    for(const name of ['Secure Preferences','Preferences']){
      try{
        const prefs=JSON.parse(await read(join(root,entry.name,name),'utf8'));
        installed ||= Object.values(prefs.extensions?.settings||{}).some(e=>samePath(e.path,extension) && e.state!==0);
      }catch{}
    }
    if(installed)profiles.push(entry.name);
  }
  // Never guess a profile when multiple copies of the extension are installed.
  if(profiles.length!==1)return null;
  for(const base of [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean)){
    const executable=join(base,'BraveSoftware','Brave-Browser','Application','brave.exe');
    try{await exists(executable);return {executable,profile:profiles[0]};}catch{}
  }
  return null;
}

export function launchBrave({executable,profile}){
  return new Promise((resolveLaunch,reject)=>{
    // Use the existing profile and its normal startup behavior. The extension
    // reuses an existing eKool tab or opens one after it receives the tool call.
    // This is the interactive browser, not a console helper. Hiding its startup
    // window can leave restored pages suspended and prevent SSO from settling.
    const child=spawn(executable,[`--profile-directory=${profile}`],{detached:true,stdio:'ignore',windowsHide:false});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolveLaunch({isAlive:()=>child.exitCode===null && child.signalCode===null});});
  });
}

export function createBrowserWake({connected,discover=findBrave,launch=launchBrave,running=isBraveRunning,wait=sleep,now=Date.now,timeout=20000,enabled=true}){
  let waking;
  return async()=>{
    if(await connected())return {connected:true,launched:false};
    if(!enabled)return {connected:false,launched:false};
    if(!waking)waking=(async()=>{
      const browser=await discover();
      if(!browser)return {connected:false,launched:false,reason:'paired_profile_not_found'};
      let owned=!(await running()),handle;
      try{handle=await launch(browser);}catch{return {connected:false,launched:false,reason:'browser_launch_failed'};}
      const deadline=now()+timeout;
      do{
        if(await connected())return {connected:true,launched:true,owned:owned && (!handle?.isAlive || handle.isAlive())};
        await wait(250);
      }while(now()<deadline);
      return {connected:false,launched:true,owned,reason:'extension_reconnect_timeout'};
    })().finally(()=>{waking=undefined;});
    return waking;
  };
}

export async function readWithStartupRecovery({call,launched,started=Date.now(),now=Date.now,wait=sleep,onAttempt=()=>{}}){
  let result;
  for(let attempt=1;attempt<=3;attempt++){
    result=await call(Math.max(1000,55000-(now()-started)));
    onAttempt({attempt,status:result.status,elapsed:now()-started});
    // A restoring tab can fail before navigation, then need a separate SSO
    // recovery attempt. Neither error means the user must sign in manually.
    if(!launched || !['browser_error','session_recovery_timeout'].includes(result.status) || attempt===3 || now()-started>=35000)break;
    await wait(1000);
  }
  return result;
}
