import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {getTimetable,listGroups} from '../server/timetable.js';
test('public auth policy contains no preselected user account',()=>{
  const context=vm.createContext({});vm.runInContext(readFileSync(new URL('../extension/auth-policy.js',import.meta.url),'utf8'),context);assert.equal(context.EkoolAuthPolicy.account,'');
});
test('class/group reads require explicit configuration before making timetable requests',async()=>{
  const previous=process.env.GAG_DEFAULT_CLASS;delete process.env.GAG_DEFAULT_CLASS;
  try{await assert.rejects(getTimetable({}),/Provide class_name/);await assert.rejects(listGroups({}),/Provide class_name/);}
  finally{if(previous!==undefined)process.env.GAG_DEFAULT_CLASS=previous;}
});
