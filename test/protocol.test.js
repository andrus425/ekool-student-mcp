import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {WebSocket} from 'ws';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('real SDK handshake, discovery, argument validation, disconnected status and authenticated bridge',async()=>{
  // Separate port and data directory keep tests away from a live browser connection.
  const dir=mkdtempSync(join(tmpdir(),'ekool-mcp-test-'));
  const {writeFileSync}=await import('node:fs');
  const {randomBytes}=await import('node:crypto');
  const probe=await import('node:net');
  const port=await new Promise(resolve=>{const s=probe.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  writeFileSync(join(dir,'connection.json'),JSON.stringify({port,token:randomBytes(32).toString('hex')}));
  const env={...process.env,LOCALAPPDATA:dir,EKOOL_MCP_DATA_DIR:dir,EKOOL_MCP_AUTO_LAUNCH:'0'};
  const broker=spawn(process.execPath,[fileURLToPath(new URL('../server/broker.js',import.meta.url))],{env,stdio:'ignore',windowsHide:true});
  const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../server/index.js',import.meta.url))],env,stderr:'pipe'});
  const client=new Client({name:'test',version:'1.0'});
  let ws;
  try {
    await client.connect(transport);
    const tools=await client.listTools();assert.equal(tools.tools.length,14);assert.ok(tools.tools.filter(t=>!t.name.includes('timetable')).every(t=>t.annotations.readOnlyHint===false));assert.ok(tools.tools.filter(t=>t.name.includes('timetable')).every(t=>t.annotations.readOnlyHint===true));
    const finished=await client.callTool({name:'finish_session',arguments:{}});assert.equal(JSON.parse(finished.content[0].text).browser_cleanup,'no_owned_session');
    assert.ok(tools.tools.some(t=>t.name==='get_homework_attachment'));
    const invalidFile=await client.callTool({name:'get_homework_attachment',arguments:{task_id:'42',attachment_id:'https://evil.example/file'}});assert.equal(invalidFile.isError,true);
    const offline=await client.callTool({name:'get_session_status',arguments:{}});assert.equal(JSON.parse(offline.content[0].text).status,'extension_required');
    const invalid=await client.callTool({name:'get_homework',arguments:{week_offset:99}});assert.equal(invalid.isError,true);
    const {token}=JSON.parse(readFileSync(join(dir,'connection.json'),'utf8'));
    const denied=await fetch(`http://127.0.0.1:${port}/status`);assert.equal(denied.status,403);
    const originDenied=await fetch(`http://127.0.0.1:${port}/status`,{headers:{Authorization:`Bearer ${token}`,Origin:'https://evil.example'}});assert.equal(originDenied.status,403);
    ws=new WebSocket(`ws://127.0.0.1:${port}/bridge`,{origin:'chrome-extension://'+'a'.repeat(32)});
    await new Promise((resolve,reject)=>{ws.on('open',()=>ws.send(JSON.stringify({token})));ws.on('error',reject);ws.once('message',raw=>{assert.equal(JSON.parse(raw).paired,true);resolve();});});
    ws.on('message',raw=>{const m=JSON.parse(raw);if(m.id)ws.send(JSON.stringify({id:m.id,result:{status:'ok',records:[{subject:'Füüsika',title:'Fixture only'}]}}));});
    const result=await client.callTool({name:'get_homework',arguments:{limit:3}});assert.equal(JSON.parse(result.content[0].text).records[0].subject,'Füüsika');
    assert.equal(result.isError,false);
    const oldExtension=await client.callTool({name:'list_homework_attachments',arguments:{task_id:'42'}});assert.equal(JSON.parse(oldExtension.content[0].text).status,'extension_update_required');
    const arbitraryURL=await fetch(`http://127.0.0.1:${port}/read`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({name:'get_homework_attachment',args:{task_id:'42',attachment_id:'teacher_'+'a'.repeat(24),url:'http://127.0.0.1/'}})});assert.equal(arbitraryURL.status,400);
    const arbitraryCode=await fetch(`http://127.0.0.1:${port}/read`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({name:'submit_email_verification',args:{code:'123456'}})});assert.equal(arbitraryCode.status,400);
  } finally {ws?.close();await client.close();broker.kill();}
});
