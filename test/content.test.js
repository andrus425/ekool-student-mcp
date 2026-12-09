import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
function runtime(html){
  const {document,MutationObserver}=parseHTML(html);
  let listener;
  const context=vm.createContext({document,MutationObserver,location:{hostname:'family.ekool.eu'},setTimeout,clearTimeout,chrome:{runtime:{id:'test',onMessage:{addListener:cb=>listener=cb}}}});
  for(const name of ['extract.js','content.js'])vm.runInContext(readFileSync(new URL('../extension/'+name,import.meta.url),'utf8'),context);
  return {document,call:(name,args={})=>new Promise(resolve=>listener({name,args,frame:'family'},{id:'test'},resolve))};
}
test('homework waits for delayed navigation after student identity renders',async()=>{
  const r=runtime('<html><body><div id="person_name">Student</div></body></html>');
  setTimeout(()=>{
    const nav=r.document.createElement('li');nav.id='dash_page_menu_tasks';nav.innerHTML='<a href="#">Ülesanded</a>';r.document.body.append(nav);
    nav.querySelector('a').addEventListener('click',()=>{
      const view=r.document.createElement('div');view.id='mApp';view.innerHTML='<div class="contentArea"><table class="tasklist"><tr data-taskid="1"><td class="date">11.11.2026</td><td class="subject"><b>Füüsika</b></td><td class="W30P"><b>Ülesanne</b><div class="studentLessondesc">Lahenda</div></td></tr></table></div>';r.document.body.append(view);
    });
  },80);
  const result=await r.call('get_homework',{limit:2});assert.equal(result.status,'ok');assert.equal(result.records[0].subject,'Füüsika');
});
test('expired session returns login_required rather than empty school records',async()=>{
  const r=runtime('<html><body><input type="password"></body></html>');const result=await r.call('get_grades');assert.equal(result.status,'login_required');assert.equal(result.records,undefined);
});
