import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import {writeFile} from 'node:fs/promises';
import {isBraveRunning} from './server/browser.js';
import settings from './server/settings.js';

const idle=process.argv.includes('--idle'),existing=process.argv.includes('--existing');
const client=new Client({name:'ekool-browser-session-check',version:'0.8.0'});
const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./server/index.js',import.meta.url))],stderr:'pipe'});
let connected=false,finished=false;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const bridge=()=>fetch(`http://127.0.0.1:${settings.port}/status`,{headers:{Authorization:`Bearer ${settings.token}`}}).then(r=>r.json());
async function call(name,args={}){const r=await client.callTool({name,arguments:args});const value=JSON.parse(r.content[0].text);if(!['ok','authenticated'].includes(value.status))throw Error(name+': '+value.status+' '+(value.message||''));return value;}
try{
  const before=await isBraveRunning();
  if(before!==existing)throw Error(existing?'Open Brave before the --existing check.':'Fully exit Brave before the owned-session check. No browser was changed.');
  await client.connect(transport);connected=true;
  const discovered=await client.listTools();
  const reads=[];
  for(let n=0;n<2;n++){
    const r=await call('get_homework',{limit:1}),state=await bridge();
    reads.push({status:r.status,browser_launched:r.browser_launched||false,browser_closed:r.browser_closed||false,browser_cleanup:r.browser_cleanup,owned:state.browser_session?.owned,active_connections:state.browser_session?.active_connections});
    if(!await isBraveRunning() || r.browser_closed)throw Error('Browser did not remain open between reads.');
    console.log('Read '+(n+1)+': '+JSON.stringify(reads.at(-1)));
  }
  if(!existing && (!reads[0].browser_launched || reads[1].browser_launched || !reads.every(r=>r.owned && r.browser_cleanup==='session_kept_open')))throw Error('Expected one owned browser launch reused across two reads.');
  let cleanup,elapsedIdleSeconds;
  if(idle){
    if(existing)throw Error('--idle must test an MCP-owned launch.');
    // Disconnecting stdio must not disable the persistent broker's fallback.
    await client.close();connected=false;
    const started=Date.now();console.log('Waiting for the real two-minute timeout; only passive bridge status is polled.');
    while(Date.now()-started<150000){
      const state=await bridge();
      if(state.browser_session?.last_cleanup?.reason==='idle_timeout' && !state.extension_connected && !await isBraveRunning()){
        elapsedIdleSeconds=Math.round((Date.now()-started)/1000);cleanup=state.browser_session.last_cleanup;break;
      }
      await pause(5000);
    }
    if(!cleanup)throw Error('The idle browser did not close within the bounded test window.');
    finished=true;
  }else{
    cleanup=await call('finish_session');finished=true;
    const until=Date.now()+4000;
    while(!existing && await isBraveRunning() && Date.now()<until)await pause(200);
    if(existing && (cleanup.browser_closed || !await isBraveRunning()))throw Error('An existing browser was not preserved.');
    if(!existing && (!cleanup.browser_closed || await isBraveRunning()))throw Error('Explicit finish did not close its own browser.');
  }
  const result={checked_at:new Date().toISOString(),mode:existing?'existing':idle?'idle':'explicit',tools:discovered.tools.length,brave_running_before:before,reads,cleanup,elapsed_idle_seconds:elapsedIdleSeconds,brave_running_after:await isBraveRunning(),assignment_writes:0};
  await writeFile(new URL(`./SESSION-${result.mode.toUpperCase()}-LIVE-RESULTS.json`,import.meta.url),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
finally{
  if(connected){if(!finished)try{await call('finish_session');}catch{}await client.close();}
}
