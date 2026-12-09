import test from 'node:test';
import assert from 'node:assert/strict';
import {isoDate,dateRange,schoolYear,resolveClass,selectItems,normalizeItems,lessonStatus} from '../server/timetable.js';
const classes=[{id:'-573',name:'G2 K (keeled ja kultuurid)',short:'G2 K'},{id:'-574',name:'G2 L (loodusteadused)',short:'G2 L'}];
test('explicit removed/out lessons and GAG grey changed teacherless lessons are cancelled',()=>{
  for(const item of [{type:'out'},{type:'card',removed:true},{type:'card',changed:true,teacherids:[]}])assert.equal(lessonStatus(item).cancelled,true);
  assert.equal(lessonStatus({type:'card',changed:true,teacherids:[]}).cancellation_basis,'gag_grey_changed_lesson_without_teacher');
});
test('changed teachers/rooms, ordinary grey colours, and missing assignments are not cancellations',()=>{
  for(const item of [{type:'card',changed:true,teacherids:['replacement']},{type:'card',teacherids:[]},{type:'card',changed:true},{type:'card',changed:true,teacherids:[],colors:['#808080']},{type:'other'}])assert.equal(lessonStatus(item).cancelled,false);
  assert.equal(lessonStatus({type:'card',changed:true,teacherids:['t']}).status,'changed');
});
test('class aliases resolve without restricting access to the default class',()=>{assert.equal(resolveClass(classes,'G2K').id,'-573');assert.equal(resolveClass(classes,'G2 L').id,'-574');assert.throws(()=>resolveClass(classes,'G2'),/ambiguous/);assert.throws(()=>resolveClass(classes,'missing'),/not found/);});
test('Swedish filter keeps common lessons and uncertain electives, excludes French',()=>{
  const items=[{groupnames:['']},{groupnames:['rootsi']},{groupnames:['prantsuse']},{groupnames:['P']},{groupnames:['Valik2']}];
  assert.equal(selectItems(items,{language:'rootsi'}).length,4);assert.equal(selectItems(items,{language:'all'}).length,5);
  assert.equal(selectItems(items,{language:'rootsi',groups:['P']}).length,3);
});
test('calendar bounds and school-year rollover are validated',()=>{assert.equal(isoDate('2028-02-29'),'2028-02-29');assert.throws(()=>isoDate('2026-02-29'));assert.throws(()=>dateRange('2026-11-10','2026-11-09'));assert.throws(()=>dateRange('2026-11-01','2026-12-02'));assert.equal(schoolYear('2026-07-31'),2025);assert.equal(schoolYear('2026-08-01'),2026);});
test('normalized timetable preserves room/teacher/change flags and identifies unresolved groups without student identifiers',()=>{
  const tables={classes,subjects:[{id:'s',name:'Rootsi keel'}],teachers:[{id:'t',firstname:'Test',lastname:'Teacher'}],classrooms:[{id:'r',name:'301'}]};
  const records=normalizeItems([{type:'card',date:'2026-11-10',starttime:'08:50',endtime:'09:30',subjectid:'s',teacherids:['t'],classroomids:['r'],classids:['-573'],groupnames:['Valik2'],studentids:['private-id'],changed:true}],tables,'rootsi');
  assert.equal(records[0].subject,'Rootsi keel');assert.equal(records[0].teachers[0],'Test Teacher');assert.equal(records[0].rooms[0],'301');assert.equal(records[0].changed,true);assert.equal(records[0].requires_group_confirmation,true);assert.ok(!JSON.stringify(records).includes('private-id'));
});
