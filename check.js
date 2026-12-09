import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
const client=new Client({name:'ekool-local-check',version:'0.1.0'});
const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./server/index.js',import.meta.url))],env:{EKOOL_MCP_DEBUG:process.env.EKOOL_MCP_DEBUG||'0'},stderr:'pipe'});
if(process.env.EKOOL_MCP_DEBUG==='1')transport.stderr.on('data',data=>process.stderr.write(data));
try {
  await client.connect(transport);
  const tools=await client.listTools();console.log('Discovered tools:',tools.tools.map(t=>t.name).join(', '));
  async function call(name,args={}){const r=await client.callTool({name,arguments:args});return JSON.parse(r.content[0].text);}
  const status=await call('get_session_status');console.log('Session status:',status.status,'Browser launched:',status.browser_launched??false,'Automatic reauthentication:',status.automatically_reauthenticated??'not reported');
  if(status.status!=='authenticated')process.exitCode=1;
  if(status.status!=='authenticated')console.log('Session detail:',status.reason||status.message||status.status);
  if(process.argv.includes('--homework')){const r=await call('get_homework',{limit:2});console.log(JSON.stringify(r.status==='ok'?{status:r.status,count:r.total_matching}:r));if(r.status!=='ok')process.exitCode=1;}
  if(process.argv.includes('--views'))for(const args of [{week_offset:1,limit:2},{future:true,limit:2}]){const r=await call('get_homework',args);console.log('Homework view',args.future?'future':'next week',r.status,'matching:',r.total_matching??0,'detail:',r.message||'');if(r.status!=='ok')process.exitCode=1;}
  if(process.argv.includes('--live')) {
    for(const [name,args] of [['get_homework',{limit:2}],['get_grades',{limit:2}],['list_teacher_messages',{source:'notices',limit:2}],['list_teacher_messages',{source:'conversations',limit:2}]]){
      const r=await call(name,args);console.log(name,args.source||'',r.status,'records:',r.records?.length??0,'matching:',r.total_matching??0);
      if(r.status!=='ok'){console.log('Detail:',r.message||r.status);process.exitCode=1;}
      if(name==='list_teacher_messages' && r.records?.length){
        const selected=r.records[0];const full=await call('get_message',args.source==='notices'?{source:'notices',id:selected.id}:{source:'conversations',title:selected.title,limit:2});
        console.log('get_message',args.source,full.status,'has content:',!!(full.record?.body||full.records?.some(x=>x.body)));
        if(full.status!=='ok')process.exitCode=1;
      }
    }
  }
} finally {try{await client.callTool({name:'finish_session',arguments:{}});}catch{}await client.close();}
