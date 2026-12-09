import {mkdir,writeFile,rename,rm,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {validateMailConfig,validateGmailBridge,readGmailBridge,createGmailReader} from './server/verification-mail.js';

const args=process.argv.slice(2),data=process.env.EKOOL_MCP_DATA_DIR||join(process.env.LOCALAPPDATA||process.env.HOME,'eKoolStudentMCP');
async function main(){
  let config;
  if(args.length===1 && args[0]==='--disable')config={enabled:false};
  else{
    if(args.length!==4 || args[0]!=='--account' || !['--gmail-data-dir','--connection-file'].includes(args[2]))throw Error('Usage: node configure-email-verification.js --account student@example.org --gmail-data-dir "C:/path/to/CodexGmailMcp" (or --connection-file "C:/path/to/connection.json", or --disable)');
    const importing=args[2]==='--connection-file';
    config=validateMailConfig({enabled:true,accountEmail:args[1],gmailDataDirectory:importing?join(data,'verification-gmail'):resolve(args[3].replace(/^~/,homedir()))});
    const saved=importing?validateGmailBridge(JSON.parse(await readFile(args[3],'utf8'))):await readGmailBridge(config.gmailDataDirectory);
    if(saved.accountEmail!==config.accountEmail)throw Error('The saved Gmail account does not match.');
    const profile=await createGmailReader(saved)('profile');
    if(profile.emailAddress?.toLowerCase()!==config.accountEmail)throw Error('The live Gmail account does not match.');
    if(importing){
      let raw=Buffer.from(JSON.stringify(saved));
      if(process.platform==='win32')raw=await new Promise((resolve,reject)=>{
        const script='Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $b=[Convert]::FromBase64String($v); $r=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))';
        const child=spawn(join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});let output='';
        const timer=setTimeout(()=>{child.kill();reject(Error('Credential protection timed out.'));},5000);
        child.stdout.setEncoding('utf8').on('data',c=>output+=c);child.on('error',()=>{clearTimeout(timer);reject(Error('Credential protection unavailable.'));});
        child.on('close',code=>{clearTimeout(timer);code===0?resolve(Buffer.from(output.trim(),'base64')):reject(Error('Credential protection failed.'));});child.stdin.on('error',()=>{});child.stdin.end(raw.toString('base64'));
      });
      await mkdir(config.gmailDataDirectory,{recursive:true,mode:0o700});
      await writeFile(join(config.gmailDataDirectory,process.platform==='win32'?'bridge.dpapi':'bridge.json'),raw,{mode:0o600,flag:'wx'});
    }
  }
  await mkdir(data,{recursive:true});const temporary=join(data,`email-verification.${randomUUID()}.tmp`);
  try{await writeFile(temporary,JSON.stringify(config,null,2)+'\n',{mode:0o600,flag:'wx'});await rename(temporary,join(data,'email-verification.json'));}
  finally{await rm(temporary,{force:true});}
  console.log(config.enabled?'Automatic eKool email verification enabled for the verified mailbox. Reload the extension and eKool tab once.':'Automatic eKool email verification disabled.');
}
main().catch(error=>{console.error(error.message.startsWith('Usage:')?error.message:'Could not configure email verification. Check the Gmail connection, exact account and local paths. No connection secrets were displayed.');process.exitCode=1;});
