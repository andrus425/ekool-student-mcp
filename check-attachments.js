import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const client=new Client({name:'ekool-attachment-check',version:'0.7.0'});
const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./server/index.js',import.meta.url))],stderr:'pipe'});
let imageBlocks=0;
async function call(name,args={}){const r=await client.callTool({name,arguments:args});const value=JSON.parse(r.content[0].text);if(value.status!=='ok')throw Error(name+': '+value.status+' '+(value.message||''));if(name==='get_homework_attachment')imageBlocks=r.content.filter(c=>c.type==='image').length;return value;}
try{
  await client.connect(transport);
  const tools=await client.listTools();
  const before=await call('get_homework',{limit:100});
  const task=before.records.find(t=>t.teacher_files?.length);
  if(!task)throw Error('No current-week teacher attachment available for a live test.');
  const list=await call('list_homework_attachments',{task_id:task.id});
  if(!list.attachments.length)throw Error('Expected attached file was not listed.');
  const attachment=list.attachments[0];
  const file=await call('get_homework_attachment',{task_id:task.id,attachment_id:attachment.attachment_id,max_chars:5000,page_count:2});
  const bytes=await readFile(file.local_path);
  if(createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('Saved file integrity check failed.');
  if(!['text','image','needs_visual_reading'].includes(file.read_status))throw Error('File saved, but content reading did not pass: '+file.read_status);
  if(file.mime_type==='application/pdf' && (!file.page_previews?.length || imageBlocks!==file.page_previews.length))throw Error('PDF page preview images were not returned to the MCP client.');
  const after=await call('get_homework',{limit:100});
  const states=rows=>JSON.stringify(rows.map(r=>[r.id,r.completed]).sort((a,b)=>a[0].localeCompare(b[0])));
  const unchanged=states(before.records)===states(after.records);
  if(!unchanged)throw Error('Homework completion flags changed during the check. Inspect eKool.');
  const result={checked_at:new Date().toISOString(),tools:tools.tools.length,listed_files:list.attachments.length,filename:file.filename,size_bytes:file.size_bytes,sha256:file.sha256,local_file_verified:true,read_status:file.read_status,pages:file.page_count,characters_returned:file.text?.length||0,page_previews:file.page_previews?.map(p=>({page:p.page,local_path:p.local_path,width:p.width,height:p.height,size_bytes:p.size_bytes})),mcp_image_blocks:imageBlocks,completion_flags_unchanged:unchanged,browser_closed:file.browser_closed||false,browser_cleanup:file.browser_cleanup,assignment_writes:0};
  await writeFile(new URL('./ATTACHMENTS-LIVE-RESULTS.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
finally{try{await client.callTool({name:'finish_session',arguments:{}});}catch{}await client.close();}
