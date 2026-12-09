// Pure DOM extraction; no credentials, network requests or page state access.
globalThis.EkoolExtract = (()=>{
  const text=e=>(e?.textContent||'').replace(/\s+/g,' ').trim();
  const take=(root,selector)=>text(root.querySelector(selector));
  const links=root=>Array.from(root.querySelectorAll('a[href]')).map(a=>({text:text(a),url:a.href})).filter(a=>/^https?:/.test(a.url));
  function date(value,year){
    const m=value.match(/(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?/);
    return m?`${m[3]||year}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:null;
  }
  function homework(doc){
    const period=take(doc,'#tasklistPeriodRangeText');
    const year=period.match(/\((\d{4})\)/)?.[1]||new Date().getFullYear();
    const endMonth=Number(period.match(/-\s*\d{2}\.(\d{2})/)?.[1]);
    return Array.from(doc.querySelectorAll('#mApp tr[data-taskid]')).map(r=>{
      const desc=r.querySelector('td.W30P');
      const raw=take(r,'td.date');
      let due=date(raw,year);
      if(due && !/\d{2}\.\d{2}\.\d{4}/.test(raw) && endMonth===1 && Number(due.slice(5,7))===12) due=date(raw,Number(year)-1);
      const cells=Array.from(r.querySelectorAll('td.attachment'));
      const filenames=cell=>{const names=Array.from(cell?.querySelectorAll('p')||[]).map(text).filter(Boolean);return names.length?names:[text(cell)].filter(Boolean);};
      const teacher_files=filenames(cells[0]),student_files=filenames(cells[1]);
      return {id:r.dataset.taskid,subject:take(r,'td.subject b'),type:take(r,'td.subject').replace(take(r,'td.subject b'),'').trim(),due_date:due,title:take(desc||r,':scope > b'),description:take(desc||r,'.studentLessondesc'),completed:r.classList.contains('done'),teacher_files,student_files,attachment_count:teacher_files.length+student_files.length,links:desc?links(desc):[]};
    });
  }
  function grades(doc){return Array.from(doc.querySelectorAll('li.grade')).filter(e=>e.id && e.querySelector('.type') && !take(e,':scope > .eventinfo > .created').includes('Hinne kustutati')).map(e=>({id:e.id,grade:take(e,':scope > .type'),subject:take(e,':scope > .eventinfo > .created strong'),description:take(e,':scope > .eventinfo > .created').replace(/Statistika/g,'').trim(),feedback:take(e,':scope > .eventinfo > .comments'),teacher:take(e,':scope > .eventinfo > .name'),date:date(take(e,':scope > .eventinfo > .date')),display_date:take(e,':scope > .eventinfo > .date')}));}
  function notices(doc){return Array.from(doc.querySelectorAll('li.journalnotice')).filter(e=>e.id).map(e=>({id:e.id,source:'notices',title:take(e,'.description b'),body:take(e,'.description'),sender:take(e,'.name'),date:date(take(e,'.date')),display_date:take(e,'.date'),links:links(e)}));}
  function conversations(doc){return Array.from(doc.querySelectorAll('.conversation-entry')).map(e=>({title:take(e,'.conversation-entry__info__top > div'),sender:take(e,'.conversation-entry__info__bottom__message > span'),display_date:take(e,'.caption-text'),preview:take(e,'.conversation-entry__info__bottom__message__text')}));}
  function messages(doc){return Array.from(doc.querySelectorAll('[id^="message_"]')).map(e=>({id:e.id,author:take(e,'.message-author'),body:take(e,'.message-box'),links:links(e)}));}
  function filter(rows,args){
    const norm=v=>String(v||'').toLocaleLowerCase();
    return rows.filter(r=>(!args.subject||norm(r.subject).includes(norm(args.subject)))&&(!args.query||norm(JSON.stringify(r)).includes(norm(args.query)))&&(!args.from||r.due_date&&r.due_date>=args.from)&&(!args.to||r.due_date&&r.due_date<=args.to)&&(!args.since||r.date&&r.date>=args.since));
  }
  function result(rows,args,coverage){const filtered=filter(rows,args);const limit=args.limit||20;return {status:'ok',fetched_at:new Date().toISOString(),coverage,total_matching:filtered.length,truncated:filtered.length>limit,records:filtered.slice(0,limit)};}
  return {text,homework,grades,notices,conversations,messages,filter,result};
})();
