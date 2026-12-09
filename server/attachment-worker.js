import {parentPort,workerData} from 'node:worker_threads';
import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const {path,kind,options}=workerData;
const max=Math.min(60000,Math.max(1,options.max_chars||20000));
const offset=Math.min(1000000,Math.max(0,options.text_offset||0));
function slice(text){
  const end=offset+max;
  return {text:text.slice(offset,end),text_offset:offset,text_truncated:text.length>end,next_text_offset:text.length>end?end:null,total_characters:text.length};
}
try{
  const bytes=await readFile(path);
  if(kind==='pdf'){
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdfPackage=import.meta.resolve('pdfjs-dist/package.json');
    const asset=folder=>fileURLToPath(new URL('./'+folder+'/',pdfPackage)).replaceAll('\\','/');
    const loading=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useWorkerFetch:false,disableFontFace:true,verbosity:0,standardFontDataUrl:asset('standard_fonts'),cMapUrl:asset('cmaps'),cMapPacked:true,wasmUrl:asset('wasm')});
    let doc;
    try{
      doc=await loading.promise;
      const start=Math.max(1,options.page_start||1),end=Math.min(doc.numPages,start+Math.min(10,options.page_count||5)-1);
      if(start>doc.numPages)parentPort.postMessage({read_status:'page_out_of_range',page_count:doc.numPages,text:''});
      else{
        const parts=[],previews=[];let previewFailed=false,previewFolder;
        for(let p=start;p<=end;p++){
          const page=await doc.getPage(p),content=await page.getTextContent();
          parts.push(`[Page ${p}]\n`+content.items.map(i=>typeof i.str==='string'?i.str+(i.hasEOL?'\n':' '):'').join('').trim());
          if(options.render_pages!==false && p<start+3){
            let canvas;
            try{
              const natural=page.getViewport({scale:1}),scale=Math.min(1600/natural.width,2000/natural.height,3);
              const viewport=page.getViewport({scale});
              canvas=doc.canvasFactory.create(Math.min(1600,Math.ceil(viewport.width)),Math.min(2000,Math.ceil(viewport.height)));
              await page.render({canvasContext:canvas.context,viewport,annotationMode:0}).promise;
              const image=canvas.canvas.toBuffer('image/png');
              if(image.length>5*1024*1024)throw Error('Preview too large');
              previewFolder ||= await mkdtemp(join(dirname(path),'previews-'));
              const imagePath=join(previewFolder,`page-${p}.png`);
              await writeFile(imagePath,image,{flag:'wx',mode:0o600});
              previews.push({page:p,local_path:imagePath,mime_type:'image/png',size_bytes:image.length,width:canvas.canvas.width,height:canvas.canvas.height});
            }catch{previewFailed=true;}
            finally{if(canvas)doc.canvasFactory.destroy(canvas);}
          }
          page.cleanup();
        }
        const text=parts.join('\n\n'),hasText=parts.some(t=>t.replace(/^\[Page \d+\]\s*/,'').trim());
        parentPort.postMessage({read_status:hasText?'text':'needs_visual_reading',...slice(text),page_count:doc.numPages,pages_read:{from:start,to:end},next_page:end<doc.numPages?end+1:null,page_previews:previews,preview_status:options.render_pages===false?'disabled':previewFailed?'partial_or_unavailable':'ok',next_preview_page:options.render_pages!==false && !previewFailed && start+3<=end?start+3:null,note:'Read page previews for scanned text, diagrams, tables and content missing from selectable text. Up to 3 pages are previewed per call; later previews need another page_start. Text order can differ from layout. No OCR is performed.'});
      }
    }finally{await loading.destroy();}
  }else if(kind==='docx'){
    const {default:mammoth}=await import('mammoth');
    const result=await mammoth.extractRawText({buffer:bytes},{externalFileAccess:false});
    parentPort.postMessage({read_status:'text',...slice(result.value),note:'Word text only; diagrams and layout require inspecting the local document.'});
  }else{
    let text;
    if(bytes[0]===255 && bytes[1]===254)text=bytes.subarray(2).toString('utf16le');
    else text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    parentPort.postMessage({read_status:'text',...slice(text)});
  }
}catch(error){parentPort.postMessage({read_status:error?.name==='PasswordException'?'password_protected':'extraction_failed',note:'File saved. Text extraction could not read this document; use the local file with an appropriate reader.'});}
