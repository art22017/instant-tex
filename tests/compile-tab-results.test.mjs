import test from 'node:test';
import assert from 'node:assert/strict';
import {Text} from '@codemirror/state';
import {CompileTabResults,copyCompileSnapshot,sameCompileSnapshot} from '../src/compile-tab-results.js';

const document=(id,text,data='image one')=>({id,name:id,doc:Text.of([text]),assets:{x:{mime:'image/png',data}}});
const complete=(store,source,key)=>{
  const token=store.start(key,copyCompileSnapshot(source),'working');
  assert.equal(store.finish(token,{id:key},'done','journal'),true);
  return token;
};

test('reports follow their own tabs even on late completion; editor state can be restored',()=>{
  const tabs=new CompileTabResults(),a=document('A','first'),b=document('B','second');
  complete(tabs,a,'pdf-a');const late=tabs.start('pdf-b',copyCompileSnapshot(b),'working');
  tabs.visit(a);assert.equal(tabs.ready(a).id,'pdf-a');
  assert.equal(tabs.finish(late,{id:'pdf-b'},'done','journal B'),true);
  assert.equal(tabs.ready(document('A','first')).id,'pdf-a');
  assert.equal(tabs.ready(document('B','second')).id,'pdf-b');
  assert.equal(tabs.get('A').log,'journal');assert.equal(tabs.get('B').log,'journal B');
});

test('an identical source with changed attachment bytes is stale even before the next UI frame',()=>{
  const tabs=new CompileTabResults(),a=document('A','first'),b=document('B','second');
  complete(tabs,a,'pdf-a');complete(tabs,b,'pdf-b');
  const altered={...a};altered.assets.x.data='different bytes';
  assert.equal(tabs.ready(altered),null);assert.equal(tabs.visit(altered),true);
  assert.equal(tabs.ready(a),null);assert.equal(tabs.ready(b).id,'pdf-b');
  assert.match(tabs.get('A').message,/attachments changed/);
});

test('editing a pending tab prevents stale completion from reviving it',()=>{
  const tabs=new CompileTabResults(),source=document('A','initial');
  complete(tabs,source,'previous');
  const pending=tabs.start('stale',copyCompileSnapshot(source),'working');
  assert.equal(tabs.visit(document('A','changed')),true);
  assert.equal(tabs.finish(pending,{id:'stale'},'done','journal'),false);
  assert.equal(tabs.ready(source),null);
});

test('native evictions remove only matching handles; failures preserve an unchanged previous result',()=>{
  const tabs=new CompileTabResults(),a=document('A','first'),b=document('B','second');
  complete(tabs,a,'pdf-a');complete(tabs,b,'pdf-b');
  const retry=tabs.start('retry-b',copyCompileSnapshot(b),'rebuild');
  assert.equal(tabs.fail(retry,'failed','log'),true);
  assert.equal(tabs.ready(b).id,'pdf-b');assert.match(tabs.get('B').message,/previous PDF/);
  tabs.evict(['not-found','pdf-a']);assert.equal(tabs.ready(a),null);
  assert.equal(tabs.ready(b).id,'pdf-b');assert.match(tabs.get('A').message,/removed from memory/);
});

test('metadata is bounded and defensive copies cover attachment paths, MIME and bytes',()=>{
  const tabs=new CompileTabResults(2),a=document('A','first'),b=document('B','second'),c=document('C','third');
  complete(tabs,a,'pdf-a');complete(tabs,b,'pdf-b');complete(tabs,c,'pdf-c');assert.equal(tabs.get('A'),null);
  const copy=copyCompileSnapshot(c);assert.equal(sameCompileSnapshot(copy,c),true);
  assert.equal(sameCompileSnapshot(copy,{...c,assets:{y:c.assets.x}}),false);
  c.assets.x.mime='image/jpeg';assert.equal(sameCompileSnapshot(copy,c),false);
});

test('released pending snapshots cannot block eviction or clear a newer request',()=>{
  const tabs=new CompileTabResults(1),a=document('A','first'),b=document('B','second');
  const first=tabs.start('old',copyCompileSnapshot(a),'working');
  const next=tabs.start('new',copyCompileSnapshot(a),'working');
  tabs.abandon(first);assert.equal(tabs.get('A').pending,next);
  tabs.abandon(next);assert.equal(tabs.get('A').pending,null);
  complete(tabs,b,'pdf-b');assert.equal(tabs.get('A'),null);
});
