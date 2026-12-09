import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveTeacher,mergeClassItems,boundedMap,getTeacherTimetable,getClassTimetables} from '../server/timetable.js';
test('teacher lookup rejects ambiguous surnames and accepts exact full names or IDs',()=>{
  const rows=[{id:'t1',firstname:'A',lastname:'Mägi'},{id:'t2',firstname:'B',lastname:'Mägi'}];
  assert.equal(resolveTeacher(rows,'A Mägi').id,'t1');assert.equal(resolveTeacher(rows,'t2').id,'t2');assert.throws(()=>resolveTeacher(rows,'Mägi'),/ambiguous/);assert.throws(()=>resolveTeacher(rows,'unknown'),/not found/);
});
test('joint lessons merge their classes without losing cancellations or separate group/room lessons',()=>{
  const a={date:'2091-11-01',starttime:'08:00',endtime:'09:00',type:'card',subjectid:'s',teacherids:['t'],classroomids:['r'],groupnames:['rootsi'],classids:['c1'],studentids:['secret']};
  const merged=mergeClassItems([a,{...a,classids:['c2']},{...a,removed:true},{...a,groupnames:['prantsuse']},{...a,classroomids:['r2']}]);
  assert.equal(merged.length,4);assert.deepEqual(merged[0].classids,['c1','c2']);assert.ok(!JSON.stringify(merged).includes('secret'));
});
test('bounded scanning preserves per-class failures, order and concurrency limit',async()=>{
  let active=0,max=0;const results=await boundedMap([1,2,3,4],async n=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,2));active--;if(n===2)throw Error('denied');return n;},2);
  assert.equal(max,2);assert.equal(results[1].ok,false);assert.equal(results[3].value,4);
});
test('teacher scans all public classes, retains all languages, reports failures, retries partial scans and paginates',async()=>{
  const original=globalThis.fetch;let fail=true,classCalls=[];
  const classes=[{id:'c1',short:'G2K',name:'G2 K'},{id:'c2',short:'G2L',name:'G2 L'},{id:'c3',short:'G1K',name:'G1 K'}];
  globalThis.fetch=async(url,options)=>{
    const args=JSON.parse(options.body).__args;let r;
    if(url.includes('mainDBIAccessor'))r={tables:Object.entries({classes,teachers:[{id:'t',firstname:'A',lastname:'Teacher'}],subjects:[{id:'s',name:'Math'}],classrooms:[]}).map(([id,data_rows])=>({id,data_rows}))};
    else{const p=args[1];classCalls.push(p.id);r=p.id==='c3'&&fail?{error:'restricted',ttitems:[]}:{ttitems:[{date:p.datefrom,starttime:p.id==='c3'?'10:00':'08:00',endtime:p.id==='c3'?'11:00':'09:00',type:'card',subjectid:'s',teacherids:['t'],classids:[p.id],classroomids:[],groupnames:['prantsuse']}]};}
    return {ok:true,json:async()=>({r})};
  };
  try{
    const args={teacher:'A Teacher',from:'2091-11-01'};
    const partial=await getTeacherTimetable(args);assert.equal(partial.status,'partial');assert.equal(partial.complete_public_class_scan,false);assert.equal(partial.checked_class_count,2);assert.equal(partial.failed_classes[0].class,'G1K');assert.equal(partial.records.length,1);assert.equal(partial.records[0].classes.length,2);assert.equal(partial.records[0].requires_group_confirmation,false);assert.deepEqual(classCalls.sort(),['c1','c2','c3']);
    fail=false;classCalls=[];const full=await getTeacherTimetable({...args,limit:1});assert.equal(full.complete_public_class_scan,true);assert.equal(full.checked_class_count,3);assert.equal(full.total_matching,2);assert.equal(full.next_offset,1);assert.equal(classCalls.length,3);
    classCalls=[];const page=await getTeacherTimetable({...args,offset:1,limit:1});assert.equal(page.cache_hit,true);assert.equal(classCalls.length,0);assert.equal(page.records[0].start,'10:00');
    const selected=await getClassTimetables({class_names:['G2L'],from:'2091-11-02'});assert.equal(selected.scan_scope,'requested_classes');assert.equal(selected.checked_class_count,1);assert.equal(selected.complete_public_class_scan,false);assert.equal(selected.complete_requested_class_scan,true);assert.ok(selected.records[0].groups.includes('prantsuse'));
  }finally{globalThis.fetch=original;}
});
