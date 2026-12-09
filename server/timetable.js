// Reads the same public RPCs used by GAG's live EduPage timetable viewer.
// No browser session, credentials, student records or write operations.
const ORIGIN='https://gag.edupage.org';
const SOURCE=ORIGIN+'/timetable/';
const metadataCache=new Map();
export const norm=s=>String(s||'').toLocaleLowerCase('et').replace(/[\s.()_-]/g,'');
export function isoDate(s){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Use a valid date in YYYY-MM-DD format.');
  return s;
}
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Tallinn',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const schoolYear=s=>Number(s.slice(0,4))-(Number(s.slice(5,7))<8?1:0);
export function dateRange(from=today(),to=from){
  isoDate(from);isoDate(to);
  const days=(Date.parse(to)-Date.parse(from))/86400000;
  if(days<0||days>30)throw Error('Choose a date range of 1–31 days, with to on or after from.');
  return {from,to};
}
async function rpc(path,method,args){
  const response=await fetch(ORIGIN+path+'?__func='+method,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({__args:args,__gsh:'00000000'}),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('The public timetable service is unavailable (HTTP '+response.status+').');
  const body=await response.json();
  if(body.e||body.reload||!body.r)throw Error('EduPage could not return the public timetable. Its access policy or API may have changed.');
  return body.r;
}
export async function metadata(year){
  const old=metadataCache.get(year);if(old && Date.now()-old.at<300000)return old.data;
  const data=await rpc('/rpr/server/maindbi.js','mainDBIAccessor',[null,year,{}, {op:'fetch',needed_part:{classes:['name','short'],subjects:['name','short'],teachers:['firstname','lastname','short'],classrooms:['name','short']}}]);
  if(!Array.isArray(data.tables))throw Error('Unrecognized timetable metadata format.');
  const tables=Object.fromEntries(data.tables.map(t=>[t.id,t.data_rows||[]]));
  if(!tables.classes?.length)throw Error('No public classes were returned for this school year.');
  metadataCache.set(year,{at:Date.now(),data:tables});return tables;
}
export function resolveClass(classes,name){
  const exact=classes.filter(c=>[c.id,norm(c.short),norm(c.name)].includes(norm(name))||c.id===name);
  const matches=exact.length?exact:classes.filter(c=>norm(c.name).includes(norm(name))||norm(c.short).includes(norm(name)));
  if(matches.length!==1)throw Error(matches.length?'Class name is ambiguous. Use list_timetable_classes to find the exact name.':'Class not found. Use list_timetable_classes to see available classes.');
  return matches[0];
}
const languageNames={swedish:'rootsi',rootsi:'rootsi',french:'prantsuse',prantsuse:'prantsuse',all:'all'};
export function selectItems(items,{language='all',groups}={}){
  const selected=groups?.map(norm);
  return items.filter(item=>{
    const names=(item.groupnames||[]).filter(Boolean).map(norm);
    const langs=names.filter(n=>['rootsi','prantsuse'].includes(n));
    if(language!=='all' && langs.length && !langs.includes(language))return false;
    const others=names.filter(n=>!['rootsi','prantsuse'].includes(n));
    return !selected || !others.length || others.some(n=>selected.includes(n));
  });
}
export function lessonStatus(item){
  if(item.removed || item.type==='out')return {status:'cancelled',cancelled:true,cancellation_basis:item.removed?'edupage_removed':'edupage_out'};
  // GAG-specific viewer convention: greyed-out lessons are cancelled.
  // The live viewer uses its grey fallback for changed cards with no teacher colours.
  // Do not treat an ordinary grey subject colour or an unassigned regular lesson as cancelled.
  if(item.type==='card' && item.changed && Array.isArray(item.teacherids) && item.teacherids.length===0 && !item.colors?.length)
    return {status:'cancelled',cancelled:true,cancellation_basis:'gag_grey_changed_lesson_without_teacher'};
  return {status:item.changed?'changed':'scheduled',cancelled:false,cancellation_basis:null};
}
export function normalizeItems(items,tables,language='all',groups){
  const maps=Object.fromEntries(Object.entries(tables).map(([name,rows])=>[name,new Map(rows.map(r=>[r.id,r]))]));
  const names=(table,ids)=>(ids||[]).map(id=>{const r=maps[table]?.get(id);return r?.name||[r?.firstname,r?.lastname].filter(Boolean).join(' ')||r?.short||id;});
  return selectItems(items,{language,groups}).map(item=>{
    const labels=(item.groupnames||[]).filter(Boolean);
    const unresolved=labels.filter(g=>!['rootsi','prantsuse'].includes(norm(g)) && !groups?.some(s=>norm(s)===norm(g)));
    return {date:item.date,start:item.starttime||null,end:item.endtime||null,period:item.uniperiod||null,duration_periods:item.durationperiods||1,type:item.type,...lessonStatus(item),subject:names('subjects',[item.subjectid]).join(', '),teachers:names('teachers',item.teacherids),rooms:names('classrooms',item.classroomids),classes:names('classes',item.classids),groups:labels,changed:!!item.changed,requires_group_confirmation:unresolved.length>0,unconfirmed_groups:unresolved};
  }).sort((a,b)=>`${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`));
}
async function loadClassData(args){
  const className=args.class_name||process.env.GAG_DEFAULT_CLASS;
  if(!className)throw Error('Provide class_name or set GAG_DEFAULT_CLASS. Use list_timetable_classes to find a class.');
  const {from,to}=dateRange(args.from||today(),args.to||args.from||today());
  const years=[...new Set([schoolYear(from),schoolYear(to)])];
  const allItems=[],allTables={};let selectedClass;
  for(const year of years){
    const tables=await metadata(year);const c=resolveClass(tables.classes,className);
    selectedClass??=c;
    for(const [table,rows] of Object.entries(tables))allTables[table]=[...(allTables[table]||[]),...rows];
    const datefrom=from<`${year}-08-01`?`${year}-08-01`:from;
    const dateto=to>`${year+1}-07-31`?`${year+1}-07-31`:to;
    const data=await rpc('/timetable/server/currenttt.js','curentttGetData',[null,{year,datefrom,dateto,table:'classes',id:c.id,showColors:true,showIgroupsInClasses:true,showOrig:true,log_module:'CurrentTTView'}]);
    if(data.error)throw Error('EduPage did not grant access to the requested class timetable.');
    if(!Array.isArray(data.ttitems))throw Error('Unrecognized live timetable format.');
    allItems.push(...data.ttitems);
  }
  return {from,to,selectedClass,items:allItems,tables:allTables};
}
export async function listClasses(args={}){
  const date=isoDate(args.date||today());const tables=await metadata(schoolYear(date));
  const rows=tables.classes.filter(c=>!args.query||norm(c.name).includes(norm(args.query))||norm(c.short).includes(norm(args.query))).map(c=>({id:c.id,name:c.name,short:c.short}));
  return {status:'ok',source:SOURCE,fetched_at:new Date().toISOString(),school_year:schoolYear(date),default_class:process.env.GAG_DEFAULT_CLASS||null,default_language_group:languageNames[process.env.GAG_LANGUAGE_GROUP]||'all',classes:rows};
}
export async function getTimetable(args={}){
  const {from,to,selectedClass,items,tables}=await loadClassData(args);
  const language=languageNames[args.language_group||process.env.GAG_LANGUAGE_GROUP]||'all';
  const records=normalizeItems(items,tables,language,args.groups);const limit=args.limit||100;
  return {status:'ok',source:SOURCE,fetched_at:new Date().toISOString(),timezone:'Europe/Tallinn',class:selectedClass.short,class_name:selectedClass.name,from,to,language_group:language,total_matching:records.length,cancelled_count:records.filter(r=>r.cancelled).length,non_cancelled_entry_count:records.filter(r=>!r.cancelled).length,truncated:records.length>limit,coverage:'Public live timetable including original cancelled lessons. Greyed-out GAG lessons are cancelled. Never count cancelled entries as lessons to attend or use them to determine the school day start/end. Changed lessons with a teacher remain active. Unconfirmed split groups/electives are alternatives, not all compulsory lessons.',records:records.slice(0,limit)};
}
export async function listGroups(args={}){
  const {from,to,selectedClass,items}=await loadClassData(args);
  const counts=new Map();for(const item of items)for(const group of (item.groupnames||[]).filter(Boolean))counts.set(group,(counts.get(group)||0)+1);
  return {status:'ok',source:SOURCE,class:selectedClass.short,from,to,coverage:'Group labels present in this class and date range; other weeks may contain additional groups.',groups:[...counts].map(([name,lesson_count])=>({name,lesson_count})),has_whole_class_lessons:items.some(i=>!(i.groupnames||[]).some(Boolean))};
}

export const teacherName=t=>[t.firstname,t.lastname].filter(Boolean).join(' ')||t.name||t.short||t.id;
export function resolveTeacher(teachers,query){
  const key=norm(query);
  const exact=teachers.filter(t=>t.id===query||norm(teacherName(t))===key);
  const matches=exact.length?exact:teachers.filter(t=>norm(teacherName(t)).includes(key)||norm(t.short)===key);
  if(matches.length!==1)throw Error(matches.length?'Teacher name is ambiguous. Use list_timetable_teachers and select a full name or ID.':'Teacher not found. Use list_timetable_teachers to find a published teacher name.');
  return matches[0];
}
export async function listTeachers(args={}){
  const date=isoDate(args.date||today());const tables=await metadata(schoolYear(date));
  const rows=(tables.teachers||[]).filter(t=>!args.query||norm(teacherName(t)).includes(norm(args.query))||norm(t.short).includes(norm(args.query))).map(t=>({id:t.id,name:teacherName(t),short:t.short}));
  return {status:'ok',source:SOURCE,date,teachers:rows,coverage:'Public teacher-name directory only; teacher schedules are derived from public class lessons.'};
}
// Only published class records are used. Never requests the restricted teacher view.
const scanCache=new Map();
export function mergeClassItems(items){
  const map=new Map();
  for(const item of items){
    const key=JSON.stringify([item.date,item.starttime,item.endtime,item.uniperiod,item.durationperiods||1,item.type,item.subjectid,item.igroupid,item.eventid,item.name,!!item.changed,!!item.removed,[...(item.teacherids||[])].sort(),[...(item.classroomids||[])].sort(),[...(item.groupnames||[])].sort()]);
    const existing=map.get(key);
    if(existing){existing.classids=[...new Set([...existing.classids,...(item.classids||[])])];continue;}
    // Whitelist fields, so student identifiers cannot enter the aggregate cache.
    const clean={};for(const field of ['date','starttime','endtime','uniperiod','durationperiods','type','subjectid','igroupid','eventid','name','changed','removed','teacherids','classroomids','groupnames','colors'])if(item[field]!==undefined)clean[field]=item[field];
    clean.classids=[...(item.classids||[])];map.set(key,clean);
  }
  return [...map.values()];
}
export async function boundedMap(rows,fn,concurrency=4){
  const results=new Array(rows.length);let cursor=0;
  await Promise.all(Array.from({length:Math.min(concurrency,rows.length)},async()=>{while(cursor<rows.length){const index=cursor++;try{results[index]={ok:true,value:await fn(rows[index])};}catch(e){results[index]={ok:false,error:e.message};}}}));
  return results;
}
async function scanClassRange(year,from,to){
  for(const [k,v] of scanCache)if(Date.now()-v.at>=60000)scanCache.delete(k);
  if(scanCache.size>=16)scanCache.delete(scanCache.keys().next().value);
  const key=JSON.stringify([year,from,to]),cached=scanCache.get(key);
  if(cached && Date.now()-cached.at<60000)return {...await cached.promise,cache_hit:true};
  const promise=(async()=>{
    const tables=await metadata(year),started=Date.now(),fetched_at=new Date().toISOString();
    const results=await boundedMap(tables.classes,async c=>{
      if(Date.now()-started>30000)throw Error('Scan time budget reached; this class was not checked.');
      const d=await rpc('/timetable/server/currenttt.js','curentttGetData',[null,{year,datefrom:from,dateto:to,table:'classes',id:c.id,showColors:true,showIgroupsInClasses:true,showOrig:true,log_module:'CurrentTTView'}]);
      if(d.error)throw Error('Public class timetable unavailable or access restricted.');
      if(!Array.isArray(d.ttitems))throw Error('Unrecognized timetable response.');
      return d.ttitems;
    });
    return {tables,items:mergeClassItems(results.filter(r=>r.ok).flatMap(r=>r.value)),fetched_at,cache_hit:false,checked_classes:tables.classes.filter((_,i)=>results[i].ok).map(c=>c.short),failed_classes:tables.classes.flatMap((c,i)=>results[i].ok?[]:[{class:c.short,reason:results[i].error}])};
  })();
  scanCache.set(key,{at:Date.now(),promise});
  try{const result=await promise;if(result.failed_classes.length)scanCache.delete(key);return result;}catch(e){scanCache.delete(key);throw e;}
}
async function schoolScan(args){
  const {from,to}=dateRange(args.from||today(),args.to||args.from||today());
  // An all-school scan is bounded to one school year; explicit error rather than partial rollover.
  if(schoolYear(from)!==schoolYear(to))throw Error('For an all-school or teacher scan, choose dates within one school year (split at 1 August).');
  return {...await scanClassRange(schoolYear(from),from,to),from,to};
}
function scanResult(scan,items,args,extra={}){
  // This is an overview, not a student's personal enrollment: retain all language groups.
  let records=normalizeItems(items,scan.tables,'all');
  if(extra.teacher)records=records.map(r=>({...r,requires_group_confirmation:false,unconfirmed_groups:[]}));
  if(args.include_cancelled===false)records=records.filter(r=>!r.cancelled);
  if(args.query)records=records.filter(r=>norm([r.subject,...r.teachers,...r.rooms,...r.classes].join(' ')).includes(norm(args.query)));
  const limit=args.limit||100,offset=args.offset||0;
  return {status:scan.failed_classes.length?'partial':'ok',...extra,source:SOURCE,timezone:'Europe/Tallinn',from:scan.from,to:scan.to,fetched_at:scan.fetched_at,cache_hit:scan.cache_hit,cache_max_age_seconds:60,complete_public_class_scan:!scan.failed_classes.length,checked_class_count:scan.checked_classes.length,checked_classes:scan.checked_classes,failed_classes:scan.failed_classes,total_matching:records.length,offset,truncated:offset+limit<records.length,next_offset:offset+limit<records.length?offset+limit:null,cancelled_count:records.filter(r=>r.cancelled).length,coverage:'Derived from published class timetables only. Shared lessons across classes are merged. All class/group alternatives and language groups are retained. Cancelled entries are not attendance obligations. Teacherless cancellations cannot be attributed to a teacher. A gap means no matching published class lesson was found, not confirmed teacher availability; private duties, meetings, and non-class events may be absent. Check failed_classes and truncation before drawing conclusions.',records:records.slice(offset,offset+limit)};
}
export async function getTeacherTimetable(args={}){
  if(!args.teacher)throw Error('Specify a teacher full name or ID.');
  // Resolve names before making an expensive scan, and reject ambiguity without guessing.
  const tables=await metadata(schoolYear(isoDate(args.from||today())));
  const teacher=resolveTeacher(tables.teachers||[],args.teacher);
  const scan=await schoolScan(args);
  return scanResult(scan,scan.items.filter(i=>(i.teacherids||[]).includes(teacher.id)),args,{teacher:teacherName(teacher),teacher_id:teacher.id});
}
export async function getClassTimetables(args={}){
  if(args.class_names?.length){
    const {from,to}=dateRange(args.from||today(),args.to||args.from||today());
    if(schoolYear(from)!==schoolYear(to))throw Error('Choose dates within one school year (split at 1 August).');
    const tables=await metadata(schoolYear(from));
    const classes=[...new Map(args.class_names.map(n=>{const c=resolveClass(tables.classes,n);return [c.id,c];})).values()];
    const results=await boundedMap(classes,c=>loadClassData({class_name:c.id,from,to}));
    const scan={from,to,tables,items:mergeClassItems(results.filter(r=>r.ok).flatMap(r=>r.value.items)),fetched_at:new Date().toISOString(),cache_hit:false,checked_classes:classes.filter((_,i)=>results[i].ok).map(c=>c.short),failed_classes:classes.flatMap((c,i)=>results[i].ok?[]:[{class:c.short,reason:results[i].error}])};
    return {...scanResult(scan,scan.items,args),scan_scope:'requested_classes',complete_requested_class_scan:!scan.failed_classes.length,complete_public_class_scan:false};
  }
  const scan=await schoolScan(args);return {...scanResult(scan,scan.items,args),scan_scope:'all_public_classes'};
}
